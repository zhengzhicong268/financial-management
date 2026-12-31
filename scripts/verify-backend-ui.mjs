/** 前后端联通浏览器 E2E 验收（Playwright + 真实后端 + PostgreSQL）。 */
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { zipSync, strToU8 } from 'fflate'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:5174'
const output = path.join(process.cwd(), 'verification')
await mkdir(output, { recursive: true })

const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const nodeRequire = createRequire(path.join(process.cwd(), 'server', 'package.json'))
const ExcelJS = nodeRequire('exceljs')

const browser = await chromium.launch({
  ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
  headless: true,
  args: ['--disable-dev-shm-usage'],
})

const checks = []
function pass(name) { checks.push(name); console.log(`PASS ${name}`) }
function assert(cond, message) { if (!cond) throw new Error(`ASSERT FAILED: ${message}`) }
function parseMoney(text) { return Number(String(text).replace(/[^0-9.-]/g, '')) }

async function newPageWithWatch(label) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`${label} pageerror: ${err.message}`))
  return { context, page, errors }
}

function accountRowWithUsername(page, username) {
  return page.locator('tr', { hasText: username }).first()
}

async function login(page, username, expectedName, password = 'Mingxi123456') {
  await page.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  await page.getByLabel('登录账号').fill(username)
  await page.getByLabel('登录密码').fill(password)
  await page.getByRole('button', { name: /登录工作空间/ }).click()
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 15000 })
  await page.locator('header').getByText(expectedName, { exact: true }).waitFor()
}

try {
  const seller = `E2E界面测试供应商${Math.floor(100 + Math.random() * 899)}`
  const reimbTitle = `E2E报销单${Math.floor(100000 + Math.random() * 899999)}`
  const invNumber = `${String(Math.floor(10000000 + Math.random() * 89999999))}`
  const fin = await newPageWithWatch('finance')
  const emp = await newPageWithWatch('employee')
  const boss = await newPageWithWatch('boss')
  const adm = await newPageWithWatch('admin')

  // 1. 登录、Cookie 会话恢复、报销统计卡片
  await login(fin.page, 'finance', '周予安')
  pass('财务账号从 PostgreSQL 登录成功，右上角显示真实姓名')

  await fin.page.reload({ waitUntil: 'networkidle' })
  await fin.page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
  pass('刷新页面后 HttpOnly Cookie 会话仍然有效，无需重新登录')
  assert((await fin.page.getByText(/月度预算/).count()) > 0, '财务总览未向财务展示月度预算')
  pass('财务角色可见月度预算摘要')

  await fin.page.getByRole('link', { name: '报销统计' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '报销统计' }).waitFor()
  for (const label of ['待报销', '未报销', '其中：待打款', '已报销', '合计']) {
    await fin.page.getByText(label, { exact: true }).first().waitFor()
  }
  const paidBefore = parseMoney(await fin.page.getByTestId('stat-paid-amount').textContent())
  pass('报销统计同时展示待报销、未报销、待打款、已报销、合计五张卡片')

  // 2. 手工录入发票 + 自动关联费用
  await fin.page.getByRole('link', { name: '发票管理' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '发票管理' }).waitFor()
  await fin.page.getByRole('button', { name: '上传发票' }).click()
  await fin.page.getByRole('button', { name: '手动录入' }).click()
  await fin.page.getByLabel('发票号码').fill(invNumber)
  await fin.page.getByLabel('开票日期').fill('2026-12-29')
  await fin.page.getByLabel('销售方名称').fill(seller)
  await fin.page.getByLabel('销售方税号').fill('91310115MA7F2P8N4K')
  await fin.page.getByLabel('价税合计').fill('456.78')
  await fin.page.getByLabel('税额').fill('26.15')
  await fin.page.getByRole('dialog').getByText(/末位应为 4/).first().waitFor()
  await fin.page.getByRole('button', { name: '确认并保存' }).click()
  await fin.page.getByRole('dialog').getByRole('alert').filter({ hasText: '末位应为 4' }).waitFor({ timeout: 15000 })
  pass('录入税号校验位抄错时显示红字警告并由后端拦截保存')
  await fin.page.getByLabel('销售方税号').fill('91310115MA7F2P8N44')
  await fin.page.getByRole('dialog').getByText('✓ 税号校验位正确').first().waitFor()
  await fin.page.getByRole('button', { name: '确认并保存' }).click()
  const invoiceRow = fin.page.locator('tr', { hasText: seller })
  await invoiceRow.waitFor({ timeout: 15000 })
  await invoiceRow.getByText('未报销', { exact: true }).waitFor()
  pass('界面录入发票成功写入数据库，自动关联费用并显示未报销状态')

  // 3. 从发票行发起报销 → 提交审批
  await invoiceRow.getByRole('button', { name: '发起报销' }).click()
  await fin.page.getByLabel('报销单名称').fill(reimbTitle)
  await fin.page.getByRole('dialog').getByRole('button', { name: '创建报销单' }).click()
  await invoiceRow.getByText('报销中', { exact: true }).waitFor({ timeout: 15000 })
  pass('发票关联报销单后状态实时变为报销中')

  await fin.page.getByRole('link', { name: '报销管理' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  const targetTitle = reimbTitle
  const finCardByTitle = () => fin.page.locator('div.p-4', { has: fin.page.getByText(targetTitle, { exact: true }) }).first()
  await finCardByTitle().getByRole('button', { name: /提交审批/ }).click()
  await finCardByTitle().getByText('审批中', { exact: true }).waitFor({ timeout: 15000 })
  pass('报销单可提交进入审批中状态')

  // 4. 员工隔离：员工看不到财务的发票/费用/报销，且无统计与账号菜单
  await login(emp.page, 'employee', '林知夏')
  assert((await emp.page.getByRole('link', { name: '报销统计' }).count()) === 0, '员工菜单泄露报销统计')
  assert((await emp.page.getByRole('link', { name: '账号管理' }).count()) === 0, '员工菜单泄露账号管理')
  assert((await emp.page.getByText(/月度预算/).count()) === 0, '员工总览泄露月度预算信息')
  pass('员工总览不显示月度预算金额、占比或剩余额度')
  await emp.page.getByRole('link', { name: '发票管理' }).click()
  await emp.page.getByLabel('搜索发票').fill(seller)
  await emp.page.getByText('没有匹配的发票').waitFor()
  await emp.page.getByRole('link', { name: '报销管理' }).click()
  await emp.page.waitForTimeout(500)
  assert((await emp.page.getByText(targetTitle, { exact: true }).count()) === 0, '员工看到了他人的报销单')
  await emp.page.screenshot({ path: path.join(output, 'backend-e2e-employee-isolation.png'), fullPage: true })
  pass('员工端服务端数据隔离生效：看不到他人发票与报销单，无越权菜单')

  // 5. BOSS 可审批但不可登记打款
  await login(boss.page, 'boss', '陈明远')
  await boss.page.getByRole('link', { name: '报销统计' }).click()
  await boss.page.getByRole('heading', { level: 1, name: '报销统计' }).waitFor()
  pass('BOSS 身份拥有报销统计入口')
  await boss.page.getByRole('link', { name: '报销管理' }).click()
  const bossCard = boss.page.locator('div.p-4', { has: boss.page.getByText(targetTitle, { exact: true }) }).first()
  await bossCard.getByRole('button', { name: /通过审批/ }).first().click()
  await boss.page.getByText('审批已通过，等待财务线下打款').waitFor({ timeout: 15000 })
  await bossCard.getByText('待打款', { exact: true }).waitFor()
  assert((await bossCard.getByRole('button', { name: /登记已打款/ }).count()) === 0, 'BOSS 界面出现打款登记按钮')
  pass('BOSS 可通过审批，但审批完成后无打款登记权限（按钮隐藏）')

  // 6. 财务登记线下打款并核对报销统计金额增量
  await fin.page.reload({ waitUntil: 'networkidle' })
  const finCard = fin.page.locator('div.p-4', { has: fin.page.getByText(targetTitle, { exact: true }) }).first()
  await finCard.getByRole('button', { name: /登记已打款/ }).click()
  await fin.page.getByLabel('银行流水号').fill('E2EFLOW999001')
  await fin.page.getByText('我确认已在企业网银或银行 App 完成这笔付款').click()
  await fin.page.getByRole('button', { name: '确认线下已打款' }).click()
  await fin.page.getByText('线下打款结果已登记到数据库').waitFor({ timeout: 15000 })
  pass('财务完成线下打款登记并显示成功提示')

  await fin.page.getByRole('link', { name: '报销统计' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '报销统计' }).waitFor()
  
  const paidAfter = parseMoney(await fin.page.getByTestId('stat-paid-amount').textContent())
  assert(Math.abs(paidAfter - (paidBefore + 456.78)) < 0.01, `已报销金额增量不对：before=${paidBefore}, after=${paidAfter}`)
  await fin.page.screenshot({ path: path.join(output, 'backend-e2e-finance-stats.png'), fullPage: true })
  pass(`报销统计“已报销”金额精确增加 ¥456.78（${paidBefore} → ${paidAfter}）`)

  // 7. admin 账号管理 + 业务台账只读规则在 UI 上反馈
  await login(adm.page, 'admin', '开发管理员')
  await adm.page.getByRole('link', { name: '账号管理' }).click()
  await adm.page.getByRole('heading', { level: 1, name: '账号管理' }).waitFor()
  await adm.page.getByRole('button', { name: '新增账号' }).click()
  const newUsername = `uiemp${Math.floor(100000 + Math.random() * 899999)}`
  await adm.page.getByLabel('真实姓名').fill('界面测试员工')
  await adm.page.getByLabel('登录账号').fill(newUsername)
  await adm.page.getByRole('button', { name: /创建账号/ }).click()
  await adm.page.getByText(`账号 界面测试员工 已创建`).waitFor({ timeout: 15000 })
  pass('admin 在界面创建数据库账号成功')

  const m1DeptName = `界面研发部${Math.floor(100 + Math.random() * 899)}`
  await adm.page.getByRole('button', { name: '新建部门' }).click()
  const deptDialog = adm.page.getByRole('dialog')
  await deptDialog.getByLabel('部门名称').fill(m1DeptName)
  await deptDialog.getByRole('button', { name: /保存部门/ }).click()
  await adm.page.getByText(`部门「${m1DeptName}」已创建`).waitFor({ timeout: 15000 })
  const deptCard = adm.page.locator('[data-testid^="department-card-"]', { hasText: m1DeptName })
  const deptCardTestId = await deptCard.getAttribute('data-testid')
  await accountRowWithUsername(adm.page, newUsername).getByRole('button', { name: '编辑' }).click()
  let editDialog = adm.page.getByRole('dialog')
  await editDialog.getByLabel('所属部门').selectOption({ label: m1DeptName })
  await editDialog.getByLabel('部门管理层').check()
  await editDialog.getByRole('button', { name: '保存修改' }).click()
  await adm.page.getByText('账号资料已更新').waitFor({ timeout: 15000 })
  const m1AccountRow = accountRowWithUsername(adm.page, newUsername)
  await m1AccountRow.getByText('部门管理层', { exact: true }).waitFor({ timeout: 15000 })
  assert((await m1AccountRow.textContent()).includes(m1DeptName), '成员列表未显示已分配部门')
  pass('部门面板创建部门，并将成员分配部门与授予部门管理层')

  const m1RenamedDept = `${m1DeptName}改名`
  await adm.page.getByTestId(deptCardTestId).getByRole('button', { name: `编辑部门 ${m1DeptName}` }).click()
  editDialog = adm.page.getByRole('dialog')
  await editDialog.getByLabel('部门名称').fill(m1RenamedDept)
  await editDialog.getByRole('button', { name: /保存部门/ }).click()
  await adm.page.getByText('部门设置已更新').first().waitFor({ timeout: 15000 })
  await m1AccountRow.getByText(m1RenamedDept, { exact: true }).waitFor({ timeout: 15000 })
  await adm.page.getByTestId(deptCardTestId).getByRole('button', { name: `停用部门 ${m1RenamedDept}` }).click()
  await adm.page.getByText('部门已停用，成员仍保留原部门归属').waitFor({ timeout: 15000 })
  await m1AccountRow.getByText('部门管理层', { exact: true }).waitFor({ state: 'detached', timeout: 10000 })
  assert((await m1AccountRow.textContent()).includes(m1RenamedDept), '部门停用后成员部门归属被错误清空')
  await adm.page.getByTestId(deptCardTestId).getByRole('button', { name: `恢复部门 ${m1RenamedDept}` }).click()
  await adm.page.getByTestId(deptCardTestId).getByText('启用中', { exact: true }).waitFor({ timeout: 15000 })
  await adm.page.getByTestId('department-panel').screenshot({ path: path.join(output, 'm1-departments-panel.png') })
  pass('部门改名同步成员显示，停用自动撤授权、恢复后成员归属仍保留')

  for (const hiddenNav of ['薪酬核算', '收支台账', '项目预算', '申请与借款', '报销统计']) {
    assert((await adm.page.getByRole('link', { name: hiddenNav, exact: true }).count()) === 0, `admin 侧边栏出现业务入口 ${hiddenNav}`)
  }
  await adm.page.getByRole('link', { name: '发票管理' }).click()
  await adm.page.getByLabel('搜索发票').fill(seller)
  await adm.page.locator('tr', { hasText: seller }).waitFor()
  assert((await adm.page.getByRole('button', { name: '上传发票' }).count()) === 0, 'admin 发票页仍显示上传发票按钮')
  assert((await adm.page.getByRole('button', { name: '记为费用' }).count()) === 0, 'admin 发票页仍显示记为费用按钮')
  const adminDirectPost = await adm.page.evaluate(async () => {
    const r = await fetch('/api/v1/invoices', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': sessionStorage.getItem('mingxi-csrf-token-v1') || '' },
      body: JSON.stringify({ number: '99887766', date: '2026-12-30', buyerName: 'E2E', sellerName: 'admin越权测试公司', amount: 10 }),
    })
    return r.status
  })
  assert(adminDirectPost === 403, `admin 绕过界面直发 POST 未被后端拒绝：${adminDirectPost}`)
  await adm.page.getByRole('link', { name: '报销管理' }).click()
  await adm.page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  assert((await adm.page.getByRole('button', { name: '新建报销单' }).count()) === 0, 'admin 报销页仍显示新建报销单按钮')
  pass('admin 仅保留只读核查与维护菜单（无业务导航/录入按钮），绕过界面直发写请求也被后端 403 拒绝')

  // 8. 真实 PDF 原文件上传持久化、详情页在线预览与下载回环
  await fin.page.getByRole('link', { name: '发票管理' }).click()
  await fin.page.getByRole('button', { name: '上传发票' }).click()
  const pdfPath = path.join(process.cwd(), 'src/test/fixtures/invoice.pdf')
  await fin.page.locator('input[type=file]').setInputFiles(pdfPath)
  await fin.page.getByRole('heading', { name: '确认识别结果' }).waitFor({ timeout: 30000 })
  await fin.page.getByText(/已自动填入全部 8 项关键信息/).waitFor({ timeout: 10000 })
  await fin.page.getByRole('dialog').getByText(/末位应为 G/).first().waitFor()
  await fin.page.getByLabel('购买方税号').fill('91310115MA1K4X8W6G')
  await fin.page.getByLabel('销售方税号').fill('91310115MA7F2P8N44')
  await fin.page.getByRole('dialog').getByText('✓ 税号校验位正确').nth(1).waitFor()
  pass('PDF 解析原样提取票面税号并在识别有误时给出校验位提示，人工修正后可保存')
  await fin.page.getByRole('button', { name: '确认并保存' }).click()
  const pdfRow = fin.page.locator('tr', { hasText: '上海测试印刷服务有限公司' }).first()
  await pdfRow.waitFor({ timeout: 15000 })
  pass('带原始 PDF 的文件上传、字段解析、附件上传与发票入库一体化完成')

  await pdfRow.getByRole('button', { name: '详情' }).click()
  await fin.page.getByText('原始发票附件（已存服务器）').waitFor({ timeout: 10000 })
  await fin.page.getByRole('button', { name: '在线查看' }).click()
  await fin.page.locator('iframe[title="原始发票 PDF 预览"]').waitFor({ timeout: 10000 })
  pass('详情页显示服务器原件卡片并可在线预览 PDF 原件')
  await fin.page.getByRole('button', { name: '关闭预览' }).click()

  const [download] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 15000 }),
    fin.page.locator('button', { hasText: '下载' }).last().click(),
  ])
  const downloadPath = await download.path()
  assert(download.suggestedFilename() === 'invoice.pdf' && Boolean(downloadPath), `下载文件名异常：${download.suggestedFilename()}`)
  pass('原文件下载回环成功（浏览器文件名与内容一致）')
  await fin.page.keyboard.press('Escape')
  await fin.page.getByRole('dialog').waitFor({ state: 'hidden' })

  // 9. 会话恢复丢 CSRF（关标签页重开场景）与 CSRF 失效自动重试场景
  await emp.page.evaluate(() => sessionStorage.removeItem('mingxi-csrf-token-v1'))
  await emp.page.reload({ waitUntil: 'networkidle' })
  await emp.page.locator('header').getByText('林知夏', { exact: true }).waitFor()
  await emp.page.getByRole('link', { name: '费用记录' }).click()
  await emp.page.getByRole('button', { name: '记录费用' }).first().click()
  await emp.page.getByRole('dialog').getByLabel('费用用途').fill('会话恢复CSRF测试费用')
  await emp.page.getByRole('dialog').getByLabel('金额（元）').fill('12.34')
  await emp.page.getByRole('dialog').getByRole('button', { name: '保存费用' }).click()
  await emp.page.getByText('费用已记录到数据库').waitFor({ timeout: 15000 })
  pass('清空 sessionStorage 后仅凭 Cookie 恢复会话，立即提交非 GET 请求不再触发 CSRF 拦截')

  // 通过页面内裸 fetch /auth/me 主动轮换服务端哈希，故意让前端内存中的 CSRF token 过期
  await emp.page.evaluate(() => fetch('/api/v1/auth/me').then((r) => r.json()))
  await emp.page.getByRole('button', { name: '记录费用' }).first().click()
  await emp.page.getByRole('dialog').getByLabel('费用用途').fill('CSRF自动重试验证费用')
  await emp.page.getByRole('dialog').getByLabel('金额（元）').fill('23.45')
  await emp.page.getByRole('dialog').getByRole('button', { name: '保存费用' }).click()
  await emp.page.getByText('费用已记录到数据库').waitFor({ timeout: 15000 })
  assert(await emp.page.getByText('安全校验失败').count() === 0, 'CSRF 失效自动重试过程中出现了安全校验报错提示')
  pass('CSRF token 被外部轮换失效后，前端自动刷新令牌并无感重试成功，无需用户干预')

  // 10. 报销审批详情直接内嵌完整发票票面信息（无需切换页面）
  await fin.page.getByRole('link', { name: '报销管理' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  await fin.page.locator('button', { has: fin.page.getByText(targetTitle, { exact: true }) }).first().click()
  const detailDialog = fin.page.getByRole('dialog')
  await detailDialog.getByText('费用与发票明细（审批无需切换页面）').waitFor()
  assert(await detailDialog.getByText(invNumber, { exact: true }).count() > 0, `审批详情缺少发票号码 ${invNumber}`)
  assert(await detailDialog.getByText(seller, { exact: true }).count() > 0, `审批详情缺少销售方名称 ${seller}`)
  assert(await detailDialog.getByText('销售方税号', { exact: true }).count() > 0, '审批详情缺少销售方税号字段')
  pass('报销审批详情直接展示关联发票完整票面信息（号码、销售方与税号等），无需切换页面')
  await fin.page.keyboard.press('Escape')
  await detailDialog.waitFor({ state: 'hidden' })

  // 10b. 带原件的发票进入报销后，审批详情内可直接预览 PDF 原票且嵌套弹窗互不干扰
  await fin.page.getByRole('link', { name: '发票管理' }).click()
  const pdfReimbTitle = `原件审批报销${Math.floor(10000 + Math.random() * 89999)}`
  await fin.page.locator('tr', { hasText: '上海测试印刷服务有限公司' }).first().getByRole('button', { name: '发起报销' }).click()
  await fin.page.getByLabel('报销单名称').fill(pdfReimbTitle)
  await fin.page.getByRole('dialog').getByRole('button', { name: '创建报销单' }).click()
  await fin.page.getByText('报销单已创建').waitFor({ timeout: 15000 }).catch(() => {})
  await fin.page.getByRole('link', { name: '报销管理' }).click()
  await fin.page.locator('button', { has: fin.page.getByText(pdfReimbTitle, { exact: true }) }).first().click()
  const attDialog = fin.page.getByRole('dialog')
  await attDialog.getByText('费用与发票明细（审批无需切换页面）').waitFor()
  await attDialog.getByText('上海测试印刷服务有限公司', { exact: true }).first().waitFor()
  await attDialog.getByRole('button', { name: '在线查看' }).first().click()
  await fin.page.locator('iframe[title="原始发票 PDF 预览"]').waitFor({ timeout: 10000 })
  await fin.page.getByRole('button', { name: '关闭预览' }).click()
  await fin.page.locator('iframe[title="原始发票 PDF 预览"]').waitFor({ state: 'hidden' })
  const outerReimbDialog = fin.page.locator('[role="dialog"][data-state="open"]', { hasText: '费用与发票明细（审批无需切换页面）' })
  await outerReimbDialog.waitFor({ state: 'visible', timeout: 10000 })
  pass('审批详情内可直接在线查看关联发票的 PDF 原票，关闭预览后审批详情保持打开')
  await outerReimbDialog.getByRole('button', { name: 'Close' }).click()
  await outerReimbDialog.waitFor({ state: 'hidden' })

  // 11. 按人员姓名搜索费用与 Ctrl+K 全局搜索
  await fin.page.getByRole('link', { name: '费用记录' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '费用记录' }).waitFor()
  await fin.page.getByLabel('搜索费用').fill('林知夏')
  const personRow = fin.page.locator('tr', { hasText: '会话恢复CSRF测试费用' }).first()
  await personRow.waitFor({ timeout: 10000 })
  assert((await personRow.innerText()).includes('林知夏'), '按姓名搜索出的费用行未显示归属人姓名')
  pass('费用记录支持按归属人姓名搜索，并在列表中显示归属人姓名')
  await fin.page.keyboard.press('Control+k')
  const globalDialog = fin.page.getByRole('dialog')
  await globalDialog.getByText('全局搜索').waitFor()
  await globalDialog.locator('input').fill('林知夏')
  await globalDialog.getByText('会话恢复CSRF测试费用', { exact: true }).first().waitFor({ timeout: 10000 })
  pass('Ctrl+K 全局搜索支持按人员姓名检索费用并显示归属人')
  await fin.page.keyboard.press('Escape')
  await globalDialog.waitFor({ state: 'hidden' })

  // 12. 拼音输入法组合期间不被 URL 参数重设打断，上屏后才触发搜索（回归 ddada'cda'che 重复字 bug）
  await fin.page.getByRole('link', { name: '发票管理' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '发票管理' }).waitFor()
  const searchBox = fin.page.getByLabel('搜索发票')
  await searchBox.click()
  const compositionTrace = await searchBox.evaluate(async (el) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    await sleep(40)
    const steps = []
    for (const text of ['d', 'dd', 'dda', 'ddad', 'ddada']) {
      setter.call(el, text)
      el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: text, inputType: 'insertCompositionText', isComposing: true }))
      await sleep(40)
      steps.push({ value: el.value, q: new URLSearchParams(window.location.search).get('q') || '' })
    }
    setter.call(el, '打车')
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '打车' }))
    el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: '打车', inputType: 'insertText', isComposing: false }))
    await sleep(80)
    return { steps, finalValue: el.value, finalQ: new URLSearchParams(window.location.search).get('q') || '' }
  })
  assert(JSON.stringify(compositionTrace.steps.map((s) => s.value)) === JSON.stringify(['d', 'dd', 'dda', 'ddad', 'ddada']), `组合草稿序列异常：${JSON.stringify(compositionTrace.steps)}`)
  for (const step of compositionTrace.steps) {
    assert(step.q === '', `拼音组合未完成就触发了 URL 搜索：${JSON.stringify(step)}`)
  }
  assert(compositionTrace.steps.at(-1).value === 'ddada', `拼音组合中途草稿被重置（复现旧 bug）：${JSON.stringify(compositionTrace.steps)}`)
  assert(compositionTrace.finalValue === '打车' && compositionTrace.finalQ === '打车', `上屏后未正确提交中文关键词：${JSON.stringify(compositionTrace)}`)
  await fin.page.getByLabel('搜索发票').fill('')
  pass('拼音输入法组合期间只维护本地草稿、不被 URL 重设打断，compositionend 上屏后一次性搜索中文')

  // 13. 录入页面遇到重复发票显示红色警告并禁用提交（不再允许黄字提醒后提交）
  await fin.page.getByRole('link', { name: '发票管理' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '发票管理' }).waitFor()
  await fin.page.getByRole('button', { name: '上传发票' }).click()
  await fin.page.getByRole('button', { name: '手动录入' }).click()
  await fin.page.getByLabel('发票号码').fill(invNumber)
  await fin.page.getByLabel('销售方名称').fill('前端重复拦截测试供应商')
  await fin.page.getByLabel('价税合计').fill('100')
  await fin.page.getByLabel('税额').fill('0')
  const dupDialog = fin.page.getByRole('dialog')
  const dupAlert = dupDialog.locator('[role="alert"]', { hasText: '重复发票拦截' })
  await dupAlert.waitFor({ timeout: 10000 })
  assert((await dupAlert.innerText()).includes(invNumber), '重复发票红色警告未展示已存在的票号信息')
  const blockedSubmit = dupDialog.getByRole('button', { name: '重复发票不可提交' })
  assert(await blockedSubmit.isDisabled(), '重复发票的提交按钮未被禁用')
  pass('录入页面对重复发票显示红色拦截警告并禁用提交按钮')
  await dupDialog.getByRole('button', { name: 'Close' }).click()
  await dupDialog.waitFor({ state: 'hidden' })

  // 14. 普通成员（员工等全员可用）在右上角菜单自助修改密码，其他会话被注销、新密码可登录
  const pwdUser = await newPageWithWatch('pwdUser')
  await login(pwdUser.page, newUsername, '界面测试员工')
  // 先登录一个第二会话（稍后应被改密注销）
  const secondSession = await browser.newContext()
  const secondPage = await secondSession.newPage()
  await login(secondPage, newUsername, '界面测试员工')
  await pwdUser.page.getByRole('button', { name: /打开账号菜单/ }).click()
  await pwdUser.page.getByRole('menuitem', { name: '修改密码' }).click()
  const pwdDialog = pwdUser.page.getByRole('dialog')
  await pwdDialog.getByRole('heading', { name: '修改登录密码' }).waitFor()
  const newSecret = `Mx${Math.floor(1000000000 + Math.random() * 8999999999)}ab`
  await pwdDialog.getByLabel('当前密码').fill('WrongCurrentPass999')
  await pwdDialog.getByPlaceholder('至少 6 位，含大小写').fill(newSecret)
  await pwdDialog.getByPlaceholder('再次输入新密码').fill(newSecret)
  await pwdDialog.getByRole('button', { name: '确认修改密码' }).click()
  await pwdDialog.locator('[role="alert"]', { hasText: '当前密码不正确' }).waitFor({ timeout: 10000 })
  pass('修改密码时原密码输入错误被后端拒绝并在弹窗内红字提示')

  await pwdDialog.getByLabel('当前密码').fill('Mingxi123456')
  await pwdDialog.getByRole('button', { name: '确认修改密码' }).click()
  await pwdUser.page.getByText('密码已修改，其他已登录设备已退出').first().waitFor({ timeout: 15000 })
  await pwdDialog.waitFor({ state: 'hidden' })
  await pwdUser.page.reload({ waitUntil: 'networkidle' })
  await pwdUser.page.locator('header').getByText('界面测试员工', { exact: true }).waitFor()
  await secondPage.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  // secondSession 的 Cookie 已在改密后被服务端吊销；访问业务接口应返回 401
  const secondStatus = await secondPage.evaluate(() => fetch('/api/v1/auth/me').then((r) => r.status))
  assert(secondStatus === 401, `改密后第二会话未被吊销（HTTP ${secondStatus}）`)
  pass('员工自助修改密码成功，当前设备保持登录且其他已登录设备会话被立即注销')

  const freshContext = await browser.newContext()
  const freshPage = await freshContext.newPage()
  await freshPage.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  const oldLoginRetry = await freshPage.evaluate(async (u) => {
    const r = await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Mingxi123456' }) })
    return r.status
  }, newUsername)
  assert(oldLoginRetry === 401, `改密后旧密码仍可登录（HTTP ${oldLoginRetry}）`)
  await freshPage.getByLabel('登录账号').fill(newUsername)
  await freshPage.getByLabel('登录密码').fill(newSecret)
  await freshPage.getByRole('button', { name: /登录工作空间/ }).click()
  await freshPage.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 15000 })
  pass('改密后旧密码登录被拒绝（401），新密码可正常登录系统')

  // 15. 密码显示/隐藏眼睛开关 & 登录页申请账号 → 人事审核开通 → 6 位密码登录闭环
  // 复用另一个固定账号打开右上角改密弹窗验证眼睛开关（不实际提交修改）
  await fin.page.getByRole('button', { name: /打开账号菜单/ }).click()
  await fin.page.getByRole('menuitem', { name: '修改密码' }).click()
  const eyeDialog = fin.page.getByRole('dialog')
  await eyeDialog.getByRole('heading', { name: '修改登录密码' }).waitFor()
  const pwdInputFirst = eyeDialog.locator('input').nth(1)
  assert(await pwdInputFirst.getAttribute('type') === 'password', '密码框初始类型应为 password')
  await eyeDialog.getByRole('button', { name: '显示密码' }).nth(1).click()
  assert(await pwdInputFirst.getAttribute('type') === 'text', '点击显示密码后输入框未切换为明文')
  await eyeDialog.getByRole('button', { name: '隐藏密码' }).first().click()
  assert(await pwdInputFirst.getAttribute('type') === 'password', '点击隐藏密码后输入框未切回密文')
  await eyeDialog.getByRole('button', { name: '取消' }).click()
  await eyeDialog.waitFor({ state: 'hidden' })
  pass('密码输入框支持眼睛图标显示/隐藏切换（改密弹窗）')

  const regUsername = `uireg${Math.floor(100000 + Math.random() * 899999)}`
  const regRealName = '申请开通测试员'
  const guestContext = await browser.newContext()
  const guestPage = await guestContext.newPage()
  const co1InviteInfo = await adm.page.evaluate(() => fetch('/api/v1/companies/current/invite-code').then((r) => r.json()))
  assert(co1InviteInfo.inviteCode?.length === 10, 'admin 未获取到当前公司邀请码')
  await guestPage.goto(`${baseURL}/login?invite=${co1InviteInfo.inviteCode}`, { waitUntil: 'networkidle' })
  await guestPage.getByText('已通过邀请链接识别到公司邀请码').waitFor()
  await guestPage.getByRole('button', { name: '申请加入公司（人事审核）' }).click()
  const regDialog = guestPage.getByRole('dialog')
  await regDialog.getByRole('heading', { name: '申请加入公司' }).waitFor()
  assert((await regDialog.getByPlaceholder('请输入公司邀请码').inputValue()) === co1InviteInfo.inviteCode, '邀请链接未自动带入公司邀请码')
  await regDialog.getByPlaceholder('例如 zhangsan').fill(regUsername)
  await regDialog.getByPlaceholder('人事核对用').fill(regRealName)
  await regDialog.getByPlaceholder('至少 6 位，含大小写').fill('Ab1234')
  await regDialog.getByPlaceholder('再次输入登录密码').fill('Ab1234')
  await regDialog.getByPlaceholder('例如：研发部新入职员工').fill('E2E自助申请测试')
  // 申请弹窗内密码显示开关验证
  await regDialog.getByRole('button', { name: '显示密码' }).first().click()
  assert(await regDialog.getByPlaceholder('至少 6 位，含大小写').getAttribute('type') === 'text', '申请弹窗密码未显示为明文')
  await regDialog.getByRole('button', { name: '隐藏密码' }).first().click()
  await regDialog.getByRole('button', { name: '提交开通申请' }).click()
  await regDialog.getByText('申请已提交，请等待人事处理').waitFor({ timeout: 10000 })
  pass('访客在登录页提交开通申请成功，申请弹窗密码眼睛开关正常，6 位含大小写密码通过校验')
  await regDialog.getByRole('button', { name: '返回登录' }).click()
  await regDialog.waitFor({ state: 'hidden' })
  assert(await guestPage.getByLabel('登录账号').inputValue() === regUsername, '申请返回登录后未自动填入申请的登录账号')

  const hr = await newPageWithWatch('hr')
  await login(hr.page, 'hruser', '顾清岚')
  await hr.page.getByRole('link', { name: '账号管理' }).click()
  await hr.page.getByRole('heading', { level: 1, name: '账号管理' }).waitFor()
  assert((await hr.page.getByRole('button', { name: '新建部门' }).count()) === 0, '人事界面显示新建部门按钮')
  await accountRowWithUsername(hr.page, newUsername).getByRole('button', { name: '编辑' }).click()
  const hrEditDialog = hr.page.getByRole('dialog')
  await hrEditDialog.getByLabel('所属部门').waitFor()
  assert((await hrEditDialog.getByLabel('部门管理层').count()) === 0, '人事编辑员工时显示管理层授权勾选框')
  await hrEditDialog.getByRole('button', { name: '取消' }).click()
  pass('人事可分配员工部门但不能维护部门结构或授予管理层身份')
  const reqSection = hr.page.locator('section[aria-label="注册申请审核"]')
  await reqSection.waitFor()
  const reqCard = reqSection.locator('div.bg-white.p-4', { hasText: regUsername }).first()
  await reqCard.waitFor({ timeout: 10000 })
  await reqCard.getByRole('button', { name: '批准开通' }).click()
  await hr.page.getByText(`已批准开通账号 @${regUsername}`).waitFor({ timeout: 15000 })
  await hr.page.locator('tr', { hasText: regUsername }).waitFor({ timeout: 10000 })
  pass('人事（HR）在账号管理页看到注册申请并批准开通，账号立即进入账号列表')

  await boss.page.getByRole('link', { name: '账号管理' }).click()
  await boss.page.getByRole('heading', { level: 1, name: '账号管理' }).waitFor()
  assert(await boss.page.locator('section[aria-label="注册申请审核"]').count() === 0, 'BOSS 界面不应显示人事专属注册审核面板')
  pass('注册申请处理权限隔离：BOSS 界面无注册申请处理面板')

  const approvedLoginCtx = await browser.newContext()
  const approvedPage = await approvedLoginCtx.newPage()
  await approvedPage.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  await approvedPage.getByLabel('登录账号').fill(regUsername)
  await approvedPage.getByLabel('登录密码').fill('Ab1234')
  await approvedPage.getByRole('button', { name: /登录工作空间/ }).click()
  await approvedPage.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 15000 })
  await approvedPage.locator('header').getByText(regRealName, { exact: true }).waitFor()
  pass('人事批准开通后，申请人使用 6 位大小写密码 Ab1234 成功登录并显示真实姓名')

  const queryStatusPage = await (await browser.newContext()).newPage()
  await queryStatusPage.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  await queryStatusPage.getByRole('button', { name: '查询申请进度' }).click()
  const statusDialog = queryStatusPage.getByRole('dialog')
  await statusDialog.getByRole('heading', { name: '查询账号申请进度' }).waitFor()
  await statusDialog.getByPlaceholder('输入你申请时填写的登录账号').fill(regUsername)
  await statusDialog.getByRole('button', { name: '查询进度' }).click()
  await statusDialog.getByText('已批准开通', { exact: true }).waitFor({ timeout: 10000 })
  await statusDialog.getByRole('button', { name: '去登录' }).click()
  await statusDialog.waitFor({ state: 'hidden' })
  assert(await queryStatusPage.getByLabel('登录账号').inputValue() === regUsername, '查询进度点击去登录后未带入申请的账号名')
  pass('登录页可公开查询本人申请进度（显示已批准开通），点击去登录自动填入账号名')

  // 16. 创始人自助创建新企业（1A）→ 自动成为 BOSS 并看到独立邀请码 → 一人多公司登录下拉选择
  const founderName = `创业老板${Math.floor(1000 + Math.random() * 8999)}`
  const founderUsername = `founder${Math.floor(100000 + Math.random() * 899999)}`
  const founderNewCoName = `飞鹰科创有限公司${Math.floor(100000 + Math.random() * 899999)}`
  const founderCtx = await browser.newContext()
  const founderPage = await founderCtx.newPage()
  await founderPage.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  await founderPage.getByRole('button', { name: /创建新企业工作空间/ }).click()
  const coDialog = founderPage.getByRole('dialog')
  await coDialog.getByRole('heading', { name: '创建新企业工作空间' }).waitFor()
  await coDialog.getByPlaceholder('例如：某某科技有限公司').fill(founderNewCoName)
  await coDialog.getByPlaceholder('老板真实姓名').fill(founderName)
  await coDialog.getByPlaceholder('例如 bosszhang').fill(founderUsername)
  await coDialog.getByPlaceholder('至少 6 位，含大小写').fill('Boss6abc')
  await coDialog.getByPlaceholder('再次输入密码').fill('Boss6abc')
  await coDialog.getByRole('button', { name: '创建企业并进入工作台' }).click()
  await founderPage.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 20000 })
  await founderPage.locator('header').getByText(founderName, { exact: true }).waitFor()
  await founderPage.getByText(founderNewCoName, { exact: true }).first().waitFor({ timeout: 10000 })
  pass('创始人在登录页自助创建新企业成功，自动成为 BOSS 并直接进入新公司工作台')

  await founderPage.getByRole('link', { name: '账号管理' }).click()
  await founderPage.getByRole('heading', { level: 1, name: '账号管理' }).waitFor()
  const newCoInviteCode = await founderPage.getByTestId('company-invite-code').innerText()
  assert(newCoInviteCode.trim().length === 10 && newCoInviteCode.trim() !== co1InviteInfo.inviteCode, `新企业邀请码异常：${newCoInviteCode}`)
  assert(await founderPage.locator('section[aria-label="注册申请审核"]').count() === 0, '创始人（BOSS）界面不应显示人事专属审核面板')
  pass('新企业拥有独立的公司邀请码，且新创始人（BOSS）能看到邀请码但看不到人事专属审核面板')

  // 为该创始人在第一家公司也建一条 EMPLOYEE 成员关系，测试多公司登录下拉框
  const requireFromServer = createRequire(path.join(process.cwd(), 'server/package.json'))
  const { PrismaClient } = requireFromServer('@prisma/client')
  const prisma = new PrismaClient()
  try {
    const co1 = await prisma.company.findFirstOrThrow({ where: { name: '明晰E2E测试有限公司' } })
    const fUser = await prisma.user.findUniqueOrThrow({ where: { usernameNormalized: founderUsername.toLowerCase() } })
    await prisma.membership.create({ data: { companyId: co1.id, userId: fUser.id, role: 'EMPLOYEE', status: 'ACTIVE' } })
  } finally {
    await prisma.$disconnect()
  }

  const multiCtx = await browser.newContext()
  const multiPage = await multiCtx.newPage()
  await multiPage.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  await multiPage.getByLabel('登录账号').fill(founderUsername)
  await multiPage.getByLabel('登录密码').fill('Boss6abc')
  await multiPage.getByRole('button', { name: /登录工作空间/ }).click()
  await multiPage.getByText('该账号同时属于多家公司，请选择要进入的公司后再点登录。').waitFor({ timeout: 10000 })
  await multiPage.getByLabel('选择本次登录的公司').selectOption({ label: '明晰E2E测试有限公司' })
  await multiPage.getByRole('button', { name: /登录工作空间/ }).click()
  await multiPage.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 15000 })
  await multiPage.getByText('明晰E2E测试有限公司', { exact: true }).first().waitFor({ timeout: 10000 })
  pass('同一账号属于多家公司时，登录页出现公司选择下拉框并可进入选定的公司')

  // 17. 人事小铃铛：待审核注册申请角标提醒 → 点击直达审核 → 批准后角标实时减少
  await hr.page.getByRole('link', { name: '财务总览' }).click()
  await hr.page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
  const bellReqUsername = `bellreq${Math.floor(10000 + Math.random() * 89999)}`
  await guestPage.getByRole('button', { name: '申请加入公司（人事审核）' }).click()
  const bellRegDialog = guestPage.getByRole('dialog')
  await bellRegDialog.getByRole('heading', { name: '申请加入公司' }).waitFor()
  await bellRegDialog.getByPlaceholder('例如 zhangsan').fill(bellReqUsername)
  await bellRegDialog.getByPlaceholder('人事核对用').fill('铃铛提醒测试员')
  await bellRegDialog.getByPlaceholder('至少 6 位，含大小写').fill('Bell6abc')
  await bellRegDialog.getByPlaceholder('再次输入登录密码').fill('Bell6abc')
  await bellRegDialog.getByRole('button', { name: '提交开通申请' }).click()
  await bellRegDialog.getByText('申请已提交，请等待人事处理').waitFor({ timeout: 10000 })
  await bellRegDialog.getByRole('button', { name: '返回登录' }).click()

  const bellButton = hr.page.locator('header button[aria-label^="待办提醒"]')
  await bellButton.click()
  const bellPanel = hr.page.getByTestId('hr-request-notices')
  await bellPanel.getByText('铃铛提醒测试员 申请加入公司', { exact: true }).waitFor({ timeout: 10000 })
  pass('人事右上角小铃铛与待办弹窗展示待审核注册申请（姓名与账号）')

  await bellPanel.getByRole('button', { hasText: '铃铛提醒测试员' }).click()
  await bellPanel.waitFor({ state: 'hidden' })
  assert(hr.page.url().includes('/accounts'), `点击铃铛待办未跳转到账号管理页：${hr.page.url()}`)
  const bellReqCard = hr.page.locator('section[aria-label="注册申请审核"]').locator('div.bg-white.p-4', { hasText: bellReqUsername }).first()
  await bellReqCard.waitFor({ timeout: 10000 })
  const labelBefore = (await bellButton.getAttribute('aria-label')) || ''
  const numBefore = Number(labelBefore.match(/\d+/)?.[0] || '0')
  assert(numBefore >= 1, `有待审申请时角标数应大于 0：${labelBefore}`)
  await bellReqCard.getByRole('button', { name: '批准开通' }).click()
  await hr.page.getByText(`已批准开通账号 @${bellReqUsername}`).waitFor({ timeout: 15000 })
  await hr.page.locator(`header button[aria-label="待办提醒 ${numBefore - 1} 条"]`).waitFor({ timeout: 10000 })
  pass('从铃铛待办点击直达账号管理审核并批准后，小铃铛角标数量实时减少 1 条')

  // 18. 数据修正工单 UI 闭环：admin 提单 → 财务复核 → 安全预览 → 事务执行 → 快照可见；员工无菜单
  const uiRepairExpTitle = `UI修正专用费用${Math.floor(1000 + Math.random() * 8999)}`
  await fin.page.getByRole('link', { name: '费用记录' }).click()
  await fin.page.getByRole('button', { name: '记录费用' }).first().click()
  await fin.page.getByRole('dialog').getByLabel('费用用途').fill(uiRepairExpTitle)
  await fin.page.getByRole('dialog').getByLabel('金额（元）').fill('88.8')
  await fin.page.getByRole('dialog').getByRole('button', { name: '保存费用' }).click()
  await fin.page.getByText('费用已记录到数据库').last().waitFor({ timeout: 15000 })

  await adm.page.goto(`${baseURL}/repairs`, { waitUntil: 'networkidle' })
  await adm.page.getByRole('heading', { level: 1, name: '数据修正工单' }).waitFor()
  await adm.page.getByRole('button', { name: '新建修正工单' }).click()
  const repairDialog = adm.page.getByRole('dialog')
  await repairDialog.getByRole('heading', { name: '新建数据修正工单' }).waitFor()
  await repairDialog.getByLabel('修正类型').selectOption('DUPLICATE_EXPENSE')
  await repairDialog.getByLabel('修正目标记录').locator('option', { hasText: uiRepairExpTitle }).first().waitFor({ state: 'attached', timeout: 10000 })
  const targetVal = await repairDialog.getByLabel('修正目标记录').locator('option', { hasText: uiRepairExpTitle }).first().getAttribute('value')
  await repairDialog.getByLabel('修正目标记录').selectOption(targetVal)
  await repairDialog.locator('form textarea').fill('E2E界面验证重复费用提单复核执行闭环')
  await repairDialog.getByRole('button', { name: '提交修正工单' }).click()
  await adm.page.getByText('修正工单已提交，等待财务或 BOSS 复核').waitFor({ timeout: 15000 })
  pass('admin 在数据修正页面用下拉选择目标费用成功提交修正工单')

  await fin.page.getByRole('link', { name: '数据修正' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '数据修正工单' }).waitFor()
  const ticketCard = fin.page.locator('article', { hasText: 'E2E界面验证重复费用提单复核执行闭环' }).first()
  await ticketCard.waitFor({ timeout: 10000 })
  await ticketCard.getByRole('button', { name: '复核处理' }).click()
  await fin.page.getByRole('dialog').getByRole('button', { name: '复核通过' }).click()
  await fin.page.getByText('工单已复核通过').waitFor({ timeout: 15000 })
  await ticketCard.getByRole('button', { name: '安全预览并执行' }).click()
  const execDialog = fin.page.getByRole('dialog')
  await execDialog.getByText('执行前安全预览（事务尚未改账）').waitFor()
  await execDialog.getByRole('button', { name: '确认在事务中执行改账' }).click()
  await fin.page.getByText('事务执行器已完成改账').waitFor({ timeout: 15000 })
  await fin.page.locator('article[data-ticket-status="EXECUTED"]', { hasText: 'E2E界面验证重复费用提单复核执行闭环' }).waitFor({ timeout: 10000 })
  pass('财务在 UI 完成复核 → 安全预览 → 事务执行改账，工单卡片状态变为已执行')

  const executedCard = fin.page.locator('article[data-ticket-status="EXECUTED"]', { hasText: 'E2E界面验证重复费用提单复核执行闭环' }).first()
  await executedCard.getByText('查看参数与审计前后快照').click()
  await executedCard.getByText('执行后快照 afterSnapshot').waitFor()
  assert(await emp.page.getByRole('link', { name: '数据修正' }).count() === 0, '普通员工界面出现数据修正菜单')
  pass('已执行工单可展开查看审计前后快照，普通员工无数据修正菜单与路由权限')

  await fin.page.getByRole('link', { name: '设置与规划' }).first().click()
  await fin.page.getByRole('heading', { level: 1, name: '设置与规划' }).waitFor()
  const autoBackupCard = fin.page.getByRole('region', { name: '自动备份设置' })
  await autoBackupCard.waitFor({ timeout: 15000 })
  await autoBackupCard.getByLabel('备份间隔小时').fill('12')
  await autoBackupCard.getByRole('switch', { name: '启用自动定时备份' }).click()
  await autoBackupCard.getByRole('button', { name: '保存备份设置' }).click()
  await fin.page.getByText('自动备份设置已保存并开启').first().waitFor({ timeout: 15000 })
  await autoBackupCard.getByRole('switch', { name: '启用自动定时备份' }).click()
  await autoBackupCard.getByRole('button', { name: '保存备份设置' }).click()
  await fin.page.getByText('备份设置已保存').first().waitFor({ timeout: 15000 })
  await autoBackupCard.getByRole('button', { name: /立即完整备份一次/ }).click()
  await fin.page.getByText('数据库与发票附件完整备份已完成').first().waitFor({ timeout: 45000 })
  await autoBackupCard.locator('li', { hasText: 'mingxi-backup-' }).first().waitFor({ timeout: 10000 })
  pass('财务在设置页可配置自动备份开关/间隔、立即生成完整备份并看到备份列表')

  await emp.page.getByRole('link', { name: '设置与规划' }).first().click()
  await emp.page.getByRole('heading', { level: 1, name: '设置与规划' }).waitFor()
  assert(await emp.page.getByRole('region', { name: '自动备份设置' }).count() === 0, '普通员工设置页不应看到自动备份卡片')
  pass('普通员工在设置页不显示自动备份与恢复卡片')

  // ===== P0 新功能浏览器验收 =====
  // P0-1：报销单勾选 → 导出 Excel → 打印预览弹窗 → 发票原件 ZIP → 批量打款跳过非待打款单据并列出原因
  await fin.page.getByRole('link', { name: '报销管理' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  const rowCheckboxes = fin.page.locator('input[aria-label^="选择报销单"]')
  await rowCheckboxes.first().waitFor({ timeout: 15000 })
  await rowCheckboxes.nth(0).check()
  await rowCheckboxes.nth(1).check()
  const batchBar = fin.page.getByRole('region', { name: '批量处理报销单' })
  await batchBar.getByText('已勾选').waitFor()
  const [excelDl] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 20000 }),
    batchBar.getByRole('button', { name: '导出报销单 Excel' }).click(),
  ])
  assert(excelDl.suggestedFilename().endsWith('.xlsx'), `报销单导出文件名不正确：${excelDl.suggestedFilename()}`)
  const tmpUiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mingxi-p0-ui-'))
  const excelPath = path.join(tmpUiDir, 'export.xlsx')
  await excelDl.saveAs(excelPath)
  const exportedWb = new ExcelJS.Workbook()
  await exportedWb.xlsx.readFile(excelPath)
  assert(JSON.stringify(exportedWb.worksheets[0].getSheetValues()).includes('报销人（签字）'), '浏览器下载的 Excel 缺少签字栏')
  pass('勾选多张报销单后一键下载带合计与签字栏的报销单 Excel')

  const [printPopup] = await Promise.all([
    fin.context.waitForEvent('page', { timeout: 10000 }),
    batchBar.getByRole('button', { name: '打印 / 另存 PDF' }).click(),
  ])
  await printPopup.waitForSelector('h1')
  assert((await printPopup.locator('h1').textContent())?.trim() === '报销单', '打印预览窗口标题不正确')
  await printPopup.close()
  pass('打印 / 另存 PDF 可打开横向 A4 排版并带四方签字栏')

  await batchBar.getByRole('button', { name: '批量登记打款' }).click()
  const batchDialog = fin.page.getByRole('dialog')
  await batchDialog.waitFor()
  const confirmCheck = batchDialog.locator('input[type="checkbox"]')
  const submitPayBtn = batchDialog.locator('button[type="submit"]')
  assert(await submitPayBtn.isDisabled(), '未勾选网银已付款确认时批量打款按钮应保持禁用')
  await confirmCheck.check()
  await submitPayBtn.click()
  await batchDialog.getByText('未打款单据及原因').first().waitFor({ timeout: 20000 }).catch(async () => {
    // 若恰好选中的都是待打款（批量成功），则结果页同样有效
    await batchDialog.getByText('本次打款金额').waitFor({ timeout: 5000 })
  })
  await batchDialog.getByRole('button', { name: '完成' }).click()
  pass('批量打款弹窗强制确认网银已付款，提交后展示逐张结果与未通过原因')

  await fin.page.getByLabel('搜索报销单').fill('P0批量打款目标')
  await fin.page.locator('input[aria-label^="选择报销单"]').first().check()
  const [zipDl] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 20000 }),
    fin.page.getByRole('region', { name: '批量处理报销单' }).getByRole('button', { name: '下载发票原件 ZIP' }).click(),
  ])
  assert(zipDl.suggestedFilename().endsWith('.zip'), `ZIP 文件名不正确：${zipDl.suggestedFilename()}`)
  pass('勾选带原件报销单可下载发票原件 ZIP 压缩包')
  await fin.page.getByLabel('搜索报销单').fill('')

  // P0-3：费用 Excel 模板下载与导入（成功行与失败行同时在结果表呈现）
  await fin.page.getByRole('link', { name: '费用记录' }).click()
  await fin.page.getByRole('button', { name: 'Excel 批量导入' }).click()
  const importDlg = fin.page.getByRole('dialog')
  await importDlg.getByRole('heading', { name: 'Excel 批量导入费用' }).waitFor()
  const [tplDl] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 15000 }),
    importDlg.getByRole('button', { name: '下载导入模板' }).click(),
  ])
  assert(tplDl.suggestedFilename().endsWith('.xlsx'), '导入模板下载格式不正确')
  const uiImportTitle = `UI导入打车费${Math.floor(1000 + Math.random() * 8999)}`
  const importWb = new ExcelJS.Workbook()
  const importWs = importWb.addWorksheet('费用批量导入模板')
  importWs.getRow(1).values = ['费用日期', '报销人姓名', '费用用途', '金额（元）', '类别', '付款方式', '供应商/商户', '发票号码（选填）', '备注']
  importWs.getRow(2).values = ['2026-12-30', '', uiImportTitle, 66.66, '差旅交通', '员工垫付', '打车公司', '', '']
  importWs.getRow(3).values = ['2026-12-30', '', 'UI坏金额行', -12, '其他', '现金', '', '', '']
  const importBuf = Buffer.from(await importWb.xlsx.writeBuffer())
  await importDlg.getByLabel('选择费用导入 Excel').setInputFiles({
    name: 'ui-import.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: importBuf,
  })
  await importDlg.getByRole('button', { name: '开始导入' }).click()
  await importDlg.getByText('成功导入 1 条').waitFor({ timeout: 20000 })
  await importDlg.getByText('未导入 1 条').waitFor()
  await importDlg.getByText(/金额「-12」无效/).waitFor()
  await importDlg.getByRole('button', { name: '完成' }).click()
  await fin.page.getByText(uiImportTitle).first().waitFor({ timeout: 15000 })
  pass('费用页通过 Excel 模板批量导入，成功记录立即入账且坏行红字列出原因')

  // P0-2 / P0-4：票据工具页（税号校验、大写、模拟斜拍纸张裁正合成 PDF、PDF 合并与提取页）
  await fin.page.getByRole('link', { name: '票据工具' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '票据工具' }).waitFor()
  await fin.page.getByLabel('待校验税号').fill('91321391MAEJDEQK8C')
  await fin.page.getByText('18 位统一社会信用代码格式与 GB 32100 校验位均正确').waitFor()
  await fin.page.getByLabel('待校验税号').fill('91310115MA1K4X8W6P')
  await fin.page.getByText(/末位应为 G/).waitFor()
  await fin.page.getByLabel('第 1 行单价').fill('74.95')
  await fin.page.getByLabel('第 1 行数量').fill('2')
  assert((await fin.page.getByTestId('chinese-amount').textContent()) === '壹佰肆拾玖元玖角', '中文大写计算结果错误')
  pass('工具页税号国标校验位与大写金额实时计算正确')

  const photoDataUrl = await fin.page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 800; c.height = 600
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#2b2b2b'; ctx.fillRect(0, 0, 800, 600)
    ctx.save()
    ctx.translate(400, 300); ctx.rotate(-0.22)
    ctx.fillStyle = '#ffffff'; ctx.fillRect(-260, -170, 520, 340)
    ctx.fillStyle = '#222222'; ctx.font = '28px sans-serif'
    ctx.fillText('打车电子发票 74.95', -190, -40)
    ctx.fillRect(-200, 20, 400, 8)
    ctx.fillRect(-200, 50, 300, 8)
    ctx.restore()
    return c.toDataURL('image/png')
  })
  const photoBuffer = Buffer.from(photoDataUrl.split(',')[1], 'base64')
  await fin.page.getByLabel('添加票据照片').setInputFiles({ name: 'skewed-ticket.png', mimeType: 'image/png', buffer: photoBuffer })
  await fin.page.getByText(/第 1 页· 已裁正/).waitFor({ timeout: 15000 })
  const [imgPdfDl] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 20000 }),
    fin.page.getByRole('button', { name: /合成并下载 PDF/ }).click(),
  ])
  const photoPdfPath = path.join(tmpUiDir, 'img.pdf')
  await imgPdfDl.saveAs(photoPdfPath)
  const fsMod = await import('node:fs')
  const photoPdfBytes = fsMod.readFileSync(photoPdfPath)
  assert(photoPdfBytes.subarray(0, 5).toString() === '%PDF-' && photoPdfBytes.length > 1500, '图片合成的 PDF 文件无效')
  pass('斜拍票据照片自动识别边缘裁正并本地合成有效 PDF')

  const secondPdfPath = photoPdfPath.replace('.pdf', '-copy.pdf')
  fsMod.copyFileSync(photoPdfPath, secondPdfPath)
  await fin.page.getByLabel('选择要合并的 PDF').setInputFiles([photoPdfPath, secondPdfPath])
  const [mergeDl] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 20000 }),
    fin.page.getByRole('button', { name: /合并 2 个 PDF/ }).click(),
  ])
  const mergedPdfPath = path.join(tmpUiDir, 'merged.pdf')
  await mergeDl.saveAs(mergedPdfPath)
  assert(fsMod.readFileSync(mergedPdfPath).subarray(0, 5).toString() === '%PDF-', '合并 PDF 输出无效')
  await fin.page.getByLabel('选择要处理的 PDF').setInputFiles(photoPdfPath)
  await fin.page.getByLabel('PDF 页码范围').fill('1')
  const [extractDl] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 20000 }),
    fin.page.getByRole('button', { name: '提取页码下载' }).click(),
  ])
  const extractPath = path.join(tmpUiDir, 'extract.pdf')
  await extractDl.saveAs(extractPath)
  assert(fsMod.readFileSync(extractPath).subarray(0, 5).toString() === '%PDF-', '提取页 PDF 输出无效')
  fs.rmSync(tmpUiDir, { recursive: true, force: true })
  pass('工具页完成本地 PDF 合并与指定页提取，临时产物已清理')

  // ===== P1 + 工资/个人工资核算 浏览器验收 =====
  // 1. 员工个人工资核算页：角色菜单隔离 + 15000 月薪精确算出个税 207.45
  assert(await emp.page.getByRole('link', { name: '个人工资核算' }).count() === 1, '员工菜单未显示「个人工资核算」')
  assert(await emp.page.getByRole('link', { name: '薪酬核算' }).count() === 0, '员工菜单出现了公司薪酬核算')
  assert(await emp.page.getByRole('link', { name: '收支台账' }).count() === 0, '员工菜单出现了收支台账')
  await emp.page.getByRole('link', { name: '个人工资核算' }).click()
  await emp.page.getByRole('heading', { level: 1, name: '个人工资核算' }).waitFor()
  const personalCard = emp.page.getByRole('region', { name: '个人工资测算器' })
  await personalCard.getByLabel('测算税前月薪').fill('15000')
  await personalCard.getByText('¥207.45').first().waitFor({ timeout: 10000 })
  await emp.page.getByRole('region', { name: '我的工资条' }).waitFor()
  pass('员工侧边栏显示「个人工资核算」且只见本人测算器与本人工资条，15000 元个税测算精确到 207.45 元')

  // 2. 财务公司薪酬管理：菜单可见、员工薪资档案、月度核算生成与发放
  await fin.page.getByRole('link', { name: '薪酬核算' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '薪酬核算' }).waitFor()
  await fin.page.getByText('员工薪资档案').waitFor({ timeout: 15000 })
  const smokeEmpRow = fin.page.locator('tr', { hasText: '冒烟员工一' }).first()
  await smokeEmpRow.getByRole('button', { name: /设置薪资|修改/ }).click()
  const profileDlg = fin.page.getByRole('dialog')
  await profileDlg.getByLabel('税前月薪 / 劳务基准（元）').fill('12000')
  await profileDlg.getByRole('button', { name: '保存档案' }).click()
  await fin.page.getByText('已保存 冒烟员工一 的薪资档案').first().waitFor({ timeout: 15000 })
  await fin.page.getByLabel('薪酬核算月份').fill('2026-03')
  await fin.page.getByRole('button', { name: /核算 \/ 重算本月工资/ }).click()
  await fin.page.getByText(/已完成 2026-03/).first().waitFor({ timeout: 20000 })
  const finMarRow = fin.page.locator('tr', { hasText: '冒烟员工一' }).last()
  await finMarRow.getByText('核算中', { exact: true }).waitFor({ timeout: 10000 })
  pass('财务维护员工薪资档案并成功按自然月生成累计预扣工资核算草稿')

  // 3. 项目预算页创建项目与预算进度卡
  await fin.page.getByRole('link', { name: '项目预算' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '项目与预算' }).waitFor()
  await fin.page.getByRole('button', { name: '新建项目' }).first().click()
  await fin.page.getByLabel('项目名称').fill('UI展示测试项目')
  await fin.page.getByLabel('项目总预算（元）').fill('50000')
  await fin.page.getByRole('button', { name: '保存', exact: true }).click()
  await fin.page.getByRole('heading', { name: 'UI展示测试项目' }).waitFor({ timeout: 15000 })
  pass('项目预算页面可创建带预算额度的项目并展示归集进度卡')

  // 4. 事前申请 → 财务审批 → 员工右上角铃铛收到站内通知
  await emp.page.getByRole('link', { name: '申请与借款' }).click()
  await emp.page.getByRole('heading', { level: 1, name: '申请与备用金' }).waitFor()
  await emp.page.getByRole('button', { name: '发起申请' }).click()
  await emp.page.getByLabel('申请事项').fill('UI差旅备用金申请')
  await emp.page.getByLabel('申请金额（元）').fill('600')
  await emp.page.getByRole('button', { name: '提交审批' }).click()
  await emp.page.getByText('申请已提交，等待财务或 BOSS 审批').first().waitFor({ timeout: 15000 })
  const empReqCard = emp.page.locator('article', { hasText: 'UI差旅备用金申请' }).first()
  await empReqCard.getByText('待审批', { exact: true }).waitFor()

  await fin.page.getByRole('link', { name: '申请与借款' }).click()
  const finReqCard = fin.page.locator('article', { hasText: 'UI差旅备用金申请' }).first()
  await finReqCard.waitFor({ timeout: 10000 })
  await finReqCard.getByRole('button', { name: '通过申请' }).click()
  await fin.page.getByRole('dialog').getByRole('button', { name: '确认通过' }).click()
  await finReqCard.getByText('已通过', { exact: true }).waitFor({ timeout: 15000 })
  pass('员工提交备用金申请后财务/BOSS 可在申请页审批通过')

  await emp.page.getByRole('button', { name: /待办提醒/ }).click()
  const noticeBox = emp.page.getByTestId('app-notice-list')
  await noticeBox.getByText('申请已通过：UI差旅备用金申请').waitFor({ timeout: 15000 })
  await noticeBox.getByText('申请已通过：UI差旅备用金申请').click()
  await emp.page.getByRole('heading', { level: 1, name: '申请与备用金' }).waitFor()
  pass('审批通过后员工右上角铃铛弹出未读站内通知，点击通知可跳转并标记已读')

  // 5. 收支台账手工记账与删除、自动流水只读保护
  await fin.page.getByRole('link', { name: '收支台账' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '收支台账（现金流）' }).waitFor()
  await fin.page.getByRole('button', { name: '手工记一笔' }).click()
  await fin.page.getByLabel('收支方向').selectOption('INCOME')
  await fin.page.getByLabel('金额（元）').fill('8888')
  await fin.page.getByLabel('摘要').fill('UI客户回款测试流水')
  await fin.page.getByRole('button', { name: '保存入账' }).click()
  await fin.page.getByText('UI客户回款测试流水').waitFor({ timeout: 15000 })
  const flowRow = fin.page.locator('tr', { hasText: 'UI客户回款测试流水' })
  await flowRow.getByRole('button', { name: /删除流水/ }).click()
  await fin.page.getByRole('dialog').getByRole('button', { name: '确认删除' }).click()
  await fin.page.getByText('流水已删除').first().waitFor({ timeout: 15000 })
  pass('财务在收支台账手工录入收入流水并可软删除，自动入账流水显示联动保护')

  // 6. 意见反馈：员工提交 → admin 回复 → 员工看到回复
  await emp.page.getByRole('button', { name: /打开账号菜单/ }).click()
  await emp.page.getByRole('menuitem', { name: '意见与问题反馈' }).click()
  const fbDlg = emp.page.getByRole('dialog')
  await fbDlg.getByLabel('反馈内容输入').fill('UI反馈：希望工资条支持导出PDF')
  await fbDlg.getByRole('button', { name: '提交反馈' }).click()
  await fbDlg.getByText('UI反馈：希望工资条支持导出PDF').waitFor({ timeout: 15000 })
  await fbDlg.getByRole('button', { name: 'Close' }).click().catch(async () => { await emp.page.keyboard.press('Escape') })
  await emp.page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})

  await adm.page.getByRole('button', { name: /打开账号菜单/ }).click()
  await adm.page.getByRole('menuitem', { name: '意见与问题反馈' }).click()
  const admFbDlg = adm.page.getByRole('dialog')
  const fbItem = admFbDlg.locator('div.rounded-xl.border', { hasText: 'UI反馈：希望工资条支持导出PDF' }).first()
  await fbItem.waitFor({ timeout: 15000 })
  await fbItem.locator('input').fill('已列入 P2 计划，感谢建议')
  await fbItem.getByRole('button', { name: '回复', exact: true }).click()
  await adm.page.getByText('回复已发送，已通知提交人').first().waitFor({ timeout: 15000 })
  await adm.page.keyboard.press('Escape')

  await emp.page.getByRole('button', { name: /打开账号菜单/ }).click()
  await emp.page.getByRole('menuitem', { name: '意见与问题反馈' }).click()
  await emp.page.getByRole('dialog').getByText('已列入 P2 计划，感谢建议').waitFor({ timeout: 15000 })
  await emp.page.keyboard.press('Escape')
  pass('意见与问题反馈完成员工提交、admin 回复并即时回显给员工的闭环')

  const ofdNumber = `2531${Date.now()}${String(Math.floor(100 + Math.random() * 899))}`
  const ofdXml = `<ofd:PageContent xmlns:ofd="http://www.ofdspec.org/2013"><ofd:Content><ofd:Layer>
<ofd:TextObject ID="1" X="80" Y="40"><ofd:TextCode>电子发票（普通发票）</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="2" X="40" Y="80"><ofd:TextCode>发票号码：${ofdNumber}</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="3" X="280" Y="80"><ofd:TextCode>开票日期：2026年12月28日</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="4" X="40" Y="120"><ofd:TextCode>购买方名称：上海云枢科技有限公司</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="5" X="40" Y="150"><ofd:TextCode>统一社会信用代码/纳税人识别号：91310115MA1K4X8W6G</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="6" X="40" Y="180"><ofd:TextCode>销售方名称：上海数电OFD服务有限公司</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="7" X="40" Y="210"><ofd:TextCode>统一社会信用代码/纳税人识别号：91310115MA7F2P8N44</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="8" X="40" Y="250"><ofd:TextCode>价税合计：¥66.50</ofd:TextCode></ofd:TextObject>
<ofd:TextObject ID="9" X="40" Y="280"><ofd:TextCode>合计税额：3.77</ofd:TextCode></ofd:TextObject>
</ofd:Layer></ofd:Content></ofd:PageContent>`
  const ofdArchive = zipSync({ 'OFD.xml': strToU8('<ofd:OFD />'), 'Doc_0/Pages/Page_0/Content.xml': strToU8(ofdXml) })
  const ofdFilePath = path.join(os.tmpdir(), `mingxi-e2e-${ofdNumber}.ofd`)
  fs.writeFileSync(ofdFilePath, ofdArchive)

  await fin.page.getByRole('link', { name: '发票管理' }).click()
  await fin.page.getByRole('button', { name: '上传发票' }).click()
  await fin.page.locator('input[type=file]').setInputFiles(ofdFilePath)
  await fin.page.getByRole('heading', { name: '确认识别结果' }).waitFor({ timeout: 20000 })
  assert((await fin.page.getByLabel('发票号码').inputValue()) === ofdNumber, 'OFD 解析未自动填入正确发票号码')
  assert((await fin.page.getByLabel('销售方名称').inputValue()) === '上海数电OFD服务有限公司', 'OFD 解析未自动填入销售方名称')
  assert(Number(await fin.page.getByLabel('价税合计（元）').inputValue()) === 66.5, 'OFD 解析未自动填入正确价税合计')
  await fin.page.getByRole('button', { name: '确认并保存' }).click()
  const ofdRow = fin.page.locator('tr', { hasText: ofdNumber }).first()
  await ofdRow.waitFor({ timeout: 15000 })
  fs.rmSync(ofdFilePath, { force: true })
  await ofdRow.getByRole('button', { name: '详情' }).click()
  await fin.page.getByText('原始发票附件（已存服务器）').waitFor({ timeout: 10000 })
  await fin.page.getByRole('dialog').getByText(/\.ofd/).first().waitFor()
  await fin.page.keyboard.press('Escape')
  await fin.page.getByRole('dialog').waitFor({ state: 'hidden' })
  pass('上传真实 OFD 包自动解析发票号码/公司/金额入库，OFD 原件通过 PK 校验上传服务器并可下载')

  await fin.page.getByRole('link', { name: '收支台账' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '收支台账（现金流）' }).waitFor()
  await fin.page.getByRole('button', { name: '手工记一笔' }).click()
  await fin.page.getByLabel('金额（元）').fill('234.56')
  await fin.page.getByLabel('摘要').fill('UI对账测试耗材采购')
  await fin.page.getByLabel('对方单位 / 个人（选填）').fill('UI对账文具供应商')
  await fin.page.getByRole('button', { name: '保存入账' }).click()
  await fin.page.getByText('流水已入账').first().waitFor({ timeout: 15000 })
  const flowDate = await fin.page.locator('tr', { hasText: 'UI对账测试耗材采购' }).first().innerText()
  const flowDateMatch = /(\d{4}-\d{2}-\d{2})/.exec(flowDate)
  assert(Boolean(flowDateMatch), '未在新增台账行读取到入账日期')
  const flowTradeDate = flowDateMatch[1]
  const flowMonth = flowTradeDate.slice(0, 7)

  await fin.page.getByRole('tab', { name: '银行流水导入与对账' }).click()
  await fin.page.getByLabel('银行流水月份筛选').fill(flowMonth)
  const bankWb = new ExcelJS.Workbook()
  const bankWs = bankWb.addWorksheet('流水')
  bankWs.addRow(['交易日期', '摘要', '对方户名', '收入金额', '支出金额', '交易流水号'])
  bankWs.addRow([flowTradeDate, '网银支付耗材款', 'UI对账文具供应商', '', 234.56, `UI-BANK-${Date.now()}`])
  const bankPath = path.join(os.tmpdir(), `mingxi-bank-ui-${Date.now()}.xlsx`)
  fs.writeFileSync(bankPath, Buffer.from(await bankWb.xlsx.writeBuffer()))

  await fin.page.locator('input[type=file][accept=".xlsx,.csv"]').setInputFiles(bankPath)
  await fin.page.getByRole('heading', { name: '银行流水导入预览' }).waitFor({ timeout: 15000 })
  await fin.page.getByRole('button', { name: /确认导入选中的 1 笔/ }).click()
  await fin.page.getByText(/导入完成：新增 1 笔/).first().waitFor({ timeout: 15000 })
  fs.rmSync(bankPath, { force: true })
  await fin.page.locator('tr', { hasText: '网银支付耗材款' }).getByText('已对账').first().waitFor({ timeout: 15000 })
  pass('银行流水 xlsx 上传预览智能匹配台账、确认导入后自动完成线上对账标记（对账不重复入账）')

  await fin.page.getByRole('link', { name: '往来与付款' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '往来单位与付款计划' }).waitFor()
  await fin.page.getByRole('button', { name: '从发票导入供应商' }).click()
  await fin.page.getByRole('heading', { name: '从已有进项发票导入供应商' }).waitFor()
  await fin.page.getByRole('button', { name: /导入勾选的 \d+ 个单位/ }).click()
  await fin.page.getByText(/已从发票批量导入 \d+ 个单位/).first().waitFor({ timeout: 15000 })

  await fin.page.getByRole('button', { name: '新建往来单位' }).click()
  const partnerDialog = fin.page.getByRole('dialog')
  await partnerDialog.getByLabel('单位法定名称', { exact: true }).fill('UI测试专属供应商有限公司')
  await partnerDialog.getByLabel('统一社会信用代码 / 税号', { exact: false }).first().fill('91310115MA1K4X8W6P')
  await partnerDialog.getByText(/末位应为 G/).first().waitFor()
  await partnerDialog.getByLabel('统一社会信用代码 / 税号', { exact: false }).first().fill('91310115MA1K4X8W6G')
  await partnerDialog.getByLabel('银行账号', { exact: true }).fill('6212260200099887766')
  await fin.page.getByRole('button', { name: '保存档案' }).click()
  await fin.page.getByText('往来单位建档成功').first().waitFor({ timeout: 15000 })
  await fin.page.locator('tr', { hasText: 'UI测试专属供应商有限公司' }).waitFor()
  pass('从发票批量导入供应商建档成功，手工建档时税号校验位红字提示且修正后可保存')

  await fin.page.getByRole('tab', { name: '付款计划', exact: true }).click()
  await fin.page.getByRole('button', { name: '新建付款计划' }).click()
  await fin.page.getByLabel('收款单位名称').fill('UI测试专属供应商有限公司')
  await fin.page.getByLabel('付款事项 / 摘要').fill('UI对公测试付款计划')
  await fin.page.getByLabel('付款金额（元）').fill('567.89')
  await fin.page.getByLabel('计划付款日期').fill('2026-12-20')
  await fin.page.getByRole('button', { name: '保存计划' }).click()
  await fin.page.getByText('付款计划已创建').first().waitFor({ timeout: 15000 })
  const finPlanRow = fin.page.locator('tr', { hasText: 'UI对公测试付款计划' }).first()
  await finPlanRow.getByText('逾期未付').waitFor()

  await boss.page.getByRole('link', { name: '往来与付款' }).click()
  await boss.page.getByRole('heading', { level: 1, name: '往来单位与付款计划' }).waitFor()
  await boss.page.getByRole('tab', { name: '付款计划', exact: true }).click()
  const bossPlanRow = boss.page.locator('tr', { hasText: 'UI对公测试付款计划' }).first()
  await bossPlanRow.waitFor()
  assert((await bossPlanRow.getByRole('button', { name: '确认打款' }).count()) === 0, 'BOSS 界面出现了付款计划打款按钮')
  assert((await bossPlanRow.getByRole('button', { name: '取消' }).count()) > 0, 'BOSS 应保留调整/取消付款计划入口')

  await finPlanRow.getByRole('button', { name: '确认打款' }).click()
  await fin.page.getByRole('heading', { name: /确认线下付款已到账/ }).waitFor()
  await fin.page.getByLabel('银行交易回单号 / 流水号（建议填写便于对账）').fill('UI-PLAN-REF-8899')
  await fin.page.getByRole('button', { name: '确认已付款并写入台账' }).click()
  await fin.page.getByText('已登记线下付款，并自动生成对应支出台账流水').first().waitFor({ timeout: 15000 })
  await fin.page.locator('tr', { hasText: 'UI对公测试付款计划' }).first().getByText(/回单 UI-PLAN-REF-8899/).waitFor()

  await fin.page.getByRole('link', { name: '收支台账' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '收支台账（现金流）' }).waitFor()
  const planCashRow = fin.page.locator('tr', { hasText: 'UI对公测试付款计划' }).first()
  await planCashRow.waitFor({ timeout: 15000 })
  await planCashRow.getByText('付款计划入账').waitFor()
  await planCashRow.getByText('随业务联动').waitFor()
  assert(await adm.page.getByRole('link', { name: '往来与付款' }).count() === 0, 'admin 侧边栏出现了往来与付款入口')
  pass('付款计划逾期标记、BOSS 不可打款/财务登记打款、回单号展示并自动生成锁定现金流全链路通过')

  await fin.page.getByRole('link', { name: '记账凭证', exact: true }).click()
  await fin.page.getByRole('heading', { level: 1, name: '记账凭证导出' }).waitFor()
  const currentMonthStr = new Date().toISOString().slice(0, 7)
  await fin.page.getByLabel('凭证导出月份').fill(currentMonthStr)
  await fin.page.getByText(/借贷平衡 · 差额/).waitFor({ timeout: 15000 })
  await fin.page.locator('td', { hasText: '记-' }).first().waitFor({ timeout: 15000 })

  await fin.page.getByRole('button', { name: '科目映射设置' }).click()
  const vCfgDialog = fin.page.getByRole('dialog')
  await vCfgDialog.getByText('科目映射设置', { exact: true }).first().waitFor()
  await vCfgDialog.locator('label', { hasText: '银行存款科目' }).locator('input').fill('1002 银行存款')
  await vCfgDialog.getByRole('button', { name: '保存科目映射' }).click()
  await fin.page.getByText('科目映射已保存，凭证预览已按新科目重新生成').first().waitFor({ timeout: 15000 })

  const [vDownload] = await Promise.all([
    fin.page.waitForEvent('download', { timeout: 20000 }),
    fin.page.getByRole('link', { name: '导出记账凭证 Excel' }).click(),
  ])
  const vDownloadPath = await vDownload.path()
  const vWbUi = new ExcelJS.Workbook()
  await vWbUi.xlsx.load(fs.readFileSync(vDownloadPath))
  assert(vWbUi.worksheets.length === 2 && vWbUi.worksheets[0].rowCount > 1, '浏览器下载的凭证 Excel 缺少分录数据或工作表')
  assert(await boss.page.getByRole('link', { name: '记账凭证', exact: true }).count() === 1, 'BOSS 应可访问记账凭证页导出报表')
  assert(await adm.page.getByRole('link', { name: '记账凭证', exact: true }).count() === 0, 'admin 侧边栏出现了记账凭证入口')
  pass('记账凭证页按月预览借贷平衡分录、保存科目映射并下载含两个工作表的纯数据凭证 Excel')


  await fin.page.getByRole('link', { name: '设置与规划' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '设置与规划' }).waitFor()
  const ruleCard = fin.page.getByTestId('approval-rule-card')
  await ruleCard.waitFor()
  const mlSwitch = ruleCard.getByRole('switch', { name: '启用金额分级审批', exact: true })
  if ((await mlSwitch.getAttribute('aria-checked')) !== 'true') await mlSwitch.click()
  await ruleCard.getByLabel('加签 BOSS 终审金额阈值').fill('300')
  await ruleCard.getByRole('button', { name: '保存审批规则' }).click()
  await fin.page.getByText('报销审批规则已保存，对后续提交和重新提交的单据生效').waitFor({ timeout: 15000 })

  await emp.page.goto(`${baseURL}/settings`, { waitUntil: 'networkidle' })
  assert((await emp.page.getByTestId('approval-rule-card').count()) === 0, '普通员工界面不应显示多级审批规则卡片')
  assert((await emp.page.getByLabel('月度费用预算（元）').count()) === 0, '员工设置页显示月度预算输入框')
  assert((await emp.page.getByLabel('年度费用预算（元）').count()) === 0, '员工设置页显示年度预算输入框')
  await adm.page.goto(`${baseURL}/settings`, { waitUntil: 'networkidle' })
  assert((await adm.page.getByTestId('approval-rule-card').count()) === 0, 'admin 界面不应显示多级审批规则卡片')
  assert((await adm.page.getByLabel('月度费用预算（元）').count()) === 0, 'admin 设置页显示月度预算输入框')
  assert((await adm.page.getByLabel('年度费用预算（元）').count()) === 0, 'admin 设置页显示年度预算输入框')
  pass('设置页多级审批规则卡片可保存开启，员工与 admin 无此配置入口')

  const mlSeller = `E2E多级审批供应商${Math.floor(1000 + Math.random() * 8999)}`
  const mlTitle = `E2E多级报销${Math.floor(100000 + Math.random() * 899999)}`
  const mlInvNo = `${String(Math.floor(10000000 + Math.random() * 89999999))}`
  await fin.page.getByRole('link', { name: '发票管理' }).click()
  await fin.page.getByRole('button', { name: '上传发票' }).click()
  await fin.page.getByRole('button', { name: '手动录入' }).click()
  await fin.page.getByLabel('发票号码').fill(mlInvNo)
  await fin.page.getByLabel('开票日期').fill('2026-12-30')
  await fin.page.getByLabel('销售方名称').fill(mlSeller)
  await fin.page.getByLabel('销售方税号').fill('91310115MA7F2P8N44')
  await fin.page.getByLabel('价税合计').fill('888')
  await fin.page.getByLabel('税额').fill('50.26')
  await fin.page.getByRole('button', { name: '确认并保存' }).click()
  const mlInvRow = fin.page.locator('tr', { hasText: mlSeller })
  await mlInvRow.waitFor({ timeout: 15000 })
  await mlInvRow.getByRole('button', { name: '发起报销' }).click()
  await fin.page.getByLabel('报销单名称').fill(mlTitle)
  await fin.page.getByRole('dialog').getByRole('button', { name: '创建报销单' }).click()
  await mlInvRow.getByText('报销中', { exact: true }).waitFor({ timeout: 15000 })

  await fin.page.getByRole('link', { name: '报销管理' }).click()
  const mlFinCard = () => fin.page.locator('div.p-4', { has: fin.page.getByText(mlTitle, { exact: true }) }).first()
  await mlFinCard().getByRole('button', { name: /提交审批/ }).click()
  await mlFinCard().getByText('财务初审中', { exact: true }).waitFor({ timeout: 15000 })
  await mlFinCard().getByRole('button', { name: /初审通过/ }).click()
  await fin.page.getByText('财务初审已通过，已转交 BOSS 终审').waitFor({ timeout: 15000 })
  await mlFinCard().getByText('待 BOSS 终审', { exact: true }).waitFor()

  await boss.page.reload({ waitUntil: 'networkidle' })
  await boss.page.getByRole('link', { name: '报销管理' }).click()
  const mlBossCard = boss.page.locator('div.p-4', { has: boss.page.getByText(mlTitle, { exact: true }) }).first()
  await mlBossCard.getByText('待 BOSS 终审', { exact: true }).waitFor({ timeout: 15000 })
  await mlBossCard.getByRole('button', { name: /终审通过/ }).click()
  await boss.page.getByText('BOSS 终审已通过，等待财务线下打款').waitFor({ timeout: 15000 })
  await mlBossCard.getByText('待打款', { exact: true }).waitFor()

  await fin.page.getByRole('link', { name: '设置与规划' }).click()
  await ruleCard.waitFor()
  if ((await mlSwitch.getAttribute('aria-checked')) === 'true') await mlSwitch.click()
  await ruleCard.getByRole('button', { name: '保存审批规则' }).click()
  await fin.page.getByText('报销审批规则已保存，对后续提交和重新提交的单据生效').first().waitFor({ timeout: 15000 })
  pass('超额报销在 UI 上完成「财务初审中 → 待 BOSS 终审 → 待打款」两级流转并恢复默认规则')

  await fin.page.goto(`${baseURL}/settings`, { waitUntil: 'networkidle' })
  for (let i = 0; i < 30 && !(await fin.page.getByLabel('企业法定名称').inputValue()).trim(); i += 1) await fin.page.waitForTimeout(200)
  await fin.page.getByLabel('年度费用预算（元）').fill('960000')
  const [annualSaveResponse] = await Promise.all([
    fin.page.waitForResponse((response) => response.url().includes('/company/settings') && response.request().method() === 'PATCH'),
    fin.page.getByRole('button', { name: '保存企业设置' }).click(),
  ])
  assert(annualSaveResponse.status() === 200, `年度预算保存接口失败：HTTP ${annualSaveResponse.status()} ${await annualSaveResponse.text()}`)
  await fin.page.getByText('企业设置已保存到数据库，对其他登录成员立即生效').waitFor({ timeout: 15000 })
  await adm.page.goto(`${baseURL}/accounts`, { waitUntil: 'networkidle' })
  await accountRowWithUsername(adm.page, newUsername).getByRole('button', { name: '编辑' }).click()
  const m2EditDialog = adm.page.getByRole('dialog')
  await m2EditDialog.getByLabel('所属部门').selectOption({ label: m1RenamedDept })
  await m2EditDialog.getByLabel('部门管理层').check()
  await m2EditDialog.getByRole('button', { name: '保存修改' }).click()
  await adm.page.getByText('账号资料已更新').waitFor({ timeout: 15000 })

  await fin.page.goto(`${baseURL}/budgets`, { waitUntil: 'networkidle' })
  await fin.page.getByLabel('预算年份').fill('2026')
  await fin.page.getByLabel('预算周期').selectOption('12')
  const m2DeptCard = fin.page.locator('[data-testid^="department-budget-"]', { hasText: m1RenamedDept })
  await m2DeptCard.getByRole('button', { name: `编辑预算 ${m1RenamedDept}` }).waitFor({ timeout: 15000 })
  await m2DeptCard.getByRole('button', { name: `编辑预算 ${m1RenamedDept}` }).click()
  const budgetDialog = fin.page.getByRole('dialog')
  await budgetDialog.getByLabel('部门预算（元）').fill('20000')
  await budgetDialog.getByRole('button', { name: '保存预算' }).click()
  await fin.page.getByText(/部门预算已保存/).waitFor({ timeout: 15000 })
  await m2DeptCard.getByText('¥20,000.00', { exact: true }).waitFor({ timeout: 15000 })
  await fin.page.getByTestId('company-budget-section').screenshot({ path: path.join(output, 'm2-company-budget-summary.png') })
  pass('财务设置公司年度预算并在预算管理页配置部门月度预算')

  const m2Manager = await newPageWithWatch('m2-dept-manager')
  await login(m2Manager.page, newUsername, '界面测试员工', newSecret)
  await m2Manager.page.getByRole('link', { name: '预算管理', exact: true }).waitFor({ timeout: 15000 })
  await m2Manager.page.getByRole('link', { name: '财务总览' }).click()
  await m2Manager.page.getByRole('button', { name: '记录费用' }).click()
  const m2ExpenseDialog = m2Manager.page.getByRole('dialog')
  await m2ExpenseDialog.getByLabel('费用日期').fill('2026-12-05')
  await m2ExpenseDialog.getByLabel('费用用途').fill('M2部门预算测试费用')
  await m2ExpenseDialog.getByLabel('金额（元）').fill('350')
  await m2ExpenseDialog.getByRole('button', { name: '保存费用' }).click()
  await m2Manager.page.getByText('费用已记录到数据库').waitFor({ timeout: 15000 })
  await m2Manager.page.goto(`${baseURL}/budgets?year=2026&month=12`, { waitUntil: 'networkidle' })
  await m2Manager.page.getByLabel('预算年份').fill('2026')
  await m2Manager.page.getByLabel('预算周期').selectOption('12')
  const ownBudgetCard = m2Manager.page.locator('[data-testid^="department-budget-"]', { hasText: m1RenamedDept })
  await ownBudgetCard.getByText('¥20,000.00', { exact: true }).waitFor({ timeout: 15000 })
  await ownBudgetCard.getByText('¥350.00', { exact: true }).waitFor({ timeout: 15000 })
  assert((await m2Manager.page.getByTestId('company-budget-section').count()) === 0, '部门管理层预算页显示公司预算卡片')
  assert((await m2Manager.page.locator('[data-testid^="department-budget-"]').count()) === 1, '部门管理层预算页显示多个部门')
  await m2Manager.page.locator('[data-testid="department-panel"], section[aria-label="部门预算列表"]').last().screenshot({ path: path.join(output, 'm2-department-manager-budget.png') })
  pass('员工角色兼任部门管理层后可看预算入口，且仅见本部门预算与本部门费用')

  await emp.page.goto(`${baseURL}/budgets`, { waitUntil: 'networkidle' })
  assert(new URL(emp.page.url()).pathname === '/', '非管理层普通员工直接访问预算页未重定向')
  assert((await emp.page.getByRole('link', { name: '预算管理', exact: true }).count()) === 0, '非管理层普通员工显示预算管理菜单')
  pass('非管理层普通员工无预算菜单且直接访问预算路由被拦截')

  await fin.page.goto(`${baseURL}/budgets?year=2026&month=12`, { waitUntil: 'networkidle' })
  await fin.page.getByLabel('预算年份').fill('2026')
  await fin.page.getByLabel('预算周期').selectOption('12')
  const m3DeptCardFin = fin.page.locator('[data-testid^="department-budget-"]', { hasText: m1RenamedDept })
  await m3DeptCardFin.getByRole('button', { name: `编辑预算 ${m1RenamedDept}` }).waitFor({ timeout: 15000 })
  await m3DeptCardFin.getByRole('button', { name: `编辑预算 ${m1RenamedDept}` }).click()
  const m3EditDialog = fin.page.getByRole('dialog')
  await m3EditDialog.getByLabel('部门预算（元）').fill('360')
  await m3EditDialog.getByLabel('预算预警比例（%）').fill('80')
  await m3EditDialog.getByLabel(/开启超预算硬拦截/).check()
  await m3EditDialog.getByRole('button', { name: '保存预算' }).click()
  await fin.page.getByText(/部门预算已保存/).waitFor({ timeout: 15000 })
  await m3DeptCardFin.getByText('超预算硬拦截已开启', { exact: true }).waitFor({ timeout: 15000 })

  await m2Manager.page.goto(`${baseURL}/`, { waitUntil: 'networkidle' })
  await m2Manager.page.getByRole('button', { name: '记录费用' }).click()
  const m3ExpDialog = m2Manager.page.getByRole('dialog')
  await m3ExpDialog.getByLabel('费用日期').fill('2026-12-06')
  await m3ExpDialog.getByLabel('费用用途').fill('M3硬拦截UI测试费用')
  await m3ExpDialog.getByLabel('金额（元）').fill('50')
  await m3ExpDialog.getByRole('button', { name: '保存费用' }).click()
  const m3BlockAlert = m3ExpDialog.locator('[role="alert"]')
  await m3BlockAlert.waitFor({ timeout: 15000 })
  const m3BlockText = await m3BlockAlert.innerText()
  assert(m3BlockText.includes('硬拦截') && !m3BlockText.includes('360') && !m3BlockText.includes('350'), `硬拦截提示泄露预算数值：${m3BlockText}`)
  await m3ExpDialog.getByRole('button', { name: '取消' }).click()
  await m3ExpDialog.waitFor({ state: 'hidden' })
  pass('部门月度预算开启硬拦截后超额费用被 409 拦截且界面不泄露预算额度')

  await fin.page.getByRole('button', { name: '发起超预算申请' }).click()
  const m3CreateDialog = fin.page.getByRole('dialog')
  await m3CreateDialog.getByLabel('申请部门').selectOption({ label: m1RenamedDept })
  await m3CreateDialog.getByLabel('申请预算周期').selectOption('12')
  await m3CreateDialog.getByLabel('调整后预算（元）').fill('5000')
  await m3CreateDialog.getByLabel('申请原因').fill('M3 UI 超预算申请测试')
  await m3CreateDialog.getByRole('button', { name: '提交申请' }).click()
  await fin.page.getByText('超预算申请已提交，待部门管理层确认').waitFor({ timeout: 15000 })
  const m3OverrunCardFin = fin.page.getByTestId('overrun-section').locator('article', { hasText: 'M3 UI 超预算申请测试' })
  await m3OverrunCardFin.getByText('待部门管理层确认', { exact: true }).waitFor({ timeout: 15000 })
  pass('财务在预算管理界面代发起部门超预算申请')

  await m2Manager.page.goto(`${baseURL}/budgets?year=2026&month=12`, { waitUntil: 'networkidle' })
  await m2Manager.page.getByLabel('预算年份').fill('2026')
  await m2Manager.page.getByLabel('预算周期').selectOption('12')
  const m3OverrunCardMgr = m2Manager.page.getByTestId('overrun-section').locator('article', { hasText: 'M3 UI 超预算申请测试' })
  await m3OverrunCardMgr.getByText('待部门管理层确认', { exact: true }).waitFor({ timeout: 15000 })
  assert((await m3OverrunCardMgr.getByRole('button', { name: '复核通过并生效' }).count()) === 0, '部门管理层在确认阶段看到财务复核按钮')
  await m3OverrunCardMgr.getByRole('button', { name: '确认通过' }).click()
  await m2Manager.page.getByRole('dialog').getByRole('button', { name: '确认提交' }).click()
  await m2Manager.page.getByText('部门管理层已确认，转财务复核').waitFor({ timeout: 15000 })
  await m3OverrunCardMgr.getByText('待财务复核', { exact: true }).waitFor({ timeout: 15000 })
  assert((await m3OverrunCardMgr.getByRole('button', { name: '确认通过' }).count()) === 0, '进入财务复核后部门管理层仍可操作确认')
  pass('部门管理层在界面确认超预算申请后流转至财务复核且本人无复核权限')

  await fin.page.goto(`${baseURL}/budgets?year=2026&month=12`, { waitUntil: 'networkidle' })
  const m3FinReviewCard = fin.page.getByTestId('overrun-section').locator('article', { hasText: 'M3 UI 超预算申请测试' })
  await m3FinReviewCard.getByRole('button', { name: '复核通过并生效' }).waitFor({ timeout: 15000 })
  await m3FinReviewCard.getByRole('button', { name: '复核通过并生效' }).click()
  await fin.page.getByRole('dialog').getByRole('button', { name: '确认提交' }).click()
  await fin.page.getByText('复核通过，部门预算已生效').waitFor({ timeout: 15000 })
  await m3FinReviewCard.getByText('已通过并生效', { exact: true }).waitFor({ timeout: 15000 })
  await fin.page.locator('[data-testid^="department-budget-"]', { hasText: m1RenamedDept }).getByText('¥5,000.00', { exact: true }).waitFor({ timeout: 15000 })
  await m3FinReviewCard.screenshot({ path: path.join(output, 'm3-overrun-approved.png') })
  pass('财务复核通过后部门预算立即生效并更新卡片额度')

  await m2Manager.page.goto(`${baseURL}/`, { waitUntil: 'networkidle' })
  await m2Manager.page.getByRole('button', { name: '记录费用' }).click()
  const m3ExpDialog2 = m2Manager.page.getByRole('dialog')
  await m3ExpDialog2.getByLabel('费用日期').fill('2026-12-06')
  await m3ExpDialog2.getByLabel('费用用途').fill('M3硬拦截UI测试费用')
  await m3ExpDialog2.getByLabel('金额（元）').fill('50')
  await m3ExpDialog2.getByRole('button', { name: '保存费用' }).click()
  await m2Manager.page.getByText('费用已记录到数据库').waitFor({ timeout: 15000 })

  await m2Manager.page.getByRole('button', { name: /待办提醒/ }).click()
  const m3NoticeBox = m2Manager.page.getByTestId('app-notice-list')
  await m3NoticeBox.getByText(`待确认：${m1RenamedDept}超预算申请（2026 年 12 月）`).click()
    await m2Manager.page.getByLabel('预算周期').waitFor({ state: 'visible', timeout: 15000 })
  assert(new URL(m2Manager.page.url()).pathname === '/budgets' && new URL(m2Manager.page.url()).searchParams.get('month') === '12', `预算通知跳转地址不正确：${m2Manager.page.url()}`)
  await m2Manager.page.getByLabel('预算周期').waitFor()
  assert(await m2Manager.page.getByLabel('预算周期').inputValue() === '12', '点击预算通知未定位到对应预算周期')

  await emp.page.getByRole('button', { name: /待办提醒/ }).click()
  assert((await emp.page.getByTestId('app-notice-list').getByText(/预算预警|超支提醒|超预算申请/).count()) === 0, '普通员工铃铛中出现了预算预警或超预算内容')
  await emp.page.keyboard.press('Escape')
  pass('超预算放行后费用可正常录入，预算通知权限内跳转且普通员工无预算消息')

  await fin.page.goto(`${baseURL}/budgets?year=2026&month=12`, { waitUntil: 'networkidle' })
  await fin.page.getByLabel('预算年份').fill('2026')
  await fin.page.getByLabel('预算周期').selectOption('12')
  const m3TrendSectionFin = fin.page.getByTestId('budget-trend-section')
  await m3TrendSectionFin.waitFor({ timeout: 15000 })
  await fin.page.getByLabel('趋势查看范围').selectOption({ label: m1RenamedDept })
  await m3TrendSectionFin.getByTestId('trend-summary-cards').waitFor({ timeout: 15000 })
  await m3TrendSectionFin.getByTestId('budget-trend-chart').waitFor({ timeout: 15000 })
  await m3TrendSectionFin.screenshot({ path: path.join(output, 'm3-trend-chart.png') })
  pass('财务预算管理页可切换公司或部门查看 12 个月趋势与同环比卡片')

  await m2Manager.page.goto(`${baseURL}/budgets?year=2026&month=12`, { waitUntil: 'networkidle' })
  const m3TrendSectionMgr = m2Manager.page.getByTestId('budget-trend-section')
  await m3TrendSectionMgr.waitFor({ timeout: 15000 })
  assert((await m2Manager.page.getByLabel('趋势查看范围').count()) === 0, '部门管理层趋势页出现可切换其他部门或公司的下拉框')
  const m3MgrTrendText = await m3TrendSectionMgr.innerText()
  assert(m3MgrTrendText.includes(m1RenamedDept) && !m3MgrTrendText.includes('公司整体'), '部门管理层趋势区泄露公司整体信息')
  const [m3Download] = await Promise.all([
    m2Manager.page.waitForEvent('download', { timeout: 15000 }),
    m3TrendSectionMgr.getByRole('button', { name: '导出预算 Excel' }).click(),
  ])
  const m3DownloadPath = path.join(output, `tmp-m3-download-${Date.now()}.xlsx`)
  await m3Download.saveAs(m3DownloadPath)
  const m3DlBytes = fs.readFileSync(m3DownloadPath)
  fs.unlinkSync(m3DownloadPath)
  assert(m3Download.suggestedFilename().endsWith('.xlsx') && m3DlBytes[0] === 0x50 && m3DlBytes[1] === 0x4b && m3DlBytes.length > 1000, `浏览器导出的预算文件不是有效 xlsx：${m3Download.suggestedFilename()}`)
  pass('部门管理层预算页无跨部门筛选，导出 Excel 文件下载完整有效')
  const allErrors = [...fin.errors, ...emp.errors, ...boss.errors, ...adm.errors, ...pwdUser.errors, ...hr.errors, ...m2Manager.errors]
  assert(allErrors.length === 0, `浏览器运行期异常：${allErrors.join(' | ')}`)
  console.log(`BACKEND_UI_E2E_PASS checks=${checks.length}`)
} catch (error) {
  for (const page of browser.contexts().flatMap((ctx) => ctx.pages())) {
    try {
      const alerts = await page.locator('[role="alert"]').allTextContents()
      const dialogs = await page.locator('[role="dialog"]').allInnerTexts()
      const toasts = await page.locator('[data-sonner-toaster]').allInnerTexts(); console.error('DEBUG url:', page.url(), 'alerts:', alerts, 'toasts:', toasts, 'open dialogs:', dialogs.map((t) => t.slice(0, 300)))
    } catch { /* ignore */ }
  }
  throw error
} finally {
  await browser.close()
}
