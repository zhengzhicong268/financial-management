/**
 * 真实 HTTP 账务闭环冒烟测试（仅针对一次性空测试数据库运行，会执行 bootstrap）。
 * 环境变量：BOOTSTRAP_TOKEN（必填）、BASE_URL（默认 http://127.0.0.1:3001）
 * 固定预置账号 finance / boss / hr / employee 会被创建但不在其上产生业务数据，供后续浏览器 E2E 使用。
 */
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3001'
const bootstrapToken = process.env.BOOTSTRAP_TOKEN || ''
const suffix = Math.random().toString(36).slice(2, 7)
let checks = 0

function assert(condition, message) {
  checks += 1
  if (!condition) throw new Error(`[check ${checks}] ${message}`)
}

class Client {
  constructor() { this.cookie = ''; this.csrf = '' }
  async call(method, path, body, extraHeaders = {}) {
    const headers = { ...extraHeaders }
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData
    if (body !== undefined && !isForm) headers['content-type'] = 'application/json'
    if (this.cookie) headers.cookie = this.cookie
    if (this.csrf && !['GET', 'HEAD'].includes(method)) headers['x-csrf-token'] = this.csrf
    const response = await fetch(`${baseURL}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) })
    const text = await response.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
    if (json && typeof json.csrfToken === 'string') this.csrf = json.csrfToken
    const setCookie = response.headers.getSetCookie?.() || []
    if (setCookie.length) this.cookie = setCookie.map((item) => item.split(';')[0]).join('; ')
    return { status: response.status, json, text }
  }
}

const password = 'Mingxi123456'
const anon = new Client()
const admin = new Client()

const live = await anon.call('GET', '/health/ready')
assert(live.status === 200 && live.json?.database === 'connected', '数据库健康检查未通过')

const boot = await admin.call('POST', '/auth/bootstrap', { companyName: '明晰E2E测试有限公司', taxId: '91310115MA1K4X8W6G', username: 'admin', name: '开发管理员', password }, { 'x-bootstrap-token': bootstrapToken })
assert(boot.status === 200 || boot.status === 201, `bootstrap 失败：${boot.text}`)
const adminLogin = await admin.call('POST', '/auth/login', { username: 'admin', password })
assert(adminLogin.status === 200 || adminLogin.status === 201, `bootstrap 后 admin 登录失败：${adminLogin.text}`)
admin.csrf = adminLogin.json.csrfToken

const fixedAccounts = [['finance', '周予安', 'finance'], ['boss', '陈明远', 'boss'], ['hruser', '顾清岚', 'hr'], ['employee', '林知夏', 'employee']]
for (const [username, name, role] of fixedAccounts) {
  const res = await admin.call('POST', '/accounts', { username, name, role, password })
  assert(res.status === 201, `创建预置账号 ${username} 失败：${res.text}`)
}

// 冒烟专用账号（避免污染上面 4 个固定角色的空台账）
const smEmp1 = new Client()
const smEmp2 = new Client()
const finance = new Client()
const boss = new Client()

const smokeLogins = [
  { client: smEmp1, username: `sm-emp1-${suffix}`, name: '冒烟员工一', role: 'employee' },
  { client: smEmp2, username: `sm-emp2-${suffix}`, name: '冒烟员工二', role: 'employee' },
  { client: finance, username: `sm-fin-${suffix}`, name: '冒烟财务', role: 'finance' },
  { client: boss, username: `sm-boss-${suffix}`, name: '冒烟老板', role: 'boss' },
]
for (const item of smokeLogins) {
  const res = await admin.call('POST', '/accounts', { username: item.username, name: item.name, role: item.role, password })
  assert(res.status === 201, `创建冒烟账号 ${item.username} 失败`)
  const login = await item.client.call('POST', '/auth/login', { username: item.username, password })
  assert(login.status === 201 || login.status === 200, `冒烟账号登录失败 ${item.username}`)
  item.client.csrf = login.json.csrfToken
}

// 1. 负数、非法号码被接口拒绝
const neg = await smEmp1.call('POST', '/invoices', { number: '12345678', date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '测试商家', amount: -5 })
assert(neg.status === 400, `负数发票未被拒绝：${neg.status}`)
const badNum = await smEmp1.call('POST', '/invoices', { number: '1234', date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '测试商家', amount: 10 })
assert(badNum.status === 400, '非法发票号码未被拒绝')

// 2. 发票与费用归属隔离
const invNo = `7${String(Math.floor(10000000 + Math.random() * 89999999))}`.slice(0, 8)
const inv = await smEmp1.call('POST', '/invoices', { number: invNo, date: '2026-12-29', type: '电子发票（普通发票）', buyerName: '明晰E2E测试有限公司', buyerTaxId: '91310115MA1K4X8W6G', sellerName: `冒烟供应商-${suffix}`, amount: 456.78, taxAmount: 26.15, category: '办公用品' })
assert(inv.status === 201 && inv.json.invoice.amount === 456.78, `创建发票失败：${inv.text}`)
const invoiceId = inv.json.invoice.id
const exp = await smEmp1.call('POST', '/expenses', { date: '2026-12-29', title: `冒烟办公采购-${suffix}`, amount: 456.78, category: '办公用品', paymentMethod: '员工垫付', vendor: '冒烟供应商', invoiceId })
assert(exp.status === 201, `创建费用失败：${exp.text}`)
const expenseId = exp.json.id

// 2b. 重复发票在提交层硬拦截（跨员工不可见同样拦截、数电票忽略代码、改号撞车拦截、并发只成功一笔）
const dupByOtherEmp = await smEmp2.call('POST', '/invoices', { number: invNo, date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '另一员工重复上传', amount: 456.78 })
assert(dupByOtherEmp.status === 409 && dupByOtherEmp.json.error?.code === 'DUPLICATE_INVOICE', `跨员工重复发票未被后端拦截：${dupByOtherEmp.text}`)
const dupByFinance = await finance.call('POST', '/invoices', { number: invNo, code: '', date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '财务重复上传', amount: 456.78 })
assert(dupByFinance.status === 409 && dupByFinance.json.error?.code === 'DUPLICATE_INVOICE', `财务重复提交发票未被拦截：${dupByFinance.text}`)
const num20 = `25${String(Math.floor(100000000000000000 + Math.random() * 89999999999999999)).slice(0, 18)}`
const inv20 = await smEmp1.call('POST', '/invoices', { number: num20, code: '111', date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '数电票测试方', amount: 88 })
assert(inv20.status === 201, `创建 20 位数电票失败：${inv20.text}`)
const dup20 = await smEmp1.call('POST', '/invoices', { number: num20, code: '999', date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '数电票不同代码重复', amount: 88 })
assert(dup20.status === 409 && dup20.json.error?.code === 'DUPLICATE_INVOICE', `20 位数电票不同代码仍重复入库：${dup20.text}`)
const otherInvNo = `6${String(Math.floor(10000000 + Math.random() * 89999999))}`.slice(0, 8)
const invB = await smEmp1.call('POST', '/invoices', { number: otherInvNo, date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '另一张正常票', amount: 50 })
assert(invB.status === 201, `创建第二张发票用于改号测试失败：${invB.text}`)
const patchDup = await smEmp1.call('PATCH', `/invoices/${invB.json.invoice.id}`, { number: invNo })
assert(patchDup.status === 409 && patchDup.json.error?.code === 'DUPLICATE_INVOICE', `修改发票号码撞已有票号未被拦截：${patchDup.text}`)
const raceNo = `8${String(Math.floor(10000000 + Math.random() * 89999999))}`.slice(0, 8)
const raceResults = await Promise.all([1, 2].map(() => smEmp1.call('POST', '/invoices', { number: raceNo, date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '并发查重测试', amount: 19.9 })))
assert(raceResults.filter((r) => r.status === 201).length === 1 && raceResults.filter((r) => r.status === 409).length === 1, `并发提交同一发票未恰好成功一笔：${raceResults.map((r) => r.status).join(',')}`)

assert((await smEmp2.call('GET', '/expenses')).json.length === 0, '员工二看到了员工一的费用')
assert((await smEmp2.call('GET', '/invoices')).json.length === 0, '员工二看到了员工一的发票')
assert((await smEmp2.call('PATCH', `/expenses/${expenseId}`, { amount: 1 })).status === 403, '员工二可越权修改员工一费用')
assert((await finance.call('GET', '/expenses')).json.some((e) => e.id === expenseId), '财务看不到员工费用')

// 3. 报销闭环：提交→审批→打款→防重复
const r = await smEmp1.call('POST', '/reimbursements', { title: `冒烟报销单-${suffix}`, expenseIds: [expenseId], note: '' })
assert(r.status === 201 && r.json.status === '待提交' && r.json.totalAmount === 456.78, `创建报销单失败：${r.text}`)
const rid = r.json.id
assert((await smEmp1.call('GET', '/invoices')).json.find((i) => i.id === invoiceId)?.status === '报销中', '入报销单后发票未变为报销中')
assert((await smEmp1.call('POST', '/reimbursements', { title: '重复单', expenseIds: [expenseId] })).status === 409, '同一费用可重复入报销单')

assert((await smEmp1.call('POST', `/reimbursements/${rid}/advance`)).json.status === '审批中', '提交审批失败')
assert((await smEmp1.call('POST', `/reimbursements/${rid}/advance`)).status === 403, '员工可自己审批报销')
assert((await finance.call('POST', `/reimbursements/${rid}/advance`)).json.status === '待打款', '财务审批通过失败')
assert((await boss.call('POST', `/reimbursements/${rid}/payment`, { paymentDate: '2026-12-29', paymentMethod: '银行转账' })).status === 403, 'BOSS 可登记打款（应仅财务可登记）')

const paid = await finance.call('POST', `/reimbursements/${rid}/payment`, { paymentDate: '2026-12-29', paymentMethod: '银行转账', transactionReference: 'SMOKE-TX-001' }, { 'idempotency-key': `sm-${suffix}-1` })
assert(paid.status === 201 && paid.json.status === '已报销', `财务登记打款失败：${paid.text}`)
assert((await finance.call('POST', `/reimbursements/${rid}/payment`, { paymentDate: '2026-12-29', paymentMethod: '银行转账' }, { 'idempotency-key': `sm-${suffix}-2` })).status === 409, '重复打款未被拦截')
assert((await smEmp1.call('DELETE', `/invoices/${invoiceId}`)).status === 409, '已报销发票可被直接删除')
assert((await smEmp1.call('GET', '/invoices')).json.find((i) => i.id === invoiceId)?.status === '已报销', '打款后发票未变为已报销')

const stats = await finance.call('GET', '/reimbursements/stats?month=2026-12')
assert(stats.status === 200 && stats.json.paidAmount >= 456.78 && stats.json.paidCount >= 1, `统计接口口径异常：${stats.text}`)

// 4. 驳回释放费用、删除草稿恢复未报销
const exp2 = await smEmp1.call('POST', '/expenses', { date: '2026-12-29', title: `第二笔费用-${suffix}`, amount: 99, category: '其他', paymentMethod: '现金', vendor: '' })
const r2 = await smEmp1.call('POST', '/reimbursements', { title: `驳回测试-${suffix}`, expenseIds: [exp2.json.id] })
await smEmp1.call('POST', `/reimbursements/${r2.json.id}/advance`)
const rej = await finance.call('POST', `/reimbursements/${r2.json.id}/reject`, { reason: '请补充行程单' })
assert(rej.status === 200 || rej.status === 201, `财务驳回失败：${rej.text}`)
assert(rej.json.status === '已驳回', '驳回状态不正确')
assert((await smEmp1.call('GET', '/expenses')).json.find((e) => e.id === exp2.json.id)?.reimbursementId === undefined, '驳回后费用未释放')
assert((await smEmp1.call('DELETE', `/reimbursements/${r2.json.id}`)).status === 200, '删除已驳回报销单失败')
assert((await smEmp1.call('GET', '/reimbursements')).json.every((item) => item.id !== r2.json.id), '删除后报销单仍在列表')

// 5. admin 生产权限与企业设置
assert((await admin.call('POST', '/invoices', { number: '11223344', date: '2026-12-29', buyerName: 'A', sellerName: 'B', amount: 1 })).status === 403, 'admin 可录入发票')
assert((await admin.call('GET', '/invoices')).status === 200, 'admin 无法查看台账')
assert((await boss.call('PATCH', '/company/settings', { companyName: '明晰E2E测试有限公司', taxId: '91310115MA1K4X8W6G', monthlyBudget: 88888, reminderEnabled: true })).status === 200, 'BOSS 修改企业预算失败')
assert((await boss.call('GET', '/company/settings')).json.monthlyBudget === 88888 && (await finance.call('GET', '/company/settings')).json.monthlyBudget === 88888, '财务或 BOSS 未读取到共享预算')
assert(!('monthlyBudget' in (await smEmp1.call('GET', '/company/settings')).json) && !('monthlyBudget' in (await admin.call('GET', '/company/settings')).json), '普通员工或 admin 从设置接口获取到月度预算')
const adminBudgetAttempt = await admin.call('PATCH', '/company/settings', { companyName: '明晰E2E测试有限公司', taxId: '91310115MA1K4X8W6G', monthlyBudget: 0, reminderEnabled: true })
assert(adminBudgetAttempt.status === 200 && !('monthlyBudget' in adminBudgetAttempt.json) && (await boss.call('GET', '/company/settings')).json.monthlyBudget === 88888, 'admin 非预算设置保存影响预算或返回预算金额')
assert((await smEmp1.call('PATCH', '/company/settings', { companyName: '越权改名公司', taxId: '', monthlyBudget: 0, reminderEnabled: true })).status === 403, '员工可修改企业设置')

// 6. 原始附件上传、SHA-256 去重、魔数拦截、权限下载与发票关联
const uploadFile = (client, bytes, filename, type) => {
  const form = new FormData()
  form.append('file', new Blob([bytes], { type }), filename)
  return client.call('POST', '/attachments', form)
}
const pdfBytes = Buffer.from(`%PDF-1.4
% smoke attachment ${suffix}
1 0 obj <<>> endobj
%%EOF`)
const up1 = await uploadFile(smEmp1, pdfBytes, `原始附件-${suffix}.pdf`, 'application/pdf')
assert(up1.status === 201 && up1.json.id, `上传 PDF 附件失败：${up1.text}`)
const up1Again = await uploadFile(smEmp1, pdfBytes, `重复名字-${suffix}.pdf`, 'application/pdf')
assert(up1Again.status === 201 && up1Again.json.id === up1.json.id && up1Again.json.deduplicated === true, '相同内容附件未按 SHA-256 去重')
assert((await uploadFile(smEmp1, Buffer.from('MZ executable fake'), 'evil.pdf', 'application/pdf')).status === 400, '伪装扩展名的假 PDF 未被魔数校验拦截')
assert((await uploadFile(smEmp1, Buffer.from('<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r/>'), 'xxe.xml', 'application/xml')).status === 400, '含 XXE 实体声明的 XML 未被拦截')
assert((await uploadFile(admin, pdfBytes, 'admin-att.pdf', 'application/pdf')).status === 403, 'admin 可上传业务附件')

const attOther = await uploadFile(smEmp2, Buffer.from(`%PDF-1.4
other-${suffix}
%%EOF`), `员工二私有-${suffix}.pdf`, 'application/pdf')
assert((await smEmp1.call('POST', '/invoices', { number: '66554433', date: '2026-12-29', buyerName: 'A', sellerName: 'B', amount: 20, attachmentIds: [attOther.json.id] })).status === 403, '员工可关联他人私有附件')

const invWithAtt = await smEmp1.call('POST', '/invoices', { number: '55443322', date: '2026-12-29', buyerName: '明晰E2E测试有限公司', sellerName: '带原件供应商', amount: 66.5, attachmentIds: [up1.json.id] })
assert(invWithAtt.status === 201 && invWithAtt.json.invoice.attachments?.length === 1 && invWithAtt.json.invoice.fileName.includes('原始附件'), `发票未正确关联附件元数据：${invWithAtt.text}`)
const attId = up1.json.id
const dlFin = await finance.call('GET', `/attachments/${attId}`)
assert(dlFin.status === 200 && dlFin.text === pdfBytes.toString('utf8'), '财务下载附件内容与原件不一致')
assert((await smEmp1.call('GET', `/attachments/${attId}`)).status === 200, '上传者本人无法下载附件')
assert((await smEmp2.call('GET', `/attachments/${attId}`)).status === 403, '无关联员工可越权下载他人附件')
assert((await anon.call('GET', `/attachments/${attId}`)).status === 401, '未登录用户可下载附件')
assert((await admin.call('GET', `/attachments/${attId}`)).status === 200, 'admin 只读核查附件失败')

// 7. /auth/me 签发 CSRF token 并轮换哈希（支撑会话恢复与前端自动重试）
const staleFinanceCsrf = finance.csrf
const meRes = await finance.call('GET', '/auth/me')
assert(meRes.status === 200 && typeof meRes.json.csrfToken === 'string' && meRes.json.csrfToken.length > 20, '/auth/me 未返回有效 csrfToken')
const csrfCreate = (token) => finance.call('POST', '/expenses', { date: '2026-12-29', title: `CSRF令牌验证-${suffix}`, amount: 12.34, category: '其他', paymentMethod: '现金', vendor: '' }, { 'x-csrf-token': token })
// 注意 Client.call 会自动覆盖同名 header：临时用匿名 fetch 验证旧 token 失效与新 token 有效
const rawPost = (tok) => fetch(`${baseURL}/api/v1/expenses`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: finance.cookie, 'x-csrf-token': tok }, body: JSON.stringify({ date: '2026-12-29', title: `CSRF令牌验证-${suffix}`, amount: 12.34, category: '其他', paymentMethod: '现金', vendor: '' }) })
const oldAfterRotate = await rawPost(staleFinanceCsrf)
assert(oldAfterRotate.status === 403, '轮换 CSRF 后旧 token 未被拒绝')
const withNewCsrf = await fetch(`${baseURL}/api/v1/expenses`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: finance.cookie, 'x-csrf-token': meRes.json.csrfToken }, body: JSON.stringify({ date: '2026-12-29', title: `CSRF新令牌-${suffix}`, amount: 12.34, category: '其他', paymentMethod: '现金', vendor: '' }) })
assert(withNewCsrf.status === 201, '使用 /auth/me 新签发的 csrfToken 提交失败')
void csrfCreate

// 8. 列表返回归属人/上传人真实姓名，支撑按人名搜索与审批详情展示
const empExpList = await smEmp1.call('GET', '/expenses')
assert(empExpList.json.find((e) => e.id === expenseId)?.ownerName === '冒烟员工一', `费用列表未返回归属人姓名 ownerName：${JSON.stringify(empExpList.json.find((e) => e.id === expenseId))}`)
const empInvList = await smEmp1.call('GET', '/invoices')
assert(empInvList.json.find((i) => i.id === invoiceId)?.creatorName === '冒烟员工一', `发票列表未返回上传人姓名 creatorName：${JSON.stringify(empInvList.json.find((i) => i.id === invoiceId))}`)

// 9. 全员自助修改密码：原密码校验、长度校验、其他会话注销、当前会话保留、新旧密码登录切换
const smEmp1Second = new Client()
const secondLogin = await smEmp1Second.call('POST', '/auth/login', { username: smokeLogins[0].username, password })
smEmp1Second.csrf = secondLogin.json.csrfToken
assert(secondLogin.status === 200 || secondLogin.status === 201, '员工一第二个会话登录失败')
const wrongCur = await smEmp1.call('POST', '/auth/change-password', { currentPassword: 'wrong-password-999', newPassword: 'NewPassSmoke2026xyz' })
assert(wrongCur.status === 403 && wrongCur.json.error?.code === 'CURRENT_PASSWORD_INVALID', `当前密码错误未被拦截：${wrongCur.text}`)
const shortNew = await smEmp1.call('POST', '/auth/change-password', { currentPassword: password, newPassword: 'short123' })
assert(shortNew.status === 400, `不符合规则的新密码未被拒绝：${shortNew.status}`)
const noUpperNew = await smEmp1.call('POST', '/auth/change-password', { currentPassword: password, newPassword: 'abcdef123' })
assert(noUpperNew.status === 400, `缺少大写字母的新密码未被拒绝：${noUpperNew.status}`)
const noLowerNew = await smEmp1.call('POST', '/auth/change-password', { currentPassword: password, newPassword: 'ABCDEF123' })
assert(noLowerNew.status === 400, `缺少小写字母的新密码未被拒绝：${noLowerNew.status}`)
const okChange = await smEmp1.call('POST', '/auth/change-password', { currentPassword: password, newPassword: 'NewPassSmoke2026xyz' })
assert(okChange.status === 200 || okChange.status === 201, `员工自助改密失败：${okChange.text}`)
assert((await smEmp1Second.call('GET', '/auth/me')).status === 401, '改密后其他设备会话未被注销')
assert((await smEmp1.call('GET', '/auth/me')).status === 200, '改密后当前设备会话被误注销')
assert((await new Client().call('POST', '/auth/login', { username: smokeLogins[0].username, password })).status === 401, '改密后旧密码仍可登录')
assert([200, 201].includes((await new Client().call('POST', '/auth/login', { username: smokeLogins[0].username, password: 'NewPassSmoke2026xyz' })).status), '改密后新密码无法登录')

// 10. 新员工凭「公司邀请码」申请加入 → 人事（HR）审核处理（最少 6 位含大小写密码规则）
const guestClient = new Client()
const invCodeRes = await boss.call('GET', '/companies/current/invite-code')
assert(invCodeRes.status === 200 && typeof invCodeRes.json.inviteCode === 'string' && invCodeRes.json.inviteCode.length === 10, `BOSS 获取公司邀请码失败：${invCodeRes.text}`)
const companyInvite = invCodeRes.json.inviteCode
assert((await smEmp1.call('GET', '/companies/current/invite-code')).status === 403, '普通员工可查看公司邀请码')
assert((await guestClient.call('POST', '/account-requests', { username: 'noinviteuser', name: '缺邀请码', password: 'Ab1234' })).status === 400, '不填公司邀请码的申请未被拦截')
const badInviteRes = await guestClient.call('POST', '/account-requests', { username: 'badinviteuser', name: '错邀请码', password: 'Ab1234', inviteCode: 'ZZZZZZZZZZ' })
assert(badInviteRes.status === 400 && badInviteRes.json.error?.code === 'INVALID_INVITE_CODE', `错误邀请码未被拒绝：${badInviteRes.text}`)
assert((await guestClient.call('POST', '/account-requests', { username: 'weak1user', name: '弱密码测试', password: 'abcdef123', inviteCode: companyInvite })).status === 400, '申请加入时无大写字母的密码未被拒绝')
assert((await guestClient.call('POST', '/account-requests', { username: 'weak2user', name: '过短密码测试', password: 'Ab1', inviteCode: companyInvite })).status === 400, '申请加入时少于 6 位的密码未被拒绝')
const reqUsername = `reqemp${suffix}`
const submitReg = await guestClient.call('POST', '/account-requests', { username: reqUsername, name: '申请员工甲', password: 'Abc123', inviteCode: companyInvite, note: '研发部新入职' })
assert([200, 201].includes(submitReg.status) && submitReg.json.request?.status === 'PENDING', `凭有效邀请码提交申请失败：${submitReg.text}`)
assert(!('password' in submitReg.json.request) && !('passwordHash' in submitReg.json.request), '注册申请接口泄漏了密码或哈希字段')
assert((await guestClient.call('POST', '/account-requests', { username: reqUsername, name: '申请员工甲', password: 'Abc123', inviteCode: companyInvite })).status === 409, '重复提交待审核申请未被拦截')
const stPending = await guestClient.call('GET', `/account-requests/status?username=${reqUsername}`)
assert(stPending.status === 200 && stPending.json.found === true && stPending.json.status === 'PENDING', `公开进度查询未返回 PENDING：${stPending.text}`)
assert((await guestClient.call('GET', '/account-requests')).status === 401, '未登录访客可查看注册申请列表')
assert((await smEmp1.call('GET', '/account-requests')).status === 403, '普通员工可查看注册申请列表')
assert((await boss.call('GET', '/account-requests')).status === 403, '非人事角色（BOSS）可处理注册申请')
const hrClient = new Client()
const hrLogin = await hrClient.call('POST', '/auth/login', { username: 'hruser', password })
hrClient.csrf = hrLogin.json.csrfToken
assert(hrLogin.status === 201 || hrLogin.status === 200, '人事账号登录失败')

// 部门模型与部门管理层授权：结构维护、分配、授权、审计字段与停用清理
assert((await finance.call('POST', '/departments', { name: `财务越权部门-${suffix}` })).status === 403, '财务越权创建部门档案')
assert((await smEmp1.call('GET', '/departments')).status === 403, '普通员工越权读取部门管理列表')
const dept1Name = `研发部-${suffix}`
const dept1Create = await boss.call('POST', '/departments', { name: dept1Name })
assert(dept1Create.status === 201 && dept1Create.json.active, `BOSS 创建部门失败：${dept1Create.text}`)
const dept1Id = dept1Create.json.id
assert((await boss.call('POST', '/departments', { name: dept1Name })).status === 409, '同名部门未被唯一约束拒绝')
const deptAccount = (await admin.call('GET', '/accounts')).json.find((item) => item.username === `sm-emp1-${suffix}`)
assert(Boolean(deptAccount?.membershipId), '未找到用于部门测试的员工成员关系')
const hrAssignDept = await hrClient.call('PATCH', `/accounts/${deptAccount.membershipId}`, { departmentId: dept1Id })
assert(hrAssignDept.status === 200 && hrAssignDept.json.departmentName === dept1Name && hrAssignDept.json.isDepartmentManager === false, `人事分配员工部门失败：${hrAssignDept.text}`)
assert((await hrClient.call('PATCH', `/accounts/${deptAccount.membershipId}`, { isDepartmentManager: true })).status === 403, '人事越权授予部门管理层身份')
const bossGrantManager = await boss.call('PATCH', `/accounts/${deptAccount.membershipId}`, { isDepartmentManager: true })
assert(bossGrantManager.status === 200 && bossGrantManager.json.isDepartmentManager === true, `BOSS 授权部门管理层失败：${bossGrantManager.text}`)
const managerSessionUser = (await smEmp1.call('GET', '/auth/me')).json.user
assert(managerSessionUser.departmentId === dept1Id && managerSessionUser.isDepartmentManager === true, 'AuthContext 未携带最新部门与管理层信息')
const dept2Name = `${dept1Name}-改`
const deptRename = await boss.call('PATCH', `/departments/${dept1Id}`, { name: dept2Name })
assert(deptRename.status === 200 && deptRename.json.name === dept2Name, '部门改名失败')
assert((await admin.call('GET', '/accounts')).json.find((item) => item.membershipId === deptAccount.membershipId)?.departmentName === dept2Name, '成员列表未同步部门新名称')
assert((await boss.call('PATCH', `/accounts/${deptAccount.membershipId}`, { departmentId: '00000000-0000-0000-0000-000000000099' })).status === 400, '不存在的部门被错误分配成功')
const deptDeactivate = await boss.call('DELETE', `/departments/${dept1Id}`)
assert(deptDeactivate.status === 200 && deptDeactivate.json.active === false, '部门停用失败')
const afterDeptDisable = (await admin.call('GET', '/accounts')).json.find((item) => item.membershipId === deptAccount.membershipId)
assert(afterDeptDisable.departmentId === dept1Id && afterDeptDisable.departmentName === dept2Name && afterDeptDisable.isDepartmentManager === false, '停用部门未保留成员归属或清除管理层标记')
const disabledSessionUser = (await smEmp1.call('GET', '/auth/me')).json.user
assert(disabledSessionUser.departmentId === dept1Id && disabledSessionUser.isDepartmentManager === false, '部门停用后员工会话授权上下文未更新')
const editWithUnchangedInactiveDept = await boss.call('PATCH', `/accounts/${deptAccount.membershipId}`, { departmentId: dept1Id, name: afterDeptDisable.name })
assert(editWithUnchangedInactiveDept.status === 200 && editWithUnchangedInactiveDept.json.departmentId === dept1Id, '原部门未变化时不应因部门已停用阻止其他资料保存')
assert((await boss.call('PATCH', `/departments/${dept1Id}`, { active: true })).json.active === true, '停用部门恢复失败')

const hrList = await hrClient.call('GET', '/account-requests')
assert(hrList.status === 200 && hrList.json.some((r) => r.username === reqUsername), '人事看不到已提交的注册申请')
const hrPendingOnly = await hrClient.call('GET', '/account-requests?status=PENDING')
assert(hrPendingOnly.status === 200 && hrPendingOnly.json.length > 0, 'status=PENDING 查询过滤接口异常')
assert(hrPendingOnly.json.every((r) => r.status === 'PENDING') && hrPendingOnly.json.some((r) => r.username === reqUsername), '待办铃铛数据源 status=PENDING 未只返回待审核申请')
assert((await hrClient.call('POST', `/account-requests/${submitReg.json.request.id}/approve`, { role: 'finance' })).status === 403, '人事越权批准财务角色账号')
const approveRes = await hrClient.call('POST', `/account-requests/${submitReg.json.request.id}/approve`, { role: 'employee' })
assert([200, 201].includes(approveRes.status) && approveRes.json.account?.username === reqUsername, `人事批准开通失败：${approveRes.text}`)
assert((await hrClient.call('POST', `/account-requests/${submitReg.json.request.id}/approve`, { role: 'employee' })).status === 409, '已处理的申请可被重复批准')
const stApproved = await guestClient.call('GET', `/account-requests/status?username=${reqUsername}`)
assert(stApproved.status === 200 && stApproved.json.status === 'APPROVED' && !('name' in stApproved.json) && !('passwordHash' in stApproved.json), `批准后公开查询状态异常或泄漏敏感字段：${stApproved.text}`)
const newUserLogin = await new Client().call('POST', '/auth/login', { username: reqUsername, password: 'Abc123' })
assert((newUserLogin.status === 200 || newUserLogin.status === 201) && newUserLogin.json.user?.name === '申请员工甲', `新开通账号用 6 位密码登录失败：${newUserLogin.text}`)
const req2 = await guestClient.call('POST', '/account-requests', { username: `reqrej${suffix}`, name: '待驳回申请人', password: 'Xy9876', inviteCode: companyInvite })
const rejRes = await hrClient.call('POST', `/account-requests/${req2.json.request.id}/reject`, { reason: '非本公司在职员工' })
assert([200, 201].includes(rejRes.status) && rejRes.json.request?.status === 'REJECTED', `人事驳回申请失败：${rejRes.text}`)
assert((await new Client().call('POST', '/auth/login', { username: `reqrej${suffix}`, password: 'Xy9876' })).status === 401, '被驳回的申请竟能登录系统')
const stRejected = await guestClient.call('GET', `/account-requests/status?username=reqrej${suffix}`)
assert(stRejected.json.status === 'REJECTED' && stRejected.json.rejectReason === '非本公司在职员工', `驳回原因未在公开进度查询中返回：${stRejected.text}`)
const stNone = await guestClient.call('GET', `/account-requests/status?username=nosuchuser${suffix}`)
assert(stNone.status === 200 && stNone.json.found === false, '不存在的申请查询结果应为 found=false')

// 11. 1A+2A 闭环：创始人公开自助创建新企业（BOSS 角色）→ 新企业邀请码招募人事/员工 → 跨公司隔离与邀请码重置
const pubCfg = await guestClient.call('GET', '/companies/public-config')
assert(pubCfg.status === 200 && pubCfg.json.allowCompanyCreation === true, `公开企业创建配置读取失败：${pubCfg.text}`)
assert((await guestClient.call('POST', '/companies/register', { companyName: `弱密码企业${suffix}`, username: 'weakfounder', name: '老板', password: 'abcdef' })).status === 400, '创建企业时弱密码未被拒绝')
const newCoName = `星河新创科技有限公司${suffix}`
const newBossUsername = `bossnew${suffix}`
const regCompany = await guestClient.call('POST', '/companies/register', { companyName: newCoName, taxId: '', username: newBossUsername, name: '新创老板', password: 'Boss2026abc' })
assert([200, 201].includes(regCompany.status) && regCompany.json.company?.inviteCode && regCompany.json.user?.role === 'boss', `公开创建新企业失败或角色非 BOSS：${regCompany.text}`)
const newCompanyInvite = regCompany.json.company.inviteCode
assert(newCompanyInvite !== companyInvite, '新创建企业与第一家企业使用了相同邀请码')
assert((await guestClient.call('POST', '/companies/register', { companyName: newCoName, username: 'bossdupco', name: '另一老板', password: 'Boss2026abc' })).status === 409, '同名启用企业可重复创建')

const founderClient = new Client()
const founderLogin = await founderClient.call('POST', '/auth/login', { username: newBossUsername, password: 'Boss2026abc' })
assert((founderLogin.status === 200 || founderLogin.status === 201) && founderLogin.json.user?.role === 'boss' && founderLogin.json.company?.name === newCoName, `创始人 BOSS 登录异常：${founderLogin.text}`)
founderClient.csrf = founderLogin.json.csrfToken

// 员工凭新企业的邀请码申请 → 只进入新企业人事队列，不进入第一家企业人事队列
const crossReq = await guestClient.call('POST', '/account-requests', { username: `newcoemp${suffix}`, name: '新公司新员工', password: 'Emp2026x', inviteCode: newCompanyInvite })
assert([200, 201].includes(crossReq.status), `凭新企业邀请码提交申请失败：${crossReq.text}`)
assert((await hrClient.call('GET', '/account-requests')).json.every((r) => r.username !== `newcoemp${suffix}`), '新企业邀请码的申请错投到第一家企业人事队列')
const bossCreateHr = await founderClient.call('POST', '/accounts', { username: `hrnew${suffix}`, name: '新公司人事', role: 'hr', password })
assert(bossCreateHr.status === 201, `新企业 BOSS 创建本公司人事账号失败：${bossCreateHr.text}`)
const hr2Client = new Client()
const hr2Login = await hr2Client.call('POST', '/auth/login', { username: `hrnew${suffix}`, password })
hr2Client.csrf = hr2Login.json.csrfToken
const hr2List = await hr2Client.call('GET', '/account-requests')
assert(hr2List.status === 200 && hr2List.json.some((r) => r.username === `newcoemp${suffix}`) && hr2List.json.every((r) => r.username !== reqUsername), '新企业人事看到的申请列表未严格按邀请码隔离')
const approveCross = await hr2Client.call('POST', `/account-requests/${crossReq.json.request.id}/approve`, { role: 'employee' })
assert([200, 201].includes(approveCross.status), `新企业人事批准员工失败：${approveCross.text}`)
const newEmpClient = new Client()
const newEmpLogin = await newEmpClient.call('POST', '/auth/login', { username: `newcoemp${suffix}`, password: 'Emp2026x' })
assert((newEmpLogin.status === 200 || newEmpLogin.status === 201) && newEmpLogin.json.company?.name === newCoName, '新员工未绑定到新企业')
newEmpClient.csrf = newEmpLogin.json.csrfToken
assert((await newEmpClient.call('GET', '/invoices')).json.length === 0, '新企业员工看到了其他公司的发票')

// 邀请码重置：旧码立即失效，已绑定成员不受影响，新码可继续申请
const resetCodeRes = await founderClient.call('POST', '/companies/current/invite-code/reset', {})
assert(resetCodeRes.status === 201 && resetCodeRes.json.inviteCode !== newCompanyInvite, `BOSS 重置公司邀请码失败：${resetCodeRes.text}`)
assert((await guestClient.call('POST', '/account-requests', { username: `oldcodeuser${suffix}`, name: '旧码测试', password: 'Ab1234', inviteCode: newCompanyInvite })).status === 400, '重置后旧邀请码仍可提交申请')
assert((await guestClient.call('POST', '/account-requests', { username: `newcodeuser${suffix}`, name: '新码测试', password: 'Ab1234', inviteCode: resetCodeRes.json.inviteCode })).status === 201, '重置后的新邀请码无法提交申请')
assert((await newEmpClient.call('GET', '/auth/me')).status === 200, '邀请码重置影响了已绑定成员的会话')

// 12. 数据修正工单 + 专用事务执行器：5 类改账、权限隔离、幂等、失败整体回滚
const mkInvNo = () => `5${String(Math.floor(10000000 + Math.random() * 89999999))}`.slice(0, 8)
const dupInvRes = await smEmp1.call('POST', '/invoices', { number: mkInvNo(), date: '2026-12-29', type: '电子发票（普通发票）', buyerName: '明晰E2E测试有限公司', sellerName: '重复修正目标商', amount: 45.6, taxAmount: 1.2 })
assert(dupInvRes.status === 201, `创建待修正重复发票失败：${dupInvRes.text}`)
const dupInvId = dupInvRes.json.invoice.id
const dupExpRes = await smEmp1.call('POST', '/expenses', { date: '2026-12-29', title: `重复联动费用-${suffix}`, amount: 45.6, category: '其他', paymentMethod: '现金', vendor: '重复修正目标商', invoiceId: dupInvId })
assert(dupExpRes.status === 201, '创建重复发票关联费用失败')
const dupExpId = dupExpRes.json.id

// 12a. DUPLICATE_INVOICE 全流程 + 权限与幂等
const tInvCreate = await admin.call('POST', '/data-repairs', { type: 'DUPLICATE_INVOICE', targetEntityId: dupInvId, reason: '冒烟测试重复发票及联动费用需一并清理', proposedChanges: { softDeleteLinkedExpenses: true } })
assert(tInvCreate.status === 201, `admin 创建重复发票修正工单失败：${tInvCreate.text}`)
const tInvId = tInvCreate.json.id
const notApprovedExec = await finance.call('POST', `/data-repairs/${tInvId}/execute`)
assert(notApprovedExec.status === 409 && notApprovedExec.json.error?.code === 'REPAIR_NOT_APPROVED', `未复核工单竟可执行：${notApprovedExec.text}`)
assert((await admin.call('POST', `/data-repairs/${tInvId}/review`, { approved: true })).status === 403, 'admin 可复核自己提交的工单')
assert([200, 201].includes((await finance.call('POST', `/data-repairs/${tInvId}/review`, { approved: true, note: '财务核实为重复票' })).status), '财务复核通过工单失败')
assert((await admin.call('POST', `/data-repairs/${tInvId}/execute`)).status === 403, 'admin 可直接执行事务改账')
const previewInv = await finance.call('GET', `/data-repairs/${tInvId}/preview`)
assert(previewInv.status === 200 && previewInv.json.executable === true && previewInv.json.blockers.length === 0, `可执行工单预览状态异常：${previewInv.text}`)
const execInv = await finance.call('POST', `/data-repairs/${tInvId}/execute`)
assert([200, 201].includes(execInv.status) && execInv.json.status === 'EXECUTED' && execInv.json.beforeSnapshot && execInv.json.afterSnapshot, `执行工单失败或未存快照：${execInv.text}`)
assert((await finance.call('GET', '/invoices')).json.every((i) => i.id !== dupInvId), '执行后重复发票未软删除')
assert((await smEmp1.call('GET', '/expenses')).json.every((e) => e.id !== dupExpId), '执行后关联重复费用未一并软删除')
const reExec = await finance.call('POST', `/data-repairs/${tInvId}/execute`)
assert(reExec.status === 409 && reExec.json.error?.code === 'REPAIR_ALREADY_EXECUTED', `已执行工单未被幂等拦截：${reExec.text}`)

// 12b. DUPLICATE_EXPENSE 并发双执行只能成功一次
const dupExpB = await smEmp1.call('POST', '/expenses', { date: '2026-12-29', title: `并发清理费用-${suffix}`, amount: 30, category: '其他', paymentMethod: '现金', vendor: '' })
const tExpB = await admin.call('POST', '/data-repairs', { type: 'DUPLICATE_EXPENSE', targetEntityId: dupExpB.json.id, reason: '重复费用并发执行幂等校验', proposedChanges: {} })
await boss.call('POST', `/data-repairs/${tExpB.json.id}/review`, { approved: true, note: 'BOSS复核同意' })
const raceExec = await Promise.all([finance.call('POST', `/data-repairs/${tExpB.json.id}/execute`), boss.call('POST', `/data-repairs/${tExpB.json.id}/execute`)])
assert(raceExec.filter((r) => [200, 201].includes(r.status)).length === 1 && raceExec.filter((r) => r.status === 409).length === 1, `同一工单并发执行未互斥：${raceExec.map((r) => r.status).join(',')}`)
assert((await smEmp1.call('GET', '/expenses')).json.every((e) => e.id !== dupExpB.json.id), '并发执行后重复费用未删除')

// 12c. 已入有效报销单的费用受保护：预览阻断、执行报错且事务零写入回滚
const tProtected = await admin.call('POST', '/data-repairs', { type: 'DUPLICATE_EXPENSE', targetEntityId: expenseId, reason: '故意测试受保护报销中费用不可强删', proposedChanges: {} })
await finance.call('POST', `/data-repairs/${tProtected.json.id}/review`, { approved: true })
const prevProtected = await finance.call('GET', `/data-repairs/${tProtected.json.id}/preview`)
assert(prevProtected.status === 200 && prevProtected.json.executable === false && prevProtected.json.blockers.length > 0, '受保护费用预览未给出阻断条件')
const execProtected = await finance.call('POST', `/data-repairs/${tProtected.json.id}/execute`)
assert(execProtected.status === 409 && execProtected.json.error?.code === 'REPAIR_PRECONDITION_FAILED', `受保护费用执行未被前置条件拦截：${execProtected.text}`)
const expStillThere = (await smEmp1.call('GET', '/expenses')).json.find((e) => e.id === expenseId)
assert(expStillThere && expStillThere.amount === 456.78, '事务失败后受保护费用数据被意外改动（未回滚）')
assert((await admin.call('GET', '/data-repairs')).json.find((t) => t.id === tProtected.json.id)?.status === 'APPROVED', '执行失败后工单状态被错误置为已执行')

// 12d. EXPENSE_OWNERSHIP 归属人修正：改为员工二后员工二可见、员工一不再可见
const emp2Me = await smEmp2.call('GET', '/auth/me')
const emp2UserId = emp2Me.json.user.id
const exp2Owner = (await smEmp1.call('GET', '/expenses')).json.find((e) => e.id === exp2.json.id)?.ownerUserId
const tOwner = await admin.call('POST', '/data-repairs', { type: 'EXPENSE_OWNERSHIP', targetEntityId: exp2.json.id, reason: '该笔费用实际由员工二垫付需变更归属', proposedChanges: { newOwnerUserId: emp2UserId } })
await finance.call('POST', `/data-repairs/${tOwner.json.id}/review`, { approved: true })
const execOwner = await finance.call('POST', `/data-repairs/${tOwner.json.id}/execute`)
assert([200, 201].includes(execOwner.status) && execOwner.json.status === 'EXECUTED', `归属人修正执行失败：${execOwner.text}`)
const exp2AfterEmp2 = (await smEmp2.call('GET', '/expenses')).json.find((e) => e.id === exp2.json.id)
assert(exp2AfterEmp2 && exp2AfterEmp2.ownerName === '冒烟员工二' && exp2AfterEmp2.ownerUserId !== exp2Owner, `执行后归属人未变为冒烟员工二：${JSON.stringify(exp2AfterEmp2)}`)
assert((await smEmp1.call('GET', '/expenses')).json.every((e) => e.id !== exp2.json.id), '变更归属后原归属员工仍可看到该费用')

// 12e. OTHER_LEDGER_ERROR 修改费用账务字段（金额/用途/备注）并持久化
const fieldExp = await smEmp2.call('POST', '/expenses', { date: '2026-12-29', title: `待改金额费用-${suffix}`, amount: 50, category: '其他', paymentMethod: '现金', vendor: '' })
const tFields = await admin.call('POST', '/data-repairs', { type: 'OTHER_LEDGER_ERROR', targetEntityId: fieldExp.json.id, reason: '报销录入金额有误需按凭证修正', proposedChanges: { fields: { amount: 66.6, title: '修正后的费用名称', notes: '由修正工单更正' } } })
await boss.call('POST', `/data-repairs/${tFields.json.id}/review`, { approved: true })
const execFields = await boss.call('POST', `/data-repairs/${tFields.json.id}/execute`)
assert([200, 201].includes(execFields.status) && execFields.json.status === 'EXECUTED', `字段修正执行失败：${execFields.text}`)
const fieldExpAfter = (await smEmp2.call('GET', '/expenses')).json.find((e) => e.id === fieldExp.json.id)
assert(fieldExpAfter?.amount === 66.6 && fieldExpAfter?.title === '修正后的费用名称', `字段修正未持久化到数据库：${JSON.stringify(fieldExpAfter)}`)

// 12f. PAYMENT_REGISTRATION_ERROR 撤销打款回退待打款，发票派生状态联动且可重新登记打款
const tPay = await admin.call('POST', '/data-repairs', { type: 'PAYMENT_REGISTRATION_ERROR', targetEntityId: rid, reason: '线下流水号登记错误需撤销重录', proposedChanges: { reason: '流水号录错更正' } })
await finance.call('POST', `/data-repairs/${tPay.json.id}/review`, { approved: true })
const execPay = await finance.call('POST', `/data-repairs/${tPay.json.id}/execute`)
assert([200, 201].includes(execPay.status) && execPay.json.status === 'EXECUTED', `打款登记修正执行失败：${execPay.text}`)
assert((await smEmp1.call('GET', '/reimbursements')).json.find((r) => r.id === rid)?.status === '待打款', '撤销打款后报销单未回退为待打款')
assert((await smEmp1.call('GET', '/invoices')).json.find((i) => i.id === invoiceId)?.status === '报销中', '撤销打款后关联发票派生状态未回落为报销中')
const repay = await finance.call('POST', `/reimbursements/${rid}/payment`, { paymentDate: '2026-12-30', paymentMethod: '银行转账', transactionReference: 'REPAID-001' }, { 'idempotency-key': `repair-repay-${suffix}` })
assert([200, 201].includes(repay.status) && repay.json.status === '已报销', `撤销后重新登记打款失败（可能唯一索引未释放）：${repay.text}`)


// 13. 设置页自动备份接口：角色权限、参数边界、立即备份兼容恢复校验器、下载与路径防护
const fs = await import('node:fs')
const os = await import('node:os')
const pathMod = await import('node:path')
const { readManifestAndVerify, safeCleanupStage } = await import('../../scripts/lib/local-backup.mjs')
const bkHrClient = new Client()
await bkHrClient.call('POST', '/auth/login', { username: 'hruser', password })
assert((await smEmp1.call('GET', '/backup/status')).status === 403, '普通员工不应能读取自动备份配置')
assert((await bkHrClient.call('GET', '/backup/status')).status === 403, '人事角色不应能读取自动备份配置')
assert(!('monthlyBudget' in (await bkHrClient.call('GET', '/company/settings')).json), '人事角色从设置接口获取到月度预算')

const bossBackupInit = await boss.call('GET', '/backup/status')
assert(bossBackupInit.status === 200 && typeof bossBackupInit.json.settings.enabled === 'boolean' && Array.isArray(bossBackupInit.json.backups), `BOSS 读取备份状态失败：${bossBackupInit.text}`)

const tempBackupDir = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'mingxi-smoke-backup-'))
try {
  assert((await finance.call('PATCH', '/backup/settings', { intervalHours: 0 })).status === 400, '间隔 0 小时应被参数校验拒绝')
  assert((await finance.call('PATCH', '/backup/settings', { keep: 200 })).status === 400, '保留份数超过上限应被拒绝')
  const savedBackupCfg = await finance.call('PATCH', '/backup/settings', { enabled: true, intervalHours: 12, keep: 2, outputDir: tempBackupDir })
  assert(savedBackupCfg.status === 200 && savedBackupCfg.json.settings.enabled === true && savedBackupCfg.json.settings.nextRunAt, `开启自动备份失败：${savedBackupCfg.text}`)

  const runBackup = await finance.call('POST', '/backup/run-now')
  assert([200, 201].includes(runBackup.status) && runBackup.json.result?.fileName, `立即备份失败：${runBackup.text}`)
  const archivePath = pathMod.join(tempBackupDir, runBackup.json.result.fileName)
  assert(fs.existsSync(archivePath) && fs.existsSync(`${archivePath}.sha256`), '备份压缩包或 sha256 校验文件未落盘')
  const verified = await readManifestAndVerify(archivePath)
  const expectedDbName = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
  assert(verified.manifest.format === 'mingxi-backup-v1' && verified.manifest.database === expectedDbName, `备份包 manifest 数据库名不匹配：${verified.manifest.database} vs ${expectedDbName}`)
  verified.cleanup()
  assert(runBackup.json.status.settings.lastRunStatus === 'SUCCESS', '备份成功后状态未记录为 SUCCESS')

  const dlRes = await fetch(`${baseURL}/api/v1/backup/download?file=${encodeURIComponent(runBackup.json.result.fileName)}`, { headers: { cookie: boss.cookie } })
  const dlBuf = await dlRes.arrayBuffer()
  assert(dlRes.status === 200 && dlBuf.byteLength === runBackup.json.result.byteSize, 'BOSS 下载备份压缩包大小不一致')
  assert((await finance.call('GET', `/backup/download?file=${encodeURIComponent('../../server/.env')}`)).status === 400, '备份下载路径穿越未被拦截')

  const disabledCfg = await finance.call('PATCH', '/backup/settings', { enabled: false })
  assert(disabledCfg.status === 200 && disabledCfg.json.settings.enabled === false && disabledCfg.json.settings.nextRunAt === null, '关闭自动备份后下次执行时间未清空')
} finally {
  safeCleanupStage(tempBackupDir)
}


// 14. P0：税号国标校验位拦截、批量打款（仅财务且逐张容错）、报销单 Excel 导出、发票 ZIP 打包与 Excel 批量导入
const ExcelJS = (await import('exceljs')).default
const AdmZip = (await import('adm-zip')).default
const rawApi = (client, method, path, body) => fetch(`${baseURL}/api/v1${path}`, {
  method,
  headers: { cookie: client.cookie, 'x-csrf-token': client.csrf, 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

const badCheckInv = await smEmp1.call('POST', '/invoices', { number: `3${String(Math.floor(10000000 + Math.random() * 89999999))}`.slice(0, 8), date: '2026-12-30', buyerName: '明晰E2E测试有限公司', buyerTaxId: '91310115MA1K4X8W6P', sellerName: '税号校验测试', amount: 10 })
assert(badCheckInv.status === 400 && badCheckInv.text.includes('末位应为 G'), `18 位税号校验位抄错未被拒绝或未提示正确末位：${badCheckInv.text}`)
const goodCheckInv = await smEmp1.call('POST', '/invoices', { number: `4${String(Math.floor(10000000 + Math.random() * 89999999))}`.slice(0, 8), date: '2026-12-30', buyerName: '小叮机器人科技（江苏）有限公司', buyerTaxId: '91321391MAEJDEQK8C', sellerName: '税号正确测试', amount: 10 })
assert(goodCheckInv.status === 201, `合法校验位税号被误拒：${goodCheckInv.text}`)

// 14a. 构造一张带原始 PDF 附件的待打款报销单 + 一张草稿报销单
const expZip = await smEmp1.call('POST', '/expenses', { date: '2026-12-30', title: `带附件报销费用-${suffix}`, amount: 66.5, category: '差旅交通', paymentMethod: '员工垫付', vendor: '带原件供应商', invoiceId: invWithAtt.json.invoice.id })
assert(expZip.status === 201, `创建带附件费用失败：${expZip.text}`)
const rZip = await smEmp1.call('POST', '/reimbursements', { title: `P0批量打款目标-${suffix}`, expenseIds: [expZip.json.id] })
assert(rZip.status === 201, `创建 P0 报销单失败：${rZip.text}`)
const rZipId = rZip.json.id
await smEmp1.call('POST', `/reimbursements/${rZipId}/advance`)
assert((await finance.call('POST', `/reimbursements/${rZipId}/advance`)).json.status === '待打款', 'P0 报销单未推进到待打款')
const expDraft = await smEmp1.call('POST', '/expenses', { date: '2026-12-30', title: `草稿报销费用-${suffix}`, amount: 38, category: '其他', paymentMethod: '现金' })
const rDraft = await smEmp1.call('POST', '/reimbursements', { title: `P0草稿拦截-${suffix}`, expenseIds: [expDraft.json.id] })
const rDraftId = rDraft.json.id

assert((await smEmp1.call('POST', '/reimbursements/batch-payment', { ids: [rZipId], paymentDate: '2026-12-30', paymentMethod: '银行转账' })).status === 403, '普通员工可调用批量打款')
assert((await boss.call('POST', '/reimbursements/batch-payment', { ids: [rZipId], paymentDate: '2026-12-30', paymentMethod: '银行转账' })).status === 403, 'BOSS 可调用批量打款（应仅财务）')
const bp = await finance.call('POST', '/reimbursements/batch-payment', { ids: [rZipId, rDraftId], paymentDate: '2026-12-30', paymentMethod: '银行转账', transactionReference: 'BATCH-SMOKE-01' })
assert([200, 201].includes(bp.status) && bp.json.summary.succeededCount === 1 && bp.json.summary.failedCount === 1, `批量打款逐张容错结果不符合预期：${bp.text}`)
assert(bp.json.succeeded[0].code === rZip.json.code && bp.json.failed[0].reason.includes('待打款'), `批量打款成功/失败明细不正确：${JSON.stringify(bp.json)}`)
assert((await finance.call('GET', '/reimbursements')).json.find((x) => x.id === rZipId)?.status === '已报销', '批量打款后目标报销单未变为已报销')
assert((await finance.call('GET', '/reimbursements')).json.find((x) => x.id === rDraftId)?.status === '待提交', '非待打款单据在批量打款中被错误改动')

// 14b. 报销单 Excel 导出与跨员工隔离
const expSheetRes = await rawApi(finance, 'POST', '/reimbursements/export-sheet', { ids: [rZipId, rDraftId] })
const expSheetBuf = Buffer.from(await expSheetRes.arrayBuffer())
assert(expSheetRes.status === 200 && (expSheetRes.headers.get('content-type') || '').includes('spreadsheetml'), `导出报销单 Excel 状态或类型错误：status=${expSheetRes.status} ct=${expSheetRes.headers.get('content-type')} body=${expSheetBuf.toString('utf8').slice(0, 500)}`)
const wbOut = new ExcelJS.Workbook()
await wbOut.xlsx.load(expSheetBuf)
const sheetText = JSON.stringify(wbOut.worksheets[0].getSheetValues())
assert(sheetText.includes('报销人（签字）') && sheetText.includes(rZip.json.code) && sheetText.includes('合计'), '导出的 Excel 缺少签字栏、合计或报销单号')
assert((await rawApi(smEmp2, 'POST', '/reimbursements/export-sheet', { ids: [rZipId] })).status === 404, '员工二可导出员工一的报销单 Excel')

// 14c. 发票原件 ZIP 打包（含原件 PDF 与清单 CSV，权限按报销单可见范围隔离）
const zipRes = await rawApi(finance, 'POST', '/reimbursements/download-zip', { ids: [rZipId] })
assert(zipRes.status === 200 && (zipRes.headers.get('content-type') || '').includes('application/zip'), `ZIP 下载失败：${zipRes.status}`)
const zipBuf = Buffer.from(await zipRes.arrayBuffer())
const zipObj = new AdmZip(zipBuf)
const entryNames = zipObj.getEntries().map((e) => e.entryName)
assert(entryNames.some((n) => n.endsWith('.pdf')) && entryNames.some((n) => n.endsWith('报销发票清单.csv')), `ZIP 内缺少 PDF 原件或清单文件：${entryNames.join(',')}`)
assert((await rawApi(smEmp2, 'POST', '/reimbursements/download-zip', { ids: [rZipId] })).status === 404, '员工二可打包下载员工一报销单的发票原件')
assert((await finance.call('POST', '/reimbursements/download-zip', { ids: [rDraftId] })).status === 404, '无附件报销单应明确提示无原件可打包而不是返回空压缩包')

// 14d. Excel 模板下载与批量导入（逐行校验、姓名匹配、重名/不存在保护）
const tplRes = await rawApi(smEmp1, 'GET', '/reimbursements/expense-import-template')
assert(tplRes.status === 200, '下载费用导入模板失败')
const tplWb = new ExcelJS.Workbook()
await tplWb.xlsx.load(await tplRes.arrayBuffer())
assert(tplWb.worksheets.length >= 2, '模板应包含填写说明页')

const buildImportBook = async (rows) => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('费用批量导入模板')
  ws.getRow(1).values = ['费用日期', '报销人姓名', '费用用途', '金额（元）', '类别', '付款方式', '供应商/商户', '发票号码（选填）', '备注']
  rows.forEach((r, i) => { ws.getRow(i + 2).values = r })
  return Buffer.from(await wb.xlsx.writeBuffer())
}
const uploadImport = (client, buf, name = 'import.xlsx') => {
  const form = new FormData()
  form.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name)
  return client.call('POST', '/reimbursements/import-expenses', form)
}

const finImportBook = await buildImportBook([
  ['2026-12-30', '', `导入费用A-${suffix}`, 74.95, '差旅交通', '员工垫付', '打车平台', '', '自测A'],
  ['2026-12-30', '冒烟员工一', `导入费用B-${suffix}`, 100.5, '办公用品', '员工垫付', '文具店', invNo, '代录员工一'],
  ['2026-12-30', '不存在的人名xyz', `导入费用C-${suffix}`, 20, '其他', '现金', '', '', ''],
  ['2026-12-30', '', `导入费用D-${suffix}`, 15.25, '其他', '现金', '', '99999999', ''],
  ['2026-12-30', '', `导入费用E-${suffix}`, -5, '其他', '现金', '', '', ''],
])
const finImport = await uploadImport(finance, finImportBook)
assert(finImport.status === 201 && finImport.json.createdCount === 2 && finImport.json.failedCount === 3, `财务批量导入结果计数不对：${finImport.text}`)
const failMsgs = finImport.json.results.filter((r) => !r.ok).map((r) => `${r.rowNumber}:${r.message}`).join('|')
assert(finImport.json.results.find((r) => r.rowNumber === 4 && !r.ok) && failMsgs.includes('不在当前公司在职成员'), `不存在报销人未按预期报错：${failMsgs}`)
assert(finImport.json.results.find((r) => r.rowNumber === 5 && r.message.includes('未在发票库中找到')) && finImport.json.results.find((r) => r.rowNumber === 6 && r.message.includes('金额')), `坏票号/负数金额行未按行拦截：${failMsgs}`)
const emp1Expenses = await smEmp1.call('GET', '/expenses')
assert(emp1Expenses.json.some((e) => e.title === `导入费用B-${suffix}` && e.reimbursementId === undefined), '财务代录给冒烟员工一的导入费用未正确归属到其名下且应为未报销状态')

const empSelfImportBook = await buildImportBook([
  ['2026-12-30', '', `员工自导入-${suffix}`, 18.8, '其他', '现金', '', '', ''],
  ['2026-12-30', '冒烟员工二', `越权代录-${suffix}`, 19.9, '其他', '现金', '', '', ''],
])
const empSelfImport = await uploadImport(smEmp1, empSelfImportBook)
assert(empSelfImport.status === 201 && empSelfImport.json.createdCount === 1 && empSelfImport.json.failedCount === 1 && empSelfImport.json.results[1].message.includes('只能导入本人'), `员工导入权限保护失效：${empSelfImport.text}`)
assert((await uploadImport(smEmp1, Buffer.from('not excel'), 'bad.xls')).status === 400, '非 .xlsx 导入文件未被拒绝')


// 15. P1 模块 + 简易工资/个人工资核算：项目预算拦截、申请核销、进销项与现金流联动、通知反馈、累计预扣个税与权限隔离
// 15a. 项目预算标签与超预算拦截
assert((await smEmp1.call('POST', '/projects', { name: '越权建项目' })).status === 403, '普通员工可创建项目档案')
assert((await smEmp1.call('GET', '/projects')).status === 403 && (await admin.call('GET', '/projects')).status === 403, '员工或 admin 可直接读取项目预算列表')
const proj1 = await finance.call('POST', '/projects', { name: `P1展会项目-${suffix}`, budget: 1000, warnPct: 50, hardBlock: true })
assert([200, 201].includes(proj1.status) && proj1.json.id, `创建项目失败：${proj1.text}`)
const proj1Id = proj1.json.id
const projectOptions = await smEmp1.call('GET', '/projects/options')
assert(projectOptions.status === 200 && projectOptions.json.some((p) => p.id === proj1Id) && projectOptions.json.every((p) => !('budget' in p) && !('spent' in p) && !('warnPct' in p) && !('hardBlock' in p)), '项目选项接口泄露预算、成本或控制参数')
assert((await smEmp1.call('POST', '/expenses', { date: '2026-12-29', title: `项目内费用-${suffix}`, amount: 600, category: '市场推广', paymentMethod: '员工垫付', projectId: proj1Id })).status === 201, '预算内费用未保存成功')
const projList1 = await finance.call('GET', '/projects')
assert(projList1.json.find((p) => p.id === proj1Id)?.spent === 600 && projList1.json.find((p) => p.id === proj1Id)?.warning === true, '项目归集成本与预警比例计算不对')
const overProjExp = await smEmp1.call('POST', '/expenses', { date: '2026-12-29', title: `超预算应拦截-${suffix}`, amount: 500, category: '市场推广', paymentMethod: '员工垫付', projectId: proj1Id })
assert(overProjExp.status === 409 && overProjExp.json.error?.code === 'PROJECT_BUDGET_EXCEEDED' && !overProjExp.text.includes('预算 ¥'), `超预算硬拦截未生效或错误提示泄露预算金额：${overProjExp.text}`)

// 15b. 事前申请/备用金审批与核销进度
const reqA = await smEmp1.call('POST', '/requests', { type: 'LOAN', title: `出差备用金-${suffix}`, amount: 500, reason: '客户出差借款' })
assert([200, 201].includes(reqA.status) && reqA.json.status === 'PENDING', `发起借款申请失败：${reqA.text}`)
assert((await smEmp1.call('POST', `/requests/${reqA.json.id}/review`, { approved: true })).status === 403, '员工可审批自己的借款申请')
// 对已通过申请重复审批返回 409 防并发重复处理
const firstRevA = await finance.call('POST', `/requests/${reqA.json.id}/review`, { approved: true })
assert([200, 201].includes(firstRevA.status) && firstRevA.json.status === 'APPROVED', `首次审批申请失败：${firstRevA.text}`)
assert((await finance.call('POST', `/requests/${reqA.json.id}/review`, { approved: true })).status === 409, '重复审批同一申请未被拦截')
const reqB = await smEmp1.call('POST', '/requests', { type: 'PURCHASE', title: `采购申请核销-${suffix}`, amount: 500 })
const revB = await finance.call('POST', `/requests/${reqB.json.id}/review`, { approved: true, note: '预算内同意' })
assert(revB.status === 200 && revB.json.status === 'APPROVED', `财务审批申请失败：${revB.text}`)
const expForLink = await smEmp1.call('POST', '/expenses', { date: '2026-12-29', title: `借款核销费用-${suffix}`, amount: 300, category: '差旅交通', paymentMethod: '员工垫付' })
// 用员工二的费用测试越权归属拦截（先由员工二自建一笔）
const emp2OwnExp = await smEmp2.call('POST', '/expenses', { date: '2026-12-29', title: `员工二自留费用-${suffix}`, amount: 80, category: '其他', paymentMethod: '现金' })
assert((await smEmp1.call('PATCH', `/requests/${reqB.json.id}/expenses`, { expenseIds: [emp2OwnExp.json.id] })).status === 400, '申请可关联非申请人本人费用')
const linkOk = await smEmp1.call('PATCH', `/requests/${reqB.json.id}/expenses`, { expenseIds: [expForLink.json.id] })
assert(linkOk.status === 200 && linkOk.json.linkedAmount === 300 && linkOk.json.progressPct === 60, `申请关联费用核销金额计算错误：${linkOk.text}`)
const settleB = await smEmp1.call('POST', `/requests/${reqB.json.id}/settle`)
assert([200, 201].includes(settleB.status) && settleB.json.status === 'SETTLED', `申请核销结清失败：${settleB.text}`)
void reqA

// 15c. 进项/销项方向与收支台账现金流自动入账
const outInv = await smEmp1.call('POST', '/invoices', { number: `5${String(Math.floor(10000000 + Math.random() * 89999999))}`.slice(0, 8), direction: 'OUTBOUND', date: '2026-12-30', buyerName: '购买客户公司', sellerName: '明晰E2E测试有限公司', amount: 3000 })
assert(outInv.status === 201 && outInv.json.invoice.direction === 'OUTBOUND', `销项发票保存方向失败：${outInv.text}`)
assert((await smEmp1.call('GET', '/cashflow')).status === 403, '普通员工可查看公司现金流收支台账')
const cf12 = await finance.call('GET', '/cashflow?month=2026-12')
assert(cf12.status === 200 && cf12.json.summary.autoExpense > 0 && cf12.json.items.some((i) => i.sourceType === 'REIMBURSEMENT'), `报销打款未自动计入现金流支出：${JSON.stringify(cf12.json.summary)}`)
const ridTitleItems = cf12.json.items.filter((i) => i.title === `报销打款：冒烟报销单-${suffix}`)
assert(ridTitleItems.length === 1, `同一报销单打款/撤销重打后现金流重复入账：${ridTitleItems.length} 条`)
const manualCf = await finance.call('POST', '/cashflow', { direction: 'INCOME', amount: 20000, entryDate: '2026-12-29', category: '客户回款', title: `回款测试-${suffix}` })
assert([200, 201].includes(manualCf.status), '手工收入流水创建失败')
const manualId = manualCf.json.id
const autoEntryId = ridTitleItems[0].id
assert((await finance.call('PATCH', `/cashflow/${autoEntryId}`, { amount: 1 })).status === 400, '自动入账流水可被手工篡改金额')
assert((await finance.call('PATCH', `/cashflow/${manualId}`, { amount: 21000 })).status === 200, '手工流水金额修改失败')
assert((await finance.call('DELETE', `/cashflow/${manualId}`)).status === 200, '手工流水删除失败')

// 15d. 意见反馈回复闭环与站内通知隔离
const fb = await smEmp1.call('POST', '/feedback', { content: '希望报销单支持导出备注列', pagePath: '/reimbursements' })
assert([200, 201].includes(fb.status), '员工提交意见反馈失败')
assert(!(await smEmp2.call('GET', '/feedback')).json.some((f) => f.id === fb.json.id), '员工二可看到员工一的私有反馈')
const admFbList = (await admin.call('GET', '/feedback')).json
assert(admFbList.some((f) => f.id === fb.json.id && f.canReply === true), 'admin 看不到公司反馈列表')
const fbReply = await admin.call('POST', `/feedback/${fb.json.id}/reply`, { reply: '已记录，下个迭代支持' })
assert(fbReply.status === 201 || fbReply.status === 200, `admin 回复反馈失败：${fbReply.text}`)
const empNotices = await smEmp1.call('GET', '/notifications')
assert(empNotices.status === 200 && empNotices.json.unreadCount > 0 && empNotices.json.items.some((n) => n.title.includes('问题反馈')), '员工未收到反馈回复与业务站内通知')
assert((await smEmp2.call('GET', '/notifications')).json.items.every((n) => !n.title.includes('问题反馈') || n.id !== empNotices.json.items[0].id), '通知跨员工串号')
assert((await smEmp1.call('POST', '/notifications/read', {})).json.unreadCount === 0, '全部标记已读后仍有未读角标')

// 15e. 简易工资核算：角色隔离、累计预扣个税精确值、已发放写现金流、本人工资条隔离
assert((await smEmp1.call('GET', '/payroll/profiles')).status === 403, '普通员工可查看全员薪资档案')
assert((await admin.call('GET', '/payroll/profiles')).status === 403, 'admin 可查看全员薪资档案（薪资隐私应仅财务/BOSS）')
assert((await bkHrClient.call('GET', '/payroll/records')).status === 403, '人事角色可查看工资发放记录')
assert((await boss.call('GET', '/payroll/records')).status === 200, 'BOSS 应可查看工资核算记录')
assert((await smEmp1.call('GET', '/payroll/rates')).status === 200, '员工个人工资测算无法获取比例参数')
// admin 为纯维护/开发测试账号：不进薪资档案与核算，不可写项目预算；人事/BOSS 不可授予 admin 角色
const adminUserId = (await admin.call('GET', '/auth/me')).json.user.id
assert(adminUserId && (await finance.call('PUT', `/payroll/profiles/${adminUserId}`, { employeeType: 'REGULAR', baseSalary: 8000 })).status === 400, 'admin 薪资档案未被后端拦截')
const allSalaryProfiles = (await finance.call('GET', '/payroll/profiles')).json
assert(allSalaryProfiles.every((row) => row.userId !== adminUserId), '全员薪资档案列表泄露 admin 记录')
assert((await finance.call('POST', '/payroll/calculate', { period: '2026-03', userIds: [adminUserId] })).json.updatedCount === 0, 'admin 被纳入月度工资核算')
assert((await admin.call('POST', '/projects', { name: 'admin越权项目', budget: 100 })).status === 403, 'admin 创建项目预算未被拒绝')
assert((await boss.call('POST', '/accounts', { username: `bossmkadmin-${suffix}`, name: '越权', role: 'admin', password })).status === 403, 'BOSS 可创建 admin 角色')
assert((await bkHrClient.call('POST', '/accounts', { username: `hrmkadmin-${suffix}`, name: '越权', role: 'admin', password })).status === 403, '人事可创建 admin 角色')

await finance.call('PUT', '/payroll/config', { pensionRateBp: 800, medicalRateBp: 200, medicalFixed: 10, unemploymentRateBp: 50, housingFundRateBp: 1000, companyHousingFundRateBp: 1000 })
const emp1SalaryUserId = (await smEmp1.call('GET', '/auth/me')).json.user.id
const profEmp1 = await finance.call('PUT', `/payroll/profiles/${emp1SalaryUserId}`, { employeeType: 'REGULAR', baseSalary: 15000, socialBase: 15000, housingBase: 15000, extraDeduction: 0 })
assert(profEmp1.status === 200, `保存薪资档案失败：${profEmp1.text}`)

const calcJan = await finance.call('POST', '/payroll/calculate', { period: '2026-01', userIds: [emp1SalaryUserId] })
assert(calcJan.status === 200 || calcJan.status === 201, `月度工资核算失败：${calcJan.text}`)
const janRec = calcJan.json.records.find((r) => r.userId === emp1SalaryUserId)
assert(janRec && janRec.gross === 15000 && janRec.socialInsurance === 1585 && janRec.housingFund === 1500 && Math.abs(janRec.tax - 207.45) < 0.001 && Math.abs(janRec.net - 11707.55) < 0.001, `1 月工资累计预扣数值不正确：${JSON.stringify(janRec)}`)

const emp1Payslips = await smEmp1.call('GET', '/payroll/my?year=2026')
assert(emp1Payslips.json.some((r) => r.period === '2026-01' && Math.abs(r.tax - 207.45) < 0.001), '员工查看本人工资条失败')
const emp2Payslips = await smEmp2.call('GET', '/payroll/my?year=2026')
assert(!emp2Payslips.json.some((r) => r.userId === emp1SalaryUserId), '员工二查到了员工一的工资条')

const paidJan = await finance.call('POST', `/payroll/${janRec.id}/status`, { action: 'PAID', paymentDate: '2026-01-28' })
assert((paidJan.status === 200 || paidJan.status === 201) && paidJan.json.status === 'PAID', `标记工资已发放失败：${paidJan.text}`)
const cfJan = await finance.call('GET', '/cashflow?month=2026-01')
assert(cfJan.json.items.some((i) => i.sourceType === 'PAYROLL' && Math.abs(i.amount - janRec.net) < 0.001), '工资实发未自动计入现金流支出')
const recalcPaidJan = await finance.call('POST', '/payroll/calculate', { period: '2026-01', userIds: [emp1SalaryUserId] })
assert(recalcPaidJan.json.updatedCount === 0 && recalcPaidJan.json.skipped.length === 1, '已发放工资记录可被重复核算覆盖')

const calcFeb = await finance.call('POST', '/payroll/calculate', { period: '2026-02', userIds: [emp1SalaryUserId] })
const febRec = calcFeb.json.records[0]
assert(febRec && febRec.cumulativeIncome === 30000 && Math.abs(febRec.tax - 207.45) < 0.001, `2 月累计预扣累计收入未累计：${JSON.stringify(febRec)}`)

const undoJan = await finance.call('POST', `/payroll/${janRec.id}/status`, { action: 'UNDO_PAID' })
assert(undoJan.json.status === 'DRAFT' && (await finance.call('GET', '/cashflow?month=2026-01')).json.items.every((i) => i.sourceType !== 'PAYROLL'), '撤销工资发放后现金流支出未同步移除')

// 劳务报酬测试（员工二）
const emp2SalaryUserId = (await smEmp2.call('GET', '/auth/me')).json.user.id
await finance.call('PUT', `/payroll/profiles/${emp2SalaryUserId}`, { employeeType: 'LABOR', baseSalary: 10000 })
const laborCalc = await finance.call('POST', '/payroll/calculate', { period: '2026-01', userIds: [emp2SalaryUserId] })
const laborRec = laborCalc.json.records.find((r) => r.userId === emp2SalaryUserId)
assert(laborRec && laborRec.tax === 1600 && laborRec.socialInsurance === 0 && laborRec.net === 8400, `劳务报酬预扣计算错误：${JSON.stringify(laborRec)}`)

const payrollWbRes = await rawApi(finance, 'GET', '/payroll/export-workbook?period=2026-01')
assert(payrollWbRes.status === 200, '导出工资发放与工资条 Excel 失败')
const payrollWb = new ExcelJS.Workbook()
await payrollWb.xlsx.load(Buffer.from(await payrollWbRes.arrayBuffer()))
assert(payrollWb.worksheets.length === 2 && JSON.stringify(payrollWb.worksheets[1].getSheetValues()).includes('本月个税'), '工资导出 Excel 缺少工资条明细工作表')

const bankTemplateRes = await rawApi(finance, 'GET', '/cashflow/bank-statements/template')
assert(bankTemplateRes.status === 200 && (bankTemplateRes.headers.get('content-type') || '').includes('spreadsheetml'), '下载银行流水导入模板失败')

const bankLedgerEntry = await finance.call('POST', '/cashflow', { direction: 'EXPENSE', amount: 321.45, entryDate: '2026-03-10', category: '办公用品', title: '购买办公耗材', counterparty: '测试文具供应商有限公司' })
assert(bankLedgerEntry.status === 201 || bankLedgerEntry.status === 200, `创建对账用手工台账失败：${bankLedgerEntry.text}`)
const bankLedgerId = bankLedgerEntry.json.id

const bankWb = new ExcelJS.Workbook()
const bankWs = bankWb.addWorksheet('流水')
bankWs.addRow(['交易日期', '摘要', '对方户名', '收入金额', '支出金额', '余额', '交易流水号'])
bankWs.addRow(['2026-03-10', '网银支付耗材款', '测试文具供应商有限公司', '', 321.45, 5000, `SER-A-${suffix}`])
bankWs.addRow(['2026-03-12', '收到客户回款', '测试回款客户有限公司', 1500, '', 6500, `SER-B-${suffix}`])
const bankFileBuf = Buffer.from(await bankWb.xlsx.writeBuffer())
const bankFd = new FormData()
bankFd.append('file', new Blob([bankFileBuf]), '银行流水测试.xlsx')
const bankPreview = await finance.call('POST', '/cashflow/bank-statements/preview', bankFd)
assert(bankPreview.status === 201 || bankPreview.status === 200, `银行流水预览失败：${bankPreview.text}`)
assert(bankPreview.json.totalParsed === 2 && bankPreview.json.newCount === 2 && bankPreview.json.suggestedCount === 1, '银行流水预览计数或智能匹配数不对')
assert(bankPreview.json.rows[0].suggestedEntryId === bankLedgerId, '银行流水未智能匹配到金额与日期一致的台账记录')

const bankImportBody = {
  fileName: '银行流水测试.xlsx',
  rows: bankPreview.json.rows.map((r) => ({ tradeDate: r.tradeDate, summary: r.summary, counterparty: r.counterparty, direction: r.direction, amount: r.amount, balance: r.balance, serialNo: r.serialNo, selectedEntryId: r.suggestedEntryId })),
}
const bankImp1 = await finance.call('POST', '/cashflow/bank-statements/import', bankImportBody)
assert((bankImp1.status === 200 || bankImp1.status === 201) && bankImp1.json.imported === 2 && bankImp1.json.matched === 1 && bankImp1.json.duplicatesSkipped === 0, `银行流水首次导入结果异常：${bankImp1.text}`)
const bankImp2 = await finance.call('POST', '/cashflow/bank-statements/import', bankImportBody)
assert(bankImp2.json.imported === 0 && bankImp2.json.duplicatesSkipped === 2, '重复导入同一银行流水未被幂等跳过')

const bankList1 = await finance.call('GET', '/cashflow/bank-statements?month=2026-03')
assert(bankList1.status === 200 && bankList1.json.summary.matchedCount === 1 && bankList1.json.summary.unmatchedCount === 1, '银行流水列表对账汇总不正确')
const unmatchedBankLine = bankList1.json.items.find((i) => !i.reconciled)
const mismatchMatch = await finance.call('POST', `/cashflow/bank-statements/${unmatchedBankLine.id}/reconcile`, { entryId: bankLedgerId })
assert(mismatchMatch.status === 400, '金额不一致的银行流水与台账不应允许对账成功')

const matchIncomeLedger = await finance.call('POST', '/cashflow', { direction: 'INCOME', amount: 1500, entryDate: '2026-03-12', category: '销售收入', title: '客户货款', counterparty: '测试回款客户有限公司' })
const manualMatch = await finance.call('POST', `/cashflow/bank-statements/${unmatchedBankLine.id}/reconcile`, { entryId: matchIncomeLedger.json.id })
assert(manualMatch.status === 200 || manualMatch.status === 201, `人工指定对账失败：${manualMatch.text}`)
const bankList2 = await finance.call('GET', '/cashflow/bank-statements?month=2026-03&status=MATCHED')
assert(bankList2.json.summary.count === 2 && bankList2.json.summary.matchedCount === 2, '人工对账后 MATCHED 筛选结果不正确')
const unMatchRes = await finance.call('POST', `/cashflow/bank-statements/${unmatchedBankLine.id}/reconcile`, { entryId: null })
assert((unMatchRes.status === 200 || unMatchRes.status === 201) && (await finance.call('GET', '/cashflow/bank-statements?month=2026-03&status=UNMATCHED')).json.summary.count === 1, '取消对账后未对账数量未恢复')

assert((await smEmp1.call('GET', '/cashflow/bank-statements')).status === 403, '普通员工不应查看银行流水对账')
assert((await admin.call('GET', '/cashflow/bank-statements')).status === 200, 'admin 应可只读核查银行流水')
assert((await admin.call('POST', '/cashflow/bank-statements/import', bankImportBody)).status === 403, 'admin 不应执行银行流水写入')
const bankAfter = await finance.call('GET', '/cashflow?month=2026-03')
assert(bankAfter.json.items.filter((i) => i.amount === 321.45 || i.amount === 1500).length === 2, '银行流水对账过程不应重复生成或篡改收支台账金额')

const partnerInvalidTax = await finance.call('POST', '/business-partners', { type: 'SUPPLIER', name: `错误税号供应商${suffix}`, taxId: '91310115MA1K4X8W6P' })
assert(partnerInvalidTax.status === 400 && partnerInvalidTax.text.includes('末位应为 G'), `供应商税号校验位错误未被拦截：${partnerInvalidTax.text}`)

const partnerCreate = await finance.call('POST', '/business-partners', { type: 'SUPPLIER', name: `冒烟月结供应商${suffix}`, taxId: '91310115MA1K4X8W6G', category: '办公用品', bankName: '工商银行测试支行', bankAccount: '6222001122334455' })
assert((partnerCreate.status === 200 || partnerCreate.status === 201) && partnerCreate.json.name, `创建供应商档案失败：${partnerCreate.text}`)
const partnerId = partnerCreate.json.id
assert((await finance.call('POST', '/business-partners', { type: 'SUPPLIER', name: `冒烟月结供应商${suffix}` })).status === 409, '同名往来单位重复建档未被 409 拦截')
assert((await smEmp1.call('GET', '/business-partners')).status === 403, '普通员工可查看往来单位档案')
assert((await admin.call('GET', '/business-partners')).status === 403 && (await admin.call('POST', '/business-partners', { name: 'admin越权供应商' })).status === 403, 'admin 访问往来单位接口未被拒绝')

const candidatesRes = await finance.call('GET', '/business-partners/invoice-candidates')
assert(candidatesRes.status === 200 && Array.isArray(candidatesRes.json.items) && candidatesRes.json.items.every((c) => c.name !== `冒烟月结供应商${suffix}`), '从发票提取供应商候选未排除已建档单位')
if (candidatesRes.json.items.length > 0) {
  const batch1 = await finance.call('POST', '/business-partners/batch-import', { items: candidatesRes.json.items.slice(0, 3).map((c) => ({ name: c.name, taxId: c.taxId, category: c.category })) })
  assert((batch1.status === 200 || batch1.status === 201) && batch1.json.created >= 1, `从发票批量导入供应商失败：${batch1.text}`)
  const batch2 = await finance.call('POST', '/business-partners/batch-import', { items: candidatesRes.json.items.slice(0, 3).map((c) => ({ name: c.name, taxId: c.taxId, category: c.category })) })
  assert(batch2.json.created === 0 && batch2.json.skipped === Math.min(3, candidatesRes.json.items.length), '批量导入重复供应商未跳过')
}

const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
const planCreate = await finance.call('POST', '/payment-plans', { partnerId, title: `冒烟逾期房租计划${suffix}`, amount: 567.89, plannedDate: yesterdayStr })
assert((planCreate.status === 200 || planCreate.status === 201) && planCreate.json.overdue === true, `创建逾期付款计划失败：${planCreate.text}`)
const planId = planCreate.json.id

const planFromInvoice = await finance.call('POST', '/payment-plans', { invoiceId, plannedDate: '2027-01-15' })
assert((planFromInvoice.status === 200 || planFromInvoice.status === 201) && Number(planFromInvoice.json.amount) > 0 && planFromInvoice.json.partnerName, `从发票关联创建计划未自动带出金额：${planFromInvoice.text}`)

assert((await boss.call('POST', `/payment-plans/${planId}/confirm-payment`, { paymentMethod: '银行转账' })).status === 403, 'BOSS 不应能确认付款计划打款')
const planByBoss = await boss.call('POST', '/payment-plans', { partnerName: `BOSS创建的计划单位${suffix}`, title: 'BOSS排期计划', amount: 120, plannedDate: '2027-02-01' })
assert((planByBoss.status === 200 || planByBoss.status === 201) && [200, 201].includes((await boss.call('POST', `/payment-plans/${planByBoss.json.id}/cancel`, { reason: '计划调整' })).status), 'BOSS 新建或取消付款计划失败')

const confirmPay = await finance.call('POST', `/payment-plans/${planId}/confirm-payment`, { paymentDate: yesterdayStr, paymentMethod: '银行转账', paymentReference: `SMOKE-REF-${suffix}` })
assert((confirmPay.status === 200 || confirmPay.status === 201) && confirmPay.json.status === 'PAID', `财务确认付款计划失败：${confirmPay.text}`)
assert((await finance.call('POST', `/payment-plans/${planId}/confirm-payment`, { paymentMethod: '银行转账' })).status === 409, '重复确认同一付款计划未被拦截')
const cfAfterPlanPay = await finance.call('GET', '/cashflow?month=' + yesterdayStr.slice(0, 7))
const planCashItem = cfAfterPlanPay.json.items.find((i) => i.sourceType === 'PAYMENT_PLAN' && Math.abs(i.amount - 567.89) < 0.001)
assert(Boolean(planCashItem) && planCashItem.editable === false && planCashItem.counterparty === `冒烟月结供应商${suffix}`, '确认付款后未自动生成锁定防重的 PAYMENT_PLAN 现金流')
assert((await finance.call('PATCH', `/cashflow/${planCashItem.id}`, { amount: 1 })).status === 400, '付款计划自动流水可被手工篡改金额')
assert((await finance.call('POST', `/payment-plans/${planId}/cancel`, { reason: '试图直接取消已付款' })).status === 400, '已付款计划未先撤销付款竟可直接取消')

assert((await boss.call('POST', `/payment-plans/${planId}/undo-payment`)).status === 403, 'BOSS 不应能撤销付款')
const undoPlanPay = await finance.call('POST', `/payment-plans/${planId}/undo-payment`)
assert((undoPlanPay.status === 200 || undoPlanPay.status === 201) && undoPlanPay.json.status === 'PENDING', '财务撤销付款失败')
const cfAfterUndo = await finance.call('GET', '/cashflow?month=' + yesterdayStr.slice(0, 7))
assert(!cfAfterUndo.json.items.some((i) => i.sourceType === 'PAYMENT_PLAN' && Math.abs(i.amount - 567.89) < 0.001), '撤销付款后对应自动现金流未移除')
assert((await finance.call('POST', `/payment-plans/${planId}/cancel`, { reason: '供应商更换' })).json.status === 'CANCELLED', '撤销付款后取消计划失败')

const vInc = await finance.call('POST', '/cashflow', { direction: 'INCOME', amount: 2000, entryDate: '2027-06-05', category: '销售收入', title: '凭证测试客户回款' })
const vExp = await finance.call('POST', '/cashflow', { direction: 'EXPENSE', amount: 100.5, entryDate: '2027-06-06', category: '办公用品', title: '凭证测试办公采购' })
assert((vInc.status === 201 || vInc.status === 200) && (vExp.status === 201 || vExp.status === 200), '创建凭证测试手工流水失败')

const vPlan = await finance.call('POST', '/payment-plans', { partnerName: '凭证测试供应商', title: '凭证测试对公付款', amount: 321, plannedDate: '2027-06-10' })
const vPlanPay = await finance.call('POST', `/payment-plans/${vPlan.json.id}/confirm-payment`, { paymentDate: '2027-06-10', paymentMethod: '银行转账' })
assert((vPlanPay.status === 200 || vPlanPay.status === 201) && vPlanPay.json.paidDate === '2027-06-10', `付款计划打款未保存实际付款日期 paidDate：${vPlanPay.text}`)

const vPreviewDefault = await finance.call('GET', '/vouchers/preview?month=2027-06')
assert(vPreviewDefault.status === 200, `读取凭证预览失败：${vPreviewDefault.text}`)
assert(vPreviewDefault.json.summary.voucherCount === 3 && vPreviewDefault.json.sourceCounts.MANUAL === 2 && vPreviewDefault.json.sourceCounts.PAYMENT_PLAN === 1 && vPreviewDefault.json.sourceCounts.REIMBURSEMENT === 0, `凭证预览未按业务单据去重汇总：${JSON.stringify(vPreviewDefault.json.summary)}`)
assert(vPreviewDefault.json.summary.balanced === true && Math.abs(vPreviewDefault.json.summary.totalDebit - 2421.5) < 0.001 && Math.abs(vPreviewDefault.json.summary.totalCredit - 2421.5) < 0.001, '小规模默认凭证借贷金额不平衡或总额错误')

assert((await boss.call('PUT', '/vouchers/config', vPreviewDefault.json.config)).status === 403, 'BOSS 不应修改会计科目映射配置')
const vCfgBody = { ...vPreviewDefault.json.config, bankSubject: '1002.01 招行基本户', separateTax: true, categoryMap: { ...vPreviewDefault.json.config.categoryMap, 办公用品: '6602.01 管理费用-办公' } }
const vCfgSave = await finance.call('PUT', '/vouchers/config', vCfgBody)
assert((vCfgSave.status === 200) && vCfgSave.json.config.bankSubject === '1002.01 招行基本户' && vCfgSave.json.config.separateTax === true, `财务保存科目映射失败：${vCfgSave.text}`)
const vPreviewCustom = await finance.call('GET', '/vouchers/preview?month=2027-06')
assert(vPreviewCustom.json.entries.some((e) => e.subjectCode === '1002.01' && e.subjectName === '招行基本户'), '自定义银行存款科目编码未应用到凭证分录')
assert(vPreviewCustom.json.entries.some((e) => e.subjectCode === '6602.01'), '自定义办公用品科目映射未应用到凭证分录')

const vExportRes = await rawApi(finance, 'GET', '/vouchers/export?month=2027-06')
assert(vExportRes.status === 200 && (vExportRes.headers.get('content-type') || '').includes('spreadsheetml'), '导出记账凭证 Excel 失败')
const vWb = new ExcelJS.Workbook()
await vWb.xlsx.load(Buffer.from(await vExportRes.arrayBuffer()))
assert(vWb.worksheets.length === 2, '凭证 Excel 应包含「记账凭证分录」与「科目汇总与平衡校验」两个工作表')
const vDetailWs = vWb.worksheets[0]
assert(vDetailWs.rowCount === vPreviewCustom.json.summary.entryCount + 1, '凭证分录工作表应为纯数据行（不含混入的合计行）')
let vStringCodeFound = false
vDetailWs.eachRow((row, rowNumber) => { if (rowNumber > 1 && row.getCell(5).value === '1002.01' && typeof row.getCell(5).value === 'string') vStringCodeFound = true })
assert(vStringCodeFound, '导出的科目编码列未以文本格式保留编码原样')
const vSummaryText = JSON.stringify(vWb.worksheets[1].getSheetValues())
assert(vSummaryText.includes('借贷平衡（差额 0.00）'), '凭证汇总表缺少借贷平衡校验结论')

assert((await finance.call('GET', '/vouchers/preview?month=2099-01')).json.summary.voucherCount === 0, '空月份应返回 0 张平衡凭证')
assert((await smEmp1.call('GET', '/vouchers/preview?month=2027-06')).status === 403, '普通员工可读取记账凭证')
assert((await admin.call('GET', '/vouchers/preview?month=2027-06')).status === 403 && (await admin.call('GET', '/vouchers/export?month=2027-06')).status === 403, 'admin 不应导出或查看记账凭证')


// 多级审批与职责分离测试（测试结束恢复关闭规则，避免影响浏览器 E2E）
const arDefault = await finance.call('GET', '/approval-rules')
assert(arDefault.status === 200 && arDefault.json.enabled === false && arDefault.json.thresholdAmount === 500, `默认审批规则读取异常：${arDefault.text}`)
assert((await smEmp1.call('GET', '/approval-rules')).status === 403, '员工不应读取审批规则配置')
assert((await admin.call('GET', '/approval-rules')).status === 403, 'admin 不应读取审批规则配置')
assert((await finance.call('PUT', '/approval-rules', { enabled: true, thresholdAmount: -1, forbidSelfApproval: false })).status === 400, '负数审批阈值未被拒绝')

const arEnable = await finance.call('PUT', '/approval-rules', { enabled: true, thresholdAmount: 500, forbidSelfApproval: false })
assert((arEnable.status === 200 || arEnable.status === 201) && arEnable.json.enabled === true && arEnable.json.thresholdAmount === 500, `开启多级审批规则失败：${arEnable.text}`)

async function makeReimbForSmoke(ownerClient, amount, title) {
  const expRes = await ownerClient.call('POST', '/expenses', { date: '2026-12-30', title: `${title}-费用`, amount, category: '差旅交通', paymentMethod: '员工垫付', vendor: '多级审批测试供应商' })
  assert(expRes.status === 201, `创建多级审批测试费用失败：${expRes.text}`)
  const rRes = await ownerClient.call('POST', '/reimbursements', { title, expenseIds: [expRes.json.id], note: '' })
  assert(rRes.status === 201, `创建多级审批报销单失败：${rRes.text}`)
  return rRes.json
}

const rLow = await makeReimbForSmoke(smEmp1, 300, `低额单级报销-${suffix}`)
const subLow = await smEmp1.call('POST', `/reimbursements/${rLow.id}/advance`)
assert(subLow.json.approvalStepsRequired === 1 && subLow.json.status === '审批中', `低于阈值应按单级审批：${subLow.text}`)
assert((await boss.call('POST', `/reimbursements/${rLow.id}/advance`)).json.status === '待打款', '低于阈值单据 BOSS 应可直接审批通过')

const rEq = await makeReimbForSmoke(smEmp1, 500, `临界金额报销-${suffix}`)
assert((await smEmp1.call('POST', `/reimbursements/${rEq.id}/advance`)).json.approvalStepsRequired === 1, '恰好等于阈值应按单级审批')

const rHigh = await makeReimbForSmoke(smEmp1, 800, `高额多级报销-${suffix}`)
const subHigh = await smEmp1.call('POST', `/reimbursements/${rHigh.id}/advance`)
assert(subHigh.json.approvalStepsRequired === 2 && subHigh.json.approvalLevel === 1, `超过阈值应进入两级审批：${subHigh.text}`)
const bossEarly = await boss.call('POST', `/reimbursements/${rHigh.id}/advance`)
assert(bossEarly.status === 403 && bossEarly.json.error?.code === 'APPROVAL_STAGE_ROLE_DENIED', `BOSS 越级直接初审应 403：${bossEarly.text}`)
assert((await boss.call('POST', `/reimbursements/${rHigh.id}/reject`, { reason: '越级驳回测试' })).status === 403, 'BOSS 不应跳过财务初审直接驳回一级单据')

const l1Approve = await finance.call('POST', `/reimbursements/${rHigh.id}/advance`)
assert(l1Approve.status === 201 || l1Approve.status === 200, `财务初审请求失败：${l1Approve.text}`)
assert(l1Approve.json.status === '审批中' && l1Approve.json.approvalLevel === 2 && l1Approve.json.level1ApproverName === '冒烟财务', `初审后应保持审批中并进入第 2 级：${l1Approve.text}`)
const finL2 = await finance.call('POST', `/reimbursements/${rHigh.id}/advance`)
assert(finL2.status === 403 && finL2.json.error?.code === 'APPROVAL_STAGE_ROLE_DENIED', `财务不应代替 BOSS 终审：${finL2.text}`)
assert((await finance.call('POST', `/reimbursements/${rHigh.id}/payment`, { paymentDate: '2026-12-30', paymentMethod: '银行转账' })).status === 409, '未完成终审前不应允许登记打款')
const l2Approve = await boss.call('POST', `/reimbursements/${rHigh.id}/advance`)
assert(l2Approve.json.status === '待打款', `BOSS 终审后应进入待打款：${l2Approve.text}`)
assert((await finance.call('POST', `/reimbursements/${rHigh.id}/payment`, { paymentDate: '2026-12-30', paymentMethod: '银行转账', transactionReference: 'ML-800-001' })).json.status === '已报销', '终审通过后财务打款登记失败')

const rRej = await makeReimbForSmoke(smEmp1, 650, `终审驳回报销-${suffix}`)
await smEmp1.call('POST', `/reimbursements/${rRej.id}/advance`)
await finance.call('POST', `/reimbursements/${rRej.id}/advance`)
const rejL2 = await boss.call('POST', `/reimbursements/${rRej.id}/reject`, { reason: '终审发现行程单缺失' })
assert(rejL2.json.status === '已驳回' && rejL2.json.approvalLevel === 1, `BOSS 在二级驳回应正常退回并释放：${rejL2.text}`)

const arSelfOn = await finance.call('PUT', '/approval-rules', { enabled: true, thresholdAmount: 500, forbidSelfApproval: true })
assert(arSelfOn.json.forbidSelfApproval === true, '保存禁止自审批规则失败')
const finSelfR = await makeReimbForSmoke(finance, 66, `财务本人报销-${suffix}`)
await finance.call('POST', `/reimbursements/${finSelfR.id}/advance`)
const finSelfApprove = await finance.call('POST', `/reimbursements/${finSelfR.id}/advance`)
assert(finSelfApprove.status === 403 && finSelfApprove.json.error?.code === 'SELF_APPROVAL_FORBIDDEN', `财务审批本人单据未被职责分离拦截：${finSelfApprove.text}`)
assert((await boss.call('POST', `/reimbursements/${finSelfR.id}/advance`)).json.status === '待打款', '开启职责分离后 BOSS 可审批财务本人单据')

const arRestore = await finance.call('PUT', '/approval-rules', { enabled: false, thresholdAmount: 500, forbidSelfApproval: false })
assert(arRestore.json.enabled === false && arRestore.json.forbidSelfApproval === false, '恢复默认审批规则失败')

// M2：年度预算、部门预算范围隔离与费用发生部门快照
const companyBudgetUpdate = await boss.call('PATCH', '/company/settings', { companyName: '明晰E2E测试有限公司', taxId: '91310115MA1K4X8W6G', monthlyBudget: 88888, annualBudget: 1200000, reminderEnabled: true })
assert(companyBudgetUpdate.status === 200 && companyBudgetUpdate.json.annualBudget === 1200000, 'BOSS 设置公司年度预算失败')
assert((await finance.call('GET', '/company/settings')).json.annualBudget === 1200000, '财务未读取到公司年度预算')
assert(!('annualBudget' in (await smEmp2.call('GET', '/company/settings')).json) && !('annualBudget' in (await admin.call('GET', '/company/settings')).json), '普通员工或 admin 获取到年度预算字段')
const adminAnnualAttempt = await admin.call('PATCH', '/company/settings', { companyName: '明晰E2E测试有限公司', taxId: '91310115MA1K4X8W6G', monthlyBudget: 1, annualBudget: 1, reminderEnabled: true })
assert(adminAnnualAttempt.status === 200 && !('annualBudget' in adminAnnualAttempt.json) && (await boss.call('GET', '/company/settings')).json.annualBudget === 1200000, 'admin 修改年度预算或读取预算成功')

const m2DeptAName = `M2研发一部-${suffix}`
const m2DeptBName = `M2研发二部-${suffix}`
const m2DeptA = await boss.call('POST', '/departments', { name: m2DeptAName })
const m2DeptB = await boss.call('POST', '/departments', { name: m2DeptBName })
const m2DeptAId = m2DeptA.json.id
const m2DeptBId = m2DeptB.json.id
assert(m2DeptA.status === 201 && m2DeptB.status === 201, 'M2 测试部门创建失败')
assert((await finance.call('PUT', `/budgets/departments/${m2DeptAId}`, { year: 2026, month: 12, budget: 1 })).status === 200, '财务配置部门预算失败')
assert((await smEmp2.call('PUT', `/budgets/departments/${m2DeptAId}`, { year: 2026, month: 12, budget: 1 })).status === 403, '普通员工可修改部门预算')
const deptABudget = await boss.call('PUT', `/budgets/departments/${m2DeptAId}`, { year: 2026, month: 12, budget: 12000 })
const deptAAnnualBudget = await boss.call('PUT', `/budgets/departments/${m2DeptAId}`, { year: 2026, month: 0, budget: 150000 })
await boss.call('PUT', `/budgets/departments/${m2DeptBId}`, { year: 2026, month: 12, budget: 20000 })
assert(deptABudget.json.budget === 12000 && deptAAnnualBudget.json.budget === 150000, '部门月度或年度预算保存值不正确')

const m2UserA = await admin.call('POST', '/accounts', { username: `m2empa${suffix}`, name: 'M2甲部门员工', role: 'employee', password })
const m2UserB = await admin.call('POST', '/accounts', { username: `m2empb${suffix}`, name: 'M2乙部门员工', role: 'employee', password })
const m2EmpA = new Client()
const m2EmpB = new Client()
for (const [client, user] of [[m2EmpA, m2UserA], [m2EmpB, m2UserB]]) {
  const login = await client.call('POST', '/auth/login', { username: user.json.username, password })
  client.csrf = login.json.csrfToken
  assert(login.status === 200 || login.status === 201, 'M2 测试员工登录失败')
}
await boss.call('PATCH', `/accounts/${m2UserA.json.membershipId}`, { departmentId: m2DeptAId, isDepartmentManager: true })
await boss.call('PATCH', `/accounts/${m2UserB.json.membershipId}`, { departmentId: m2DeptBId, isDepartmentManager: false })

const expA = await m2EmpA.call('POST', '/expenses', { date: '2026-12-05', title: `M2甲部门费用-${suffix}`, amount: 300, category: '办公用品', paymentMethod: '员工垫付' })
const expB = await finance.call('POST', '/expenses', { date: '2026-12-05', title: `M2乙部门代录费用-${suffix}`, amount: 700, category: '办公用品', paymentMethod: '公司付款', ownerUserId: m2UserB.json.userId })
assert(expA.status === 201 && expA.json.departmentId === m2DeptAId && expA.json.departmentName === m2DeptAName, '本人创建费用未写入部门快照')
assert(expB.status === 201 && expB.json.departmentId === m2DeptBId && expB.json.departmentName === m2DeptBName, '财务代录他人费用未按归属人写入部门快照')

assert((await m2EmpB.call('GET', '/budgets?year=2026&month=12')).status === 403, '非管理层普通员工可访问部门预算')
assert((await hrClient.call('GET', '/budgets?year=2026&month=12')).status === 403, '未兼任管理层的人事可访问预算')
assert((await admin.call('GET', '/budgets?year=2026&month=12')).status === 403, 'admin 可访问部门预算')
assert((await m2EmpA.call('PUT', `/budgets/departments/${m2DeptAId}`, { year: 2026, month: 12, budget: 1 })).status === 403, '部门管理层可修改部门预算')

const bossBudgetView = await boss.call('GET', '/budgets?year=2026&month=12')
assert(bossBudgetView.status === 200 && bossBudgetView.json.company.annualBudget === 1200000 && bossBudgetView.json.company.monthlyBudget === 88888, 'BOSS 预算视图缺少公司年度/月度预算')
assert(bossBudgetView.json.departments.find((d) => d.departmentId === m2DeptAId)?.spent === 300 && bossBudgetView.json.departments.find((d) => d.departmentId === m2DeptBId)?.spent === 700, '部门预算汇总费用不准确')
const managerBudgetView = await m2EmpA.call('GET', '/budgets?year=2026&month=12')
assert(managerBudgetView.status === 200 && !('company' in managerBudgetView.json) && managerBudgetView.json.departments.length === 1, '部门管理层响应泄露公司预算或其他部门')
const managerDeptView = managerBudgetView.json.departments[0]
assert(managerDeptView.departmentId === m2DeptAId && managerDeptView.budget === 12000 && managerDeptView.spent === 300, '部门管理层看到的本部门预算或费用不准确')
const managerAnnualView = await m2EmpA.call('GET', '/budgets?year=2026&month=0')
assert(managerAnnualView.json.departments[0]?.budget === 150000 && managerAnnualView.json.departments[0]?.spent === 300, '部门年度预算视图不正确')

await boss.call('PATCH', `/accounts/${m2UserA.json.membershipId}`, { departmentId: m2DeptBId, isDepartmentManager: true })
const afterTransferView = await m2EmpA.call('GET', '/budgets?year=2026&month=12')
assert(afterTransferView.json.departments.length === 1 && afterTransferView.json.departments[0].departmentId === m2DeptBId && afterTransferView.json.departments[0].spent === 700, '调岗后管理层部门范围未切换到新部门')
const editAfterTransfer = await m2EmpA.call('PATCH', `/expenses/${expA.json.id}`, { amount: 360, notes: '调岗后修改金额不改历史部门' })
assert(editAfterTransfer.status === 200 && editAfterTransfer.json.departmentId === m2DeptAId, '费用普通编辑改写了发生部门快照')
const afterEditBossView = await boss.call('GET', '/budgets?year=2026&month=12')
assert(afterEditBossView.json.departments.find((d) => d.departmentId === m2DeptAId)?.spent === 360 && afterEditBossView.json.departments.find((d) => d.departmentId === m2DeptBId)?.spent === 700, '调岗后历史部门费用被错误重算')


// M3：部门预算硬拦截、并发控制、预警通知权限复核与超预算两级审批
const m3DeptC = await boss.call('POST', '/departments', { name: `M3硬拦截部-${suffix}` })
const m3DeptCId = m3DeptC.json.id
const m3DeptCName = m3DeptC.json.name
assert(m3DeptC.status === 201 && m3DeptCId, 'M3 测试部门创建失败')

const m3U1 = await admin.call('POST', '/accounts', { username: `m3mgr1${suffix}`, name: 'M3负责人一', role: 'employee', password })
const m3U2 = await admin.call('POST', '/accounts', { username: `m3mgr2${suffix}`, name: 'M3负责人二', role: 'employee', password })
const m3UP = await admin.call('POST', '/accounts', { username: `m3plain${suffix}`, name: 'M3普通员工', role: 'employee', password })
const m3C1 = new Client()
const m3C2 = new Client()
const m3P = new Client()
for (const [client, u] of [[m3C1, m3U1], [m3C2, m3U2], [m3P, m3UP]]) {
  const login = await client.call('POST', '/auth/login', { username: u.json.username, password })
  client.csrf = login.json.csrfToken
  assert(login.status === 200 || login.status === 201, 'M3 测试账号登录失败')
}
await boss.call('PATCH', `/accounts/${m3U1.json.membershipId}`, { departmentId: m3DeptCId, isDepartmentManager: true })
await boss.call('PATCH', `/accounts/${m3U2.json.membershipId}`, { departmentId: m3DeptCId, isDepartmentManager: true })
await boss.call('PATCH', `/accounts/${m3UP.json.membershipId}`, { departmentId: m3DeptCId, isDepartmentManager: false })

// 预警通知：仅财务/BOSS/本部门管理层收到，普通员工（含录入人）、非管理层人事、admin 不收到
await finance.call('PUT', `/budgets/departments/${m3DeptCId}`, { year: 2026, month: 12, budget: 1000, warnPct: 80, hardBlock: false })
const warnExpense = await m3P.call('POST', '/expenses', { date: '2026-12-10', title: `M3预警费用-${suffix}`, amount: 820, category: '办公用品', paymentMethod: '员工垫付' })
assert(warnExpense.status === 201, '非硬拦截下达到预警比例的费用应正常保存')
const warnTitle = `部门预算预警：${m3DeptCName}（2026 年 12 月）`
const c1Notices = await m3C1.call('GET', '/notifications')
const warnNotice = c1Notices.json.items.find((n) => n.title === warnTitle)
assert(Boolean(warnNotice) && warnNotice.link === '/budgets?year=2026&month=12' && warnNotice.body.includes('820.00'), '部门管理层未收到带正确跳转链接的预算预警')
assert((await finance.call('GET', '/notifications')).json.items.some((n) => n.title === warnTitle), '财务未收到部门预算预警')
assert((await boss.call('GET', '/notifications')).json.items.some((n) => n.title === warnTitle), 'BOSS 未收到部门预算预警')
assert((await m3C2.call('GET', '/notifications')).json.items.some((n) => n.title === warnTitle), '同部门另一名管理层未收到预算预警')
assert(!(await m3P.call('GET', '/notifications')).json.items.some((n) => n.title.includes('预算')), '普通员工收到了包含预算金额的通知')
assert(!(await hrClient.call('GET', '/notifications')).json.items.some((n) => n.title === warnTitle), '未兼任管理层的人事收到了部门预算预警')
assert(!(await admin.call('GET', '/notifications')).json.items.some((n) => n.title === warnTitle), 'admin 收到了部门预算预警')

// 同一周期同一级别预警去重
const secondWarnExpense = await m3P.call('POST', '/expenses', { date: '2026-12-11', title: `M3预警追加-${suffix}`, amount: 10, category: '办公用品', paymentMethod: '员工垫付' })
assert(secondWarnExpense.status === 201, '追加费用保存失败')
assert((await m3C1.call('GET', '/notifications')).json.items.filter((n) => n.title === warnTitle).length === 1, '同一周期预警通知重复推送')

// 撤权后通知立即不可见，隐藏期间不能标记已读，恢复授权后仍未读
await boss.call('PATCH', `/accounts/${m3U1.json.membershipId}`, { isDepartmentManager: false })
const revokedNotices = await m3C1.call('GET', '/notifications')
assert(!revokedNotices.json.items.some((n) => n.id === warnNotice.id), '撤销部门管理层后仍能看到历史预算预警内容')
await m3C1.call('POST', '/notifications/read', { ids: [warnNotice.id] })
await boss.call('PATCH', `/accounts/${m3U1.json.membershipId}`, { isDepartmentManager: true })
const restoredNotices = await m3C1.call('GET', '/notifications')
assert(restoredNotices.json.items.find((n) => n.id === warnNotice.id)?.read === false, '隐藏期间越权标记已读生效或恢复后通知丢失')

// 硬拦截：409 提示不含预算与已发生金额，费用不落库
await finance.call('PUT', `/budgets/departments/${m3DeptCId}`, { year: 2026, month: 12, budget: 1000, warnPct: 80, hardBlock: true })
const blockedExpense = await m3P.call('POST', '/expenses', { date: '2026-12-12', title: `M3硬拦截单笔-${suffix}`, amount: 200, category: '办公用品', paymentMethod: '员工垫付' })
assert(blockedExpense.status === 409 && blockedExpense.json.error?.code === 'DEPARTMENT_BUDGET_EXCEEDED', '超部门预算硬拦截未返回 409')
assert(!JSON.stringify(blockedExpense.json).includes('1000') && !JSON.stringify(blockedExpense.json).includes('830'), '硬拦截错误提示泄露预算或累计金额')

// 并发超支测试：剩余额度 170，同时提交 5 笔 100 元，必须恰好 1 笔成功、4 笔 409
const m3BudgetRace = await Promise.all([1, 2, 3, 4, 5].map((i) => m3P.call('POST', '/expenses', { date: '2026-12-13', title: `M3并发费用${i}-${suffix}`, amount: 100, category: '办公用品', paymentMethod: '员工垫付' })))
assert(m3BudgetRace.filter((r) => r.status === 201).length === 1 && m3BudgetRace.filter((r) => r.status === 409).length === 4, `并发超支结果不正确：${m3BudgetRace.map((r) => r.status).join(',')}`)
const afterRaceOverview = await boss.call('GET', '/budgets?year=2026&month=12')
const deptCRaceRow = afterRaceOverview.json.departments.find((d) => d.departmentId === m3DeptCId)
assert(deptCRaceRow.spent === 930 && deptCRaceRow.hardBlock === true && deptCRaceRow.warnPct === 80, '并发拦截后部门累计费用突破硬拦截或配置未生效')

// 修改费用金额同样受硬拦截约束，失败回滚保持原金额
const updateBlocked = await m3P.call('PATCH', `/expenses/${warnExpense.json.id}`, { amount: 1000 })
assert(updateBlocked.status === 409 && updateBlocked.json.error?.code === 'DEPARTMENT_BUDGET_EXCEEDED', '修改费用突破硬拦截未被拦截')
const afterUpdateBlocked = await boss.call('GET', '/budgets?year=2026&month=12')
assert(afterUpdateBlocked.json.departments.find((d) => d.departmentId === m3DeptCId).spent === 930, '被拦截的修改未回滚')

// 超预算申请权限矩阵
assert((await m3P.call('GET', '/budgets/overruns')).status === 403, '普通员工可查看超预算申请列表')
assert((await m3P.call('POST', '/budgets/overruns', { departmentId: m3DeptCId, year: 2026, month: 12, proposedBudget: 3000, reason: '越权测试' })).status === 403, '普通员工可发起超预算申请')
assert((await admin.call('GET', '/budgets/overruns')).status === 403, 'admin 可查看超预算申请')
assert((await hrClient.call('POST', '/budgets/overruns', { departmentId: m3DeptCId, year: 2026, month: 12, proposedBudget: 3000, reason: '越权测试' })).status === 403, '非管理层人事可发起超预算申请')

// 完整流程：部门管理层申请 -> 本人不可自审 -> 另一管理层确认 -> 财务复核 -> 预算生效
const ov1 = await m3C1.call('POST', '/budgets/overruns', { departmentId: m3DeptCId, year: 2026, month: 12, proposedBudget: 3000, reason: '12月集中采购设备超出原预算' })
assert(ov1.status === 201 && ov1.json.status === 'PENDING_MANAGER' && ov1.json.currentBudget === 1000 && ov1.json.proposedBudget === 3000, '部门管理层提交超预算申请失败')
const ov1Id = ov1.json.id
assert((await m3C2.call('POST', '/budgets/overruns', { departmentId: m3DeptCId, year: 2026, month: 12, proposedBudget: 4000, reason: '重复周期申请' })).status === 409, '同周期重复待审超预算申请未被拦截')
assert((await m3C1.call('POST', '/budgets/overruns', { departmentId: m3DeptCId, year: 2026, month: 12, proposedBudget: 500, reason: '非调增申请' })).status === 400, '申请下调预算未被拦截')
assert((await m3C1.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'manager', approved: true })).status === 403, '申请人自审超预算申请未被拒绝')
assert((await m2EmpA.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'manager', approved: true })).status === 403, '其他部门管理层跨部门确认申请未被拒绝')
assert((await m3C2.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'manager', approved: false, note: '' })).status === 400, '空意见驳回申请未被拒绝')
assert((await finance.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'finance', approved: true })).status === 409, '财务跳过管理层确认直接复核未被拒绝')
assert(!(await m2EmpA.call('GET', '/budgets/overruns')).json.some((r) => r.id === ov1Id), '跨部门管理层在列表中看到其他部门超预算申请')

const mgrPass = await m3C2.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'manager', approved: true, note: '同意追加采购预算' })
assert(mgrPass.status === 200 && mgrPass.json.status === 'PENDING_FINANCE' && mgrPass.json.canFinanceReview === false, '管理层确认后状态未进入待财务复核')
assert((await m3C2.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'finance', approved: true })).status === 403, '部门管理层可越权执行财务复核')
assert((await boss.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'finance', approved: true })).status === 403, 'BOSS 代执行财务复核未被拒绝')
assert((await admin.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'finance', approved: true })).status === 403, 'admin 代执行财务复核未被拒绝')

const finPass = await finance.call('POST', `/budgets/overruns/${ov1Id}/review`, { stage: 'finance', approved: true, note: '复核通过' })
assert(finPass.status === 200 && finPass.json.status === 'APPROVED' && finPass.json.appliedPreviousBudget === 1000 && finPass.json.appliedBudget === 3000 && Boolean(finPass.json.appliedAt), '财务复核生效返回数据不正确')
const budgetAfterApprove = await boss.call('GET', '/budgets?year=2026&month=12')
assert(budgetAfterApprove.json.departments.find((d) => d.departmentId === m3DeptCId).budget === 3000, '财务复核通过后部门预算未真正写入')
assert((await m3C1.call('GET', '/notifications')).json.items.some((n) => n.title.includes('超预算申请已通过并生效') && n.body.includes('3000.00')), '申请人未收到超预算生效通知')
const afterIncrease = await m3P.call('POST', '/expenses', { date: '2026-12-15', title: `M3调增后放行-${suffix}`, amount: 200, category: '办公用品', paymentMethod: '员工垫付' })
assert(afterIncrease.status === 201, '预算调增生效后原被拦截额度的费用仍无法录入')

// 驳回与撤回分支（财务可发起，管理层确认后财务驳回；申请人撤回）
const ovReject = await finance.call('POST', '/budgets/overruns', { departmentId: m3DeptCId, year: 2026, month: 0, proposedBudget: 200000, reason: '年度业务扩张调整' })
assert(ovReject.status === 201 && ovReject.json.canManagerReview === false, '财务发起年度超预算申请失败')
const ovRejectMgr = await m3C1.call('POST', `/budgets/overruns/${ovReject.json.id}/review`, { stage: 'manager', approved: true })
assert(ovRejectMgr.status === 200 && ovRejectMgr.json.status === 'PENDING_FINANCE', '管理层确认财务发起的申请失败')
const ovRejected = await finance.call('POST', `/budgets/overruns/${ovReject.json.id}/review`, { stage: 'finance', approved: false, note: '年度额度暂不调整' })
assert(ovRejected.status === 200 && ovRejected.json.status === 'REJECTED', '财务驳回超预算申请失败')
assert((await boss.call('GET', '/budgets?year=2026&month=0')).json.departments.find((d) => d.departmentId === m3DeptCId).budget === 0, '驳回后年度预算被错误修改')

const ovCancel = await m3C1.call('POST', '/budgets/overruns', { departmentId: m3DeptCId, year: 2026, month: 11, proposedBudget: 50000, reason: '11月临时预算申请后撤回' })
assert(ovCancel.status === 201, '撤回分支创建申请失败')
assert((await m3C2.call('POST', `/budgets/overruns/${ovCancel.json.id}/cancel`, {})).status === 403, '他人撤回非本人申请未被拒绝')
const cancelled = await m3C1.call('POST', `/budgets/overruns/${ovCancel.json.id}/cancel`, {})
assert(cancelled.status === 200 && cancelled.json.status === 'CANCELLED', '申请人撤回待审申请失败')


// M3 收尾：部门预算趋势、同比环比与按权限过滤导出
const trendDept = await boss.call('POST', '/departments', { name: `M3趋势部-${suffix}` })
const trendDeptId = trendDept.json.id
const trendDeptName = trendDept.json.name
assert(trendDept.status === 201 && Boolean(trendDeptId), '趋势测试部门创建失败')
const trendStaffUser = await admin.call('POST', '/accounts', { username: `m3dstaff${suffix}`, name: '趋势部普通员工', role: 'employee', password })
const trendMgrUser = await admin.call('POST', '/accounts', { username: `m3dmgr${suffix}`, name: '趋势部负责人', role: 'employee', password })
await boss.call('PATCH', `/accounts/${trendStaffUser.json.membershipId}`, { departmentId: trendDeptId, isDepartmentManager: false })
await boss.call('PATCH', `/accounts/${trendMgrUser.json.membershipId}`, { departmentId: trendDeptId, isDepartmentManager: true })
const trendStaffClient = new Client()
const trendMgrClient = new Client()
for (const [client, u] of [[trendStaffClient, trendStaffUser], [trendMgrClient, trendMgrUser]]) {
  const l = await client.call('POST', '/auth/login', { username: u.json.username, password })
  client.csrf = l.json.csrfToken
  assert(l.status === 200 || l.status === 201, '趋势测试账号登录失败')
}
await finance.call('PUT', `/budgets/departments/${trendDeptId}`, { year: 2026, month: 12, budget: 600, warnPct: 80, hardBlock: false })
await finance.call('PUT', `/budgets/departments/${trendDeptId}`, { year: 2026, month: 0, budget: 5000, warnPct: 80, hardBlock: false })
for (const [date, amount, label] of [['2026-11-10', 200, '十一月基础'], ['2026-12-05', 300, '十二月当月'], ['2025-12-05', 120, '去年十二月']]) {
  const e = await finance.call('POST', '/expenses', { date, title: `趋势测试${label}-${suffix}`, amount, category: '办公用品', paymentMethod: '公司付款', ownerUserId: trendStaffUser.json.userId })
  assert(e.status === 201 && e.json.departmentId === trendDeptId, `趋势测试费用创建失败：${label}`)
}
const mgrTrend = await trendMgrClient.call('GET', '/budgets/trend?year=2026&month=12')
assert(mgrTrend.status === 200 && mgrTrend.json.scope === 'department' && !('company' in mgrTrend.json) && mgrTrend.json.departments.length === 1, '趋势接口向部门管理层泄露公司或其他部门数据')
const dTrend = mgrTrend.json.departments[0]
assert(dTrend.departmentId === trendDeptId && dTrend.focus.spent === 300 && dTrend.focus.prevMonthSpent === 200 && dTrend.focus.momPct === 50 && dTrend.focus.prevYearMonthSpent === 120 && dTrend.focus.yoyPct === 150, '部门 12 月趋势或环比同比数值不正确：' + JSON.stringify(dTrend.focus))
assert(dTrend.annual.budget === 5000 && dTrend.annual.spent === 500 && dTrend.monthly.length === 12 && dTrend.monthly[10].budget === 0 && dTrend.monthly[10].spent === 200, '部门年度或 12 个月预算序列不正确')
const janTrend = await trendMgrClient.call('GET', '/budgets/trend?year=2026&month=1')
assert(janTrend.json.departments[0].focus.prevMonthSpent === 120 && janTrend.json.departments[0].focus.momPct === -100 && janTrend.json.departments[0].focus.yoyPct === null, '一月环比跨年取上年 12 月或零基期同比为 null 规则失败')
assert((await trendStaffClient.call('GET', '/budgets/trend?year=2026&month=12')).status === 403, '非管理层普通员工可读取预算趋势')
assert((await hrClient.call('GET', '/budgets/trend?year=2026&month=12')).status === 403, '非管理层人事可读取预算趋势')
assert((await admin.call('GET', '/budgets/trend?year=2026&month=12')).status === 403, 'admin 可读取预算趋势')
const finTrend = await finance.call('GET', '/budgets/trend?year=2026&month=12')
assert(finTrend.status === 200 && finTrend.json.scope === 'company' && finTrend.json.company && finTrend.json.company.monthly.length === 12 && finTrend.json.company.annual.budget === 1200000, '财务公司趋势视图数据不正确')
assert((await trendMgrClient.call('GET', '/projects')).status === 403 && (await trendMgrClient.call('GET', '/vouchers/export?month=2026-12')).status === 403, '部门管理层仍可越权访问项目预算或凭证导出')

const dlUrl = `${baseURL}/api/v1/budgets/export?year=2026&month=12`
const mgrExpRes = await fetch(dlUrl, { headers: { cookie: trendMgrClient.cookie } })
assert(mgrExpRes.status === 200 && (mgrExpRes.headers.get('content-type') || '').includes('spreadsheetml'), '部门管理层导出预算 Excel 失败：HTTP ' + mgrExpRes.status)
const mgrWb = new ExcelJS.Workbook()
await mgrWb.xlsx.load(Buffer.from(await mgrExpRes.arrayBuffer()))
assert(mgrWb.worksheets.map((ws) => ws.name).join(',') === '预算执行汇总,月度趋势明细', '预算导出工作表名称不正确')
assert(mgrWb.getWorksheet('预算执行汇总').rowCount === 2 && mgrWb.getWorksheet('月度趋势明细').rowCount === 13, '部门管理层导出行数不是仅本部门范围')
let mgrAllText = ''
for (const ws of mgrWb.worksheets) ws.eachRow((row) => row.eachCell((cell) => { mgrAllText += String(cell.value ?? '') + ' ' }))
assert(mgrAllText.includes(trendDeptName) && !mgrAllText.includes(m3DeptCName) && !mgrAllText.includes('公司整体汇总') && !mgrAllText.includes('M2研发一部'), '部门管理层导出文件包含公司汇总或其他部门信息')
const mgrSummarySheet = mgrWb.getWorksheet('预算执行汇总')
assert(Number(mgrSummarySheet.getRow(2).getCell(8).value) === 300, '导出 Excel 中 12 月费用金额不等于 300')
const finExpRes = await fetch(dlUrl, { headers: { cookie: finance.cookie } })
assert(finExpRes.status === 200, '财务导出公司预算报表失败')
const finWb = new ExcelJS.Workbook()
await finWb.xlsx.load(Buffer.from(await finExpRes.arrayBuffer()))
let finAllText = ''
for (const ws of finWb.worksheets) ws.eachRow((row) => row.eachCell((cell) => { finAllText += String(cell.value ?? '') + ' ' }))
assert(finWb.getWorksheet('预算执行汇总').rowCount > 3 && finAllText.includes('公司整体汇总') && finAllText.includes(trendDeptName), '财务导出未包含公司汇总与各部门')
assert((await fetch(dlUrl, { headers: { cookie: trendStaffClient.cookie } })).status === 403, '普通员工可下载预算执行 Excel')
assert((await fetch(dlUrl, { headers: { cookie: admin.cookie } })).status === 403, 'admin 可下载预算执行 Excel')


console.log(`API_LEDGER_SMOKE_PASS checks=${checks} company=${boot.json.company.name} invoice=${invoiceId} paidReimbursement=${rid}`)
