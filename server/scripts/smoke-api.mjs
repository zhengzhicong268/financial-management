/**
 * Real HTTP smoke test. Run ONLY against a disposable local PostgreSQL database.
 * Usage: BOOTSTRAP_TOKEN=... BASE_URL=http://127.0.0.1:3000 npm run smoke:api
 */
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3000'
const bootstrapToken = process.env.BOOTSTRAP_TOKEN || ''
const suffix = Math.random().toString(36).slice(2, 8)
let checks = 0

function assert(condition, message) {
  checks += 1
  if (!condition) throw new Error(message)
}

class Client {
  constructor() { this.cookie = ''; this.csrf = '' }
  async call(method, path, body, extraHeaders = {}) {
    const headers = { ...extraHeaders }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (this.cookie) headers.cookie = this.cookie
    if (this.csrf && !['GET', 'HEAD'].includes(method)) headers['x-csrf-token'] = this.csrf
    const response = await fetch(`${baseURL}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await response.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
    const setCookie = response.headers.getSetCookie?.() || []
    if (setCookie.length) this.cookie = setCookie.map((item) => item.split(';')[0]).join('; ')
    return { status: response.status, json, text }
  }
}

const anon = new Client()
const admin = new Client()
const hr = new Client()
const finance = new Client()

const live = await anon.call('GET', '/health/live')
assert(live.status === 200, '健康检查失败')

const bootstrapBody = { companyName: `API冒烟测试公司-${suffix}`, username: `smoke-admin-${suffix}`, name: '冒烟管理员', password: 'AdminPass123!45' }
const boot = await admin.call('POST', '/auth/bootstrap', bootstrapBody, { 'x-bootstrap-token': bootstrapToken })
assert(boot.status === 200 || boot.status === 201, `初始化失败：${boot.text}`)
const bootAgain = await anon.call('POST', '/auth/bootstrap', { ...bootstrapBody, username: `other-${suffix}` }, { 'x-bootstrap-token': bootstrapToken })
assert(bootAgain.status === 409, '空库初始化完成后仍可重复 bootstrap')

const wrongLogin = await anon.call('POST', '/auth/login', { username: bootstrapBody.username, password: 'wrong-password-123' })
assert(wrongLogin.status === 401, '错误密码未拒绝')

const login = await admin.call('POST', '/auth/login', { username: bootstrapBody.username, password: bootstrapBody.password })
assert(login.status === 200 || login.status === 201, `admin 登录失败：${login.text}`)
admin.csrf = login.json.csrfToken

const noCsrf = await fetch(`${baseURL}/api/v1/accounts`, { method: 'POST', headers: { cookie: admin.cookie, 'content-type': 'application/json' }, body: JSON.stringify({}) })
assert(noCsrf.status === 403, '缺少 CSRF Token 的修改请求未被拒绝')

const createAccount = (client, username, name, role, password = 'EmployeePass123!') => client.call('POST', '/accounts', { username, name, role, password })
const password = 'EmployeePass123!'
const employee = await createAccount(admin, `emp-${suffix}`, '员工甲', 'employee', password)
const financeCreated = await createAccount(admin, `fin-${suffix}`, '财务甲', 'finance', password)
const bossCreated = await createAccount(admin, `boss-${suffix}`, 'BOSS甲', 'boss', password)
const hrCreated = await createAccount(admin, `hr-${suffix}`, '人事甲', 'hr', password)
assert(employee.status === 201 && financeCreated.status === 201 && bossCreated.status === 201 && hrCreated.status === 201, 'admin 创建基础角色账号失败')

const hrLogin = await hr.call('POST', '/auth/login', { username: `hr-${suffix}`, password })
hr.csrf = hrLogin.json.csrfToken
const hrList = await hr.call('GET', '/accounts')
assert(hrList.status === 200 && hrList.json.every((item) => item.role === 'employee' || item.username === `hr-${suffix}`), '人事看到了非员工账号范围')
assert((await createAccount(hr, `hr-boss-${suffix}`, '越权', 'boss', password)).status === 403, '人事可创建 BOSS')

const financeLogin = await finance.call('POST', '/auth/login', { username: `fin-${suffix}`, password })
finance.csrf = financeLogin.json.csrfToken
assert((await finance.call('GET', '/accounts')).status === 403, '财务不应访问账号管理接口')

const boss = new Client()
const bossLogin = await boss.call('POST', '/auth/login', { username: `boss-${suffix}`, password })
boss.csrf = bossLogin.json.csrfToken
const bossList = await boss.call('GET', '/accounts')
assert(bossList.status === 200 && bossList.json.every((item) => item.role !== 'admin'), 'BOSS 账号列表泄露 admin 行')
assert((await createAccount(boss, `boss-adm-${suffix}`, '越权', 'admin', password)).status === 403, 'BOSS 可创建 admin')

const repair = await admin.call('POST', '/data-repairs', { type: 'DUPLICATE_INVOICE', targetEntityId: 'test-invoice-id', reason: '测试重复发票需要受控处理', proposedChanges: { action: 'mark_duplicate_for_review' } })
assert(repair.status === 201, `admin 创建修正工单失败：${repair.text}`)
assert((await admin.call('POST', `/data-repairs/${repair.json.id}/review`, { approved: true })).status === 403, 'admin 可自己复核通过修正工单')
const reviewed = await finance.call('POST', `/data-repairs/${repair.json.id}/review`, { approved: true, note: '财务确认仅为测试复核' })
assert((reviewed.status === 200 || reviewed.status === 201) && reviewed.json.status === 'APPROVED', '财务复核工单失败')

console.log(`API_SMOKE_PASS checks=${checks} company=${bootstrapBody.companyName}`)
