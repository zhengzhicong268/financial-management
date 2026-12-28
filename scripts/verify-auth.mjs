console.error('此脚本仅针对旧版 localStorage 与 123456 演示账号原型，已停用；前端现已连接 PostgreSQL 后端。请运行 npm run test:e2e 或参阅 MANUAL_TEST_GUIDE.md。')
process.exit(1)
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:4173'
const output = path.join(process.cwd(), 'verification')
await mkdir(output, { recursive: true })

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-dev-shm-usage'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
const page = await context.newPage()
const consoleErrors = []
const badResponses = []
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(`console: ${message.text()}`) })
page.on('response', (response) => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`) })
page.on('requestfailed', (request) => consoleErrors.push(`requestfailed: ${request.url()} ${request.failure()?.errorText}`))

const checks = []
function pass(name) { checks.push(name); console.log(`PASS ${name}`) }
function assert(value, message) { if (!value) throw new Error(message) }
async function shot(name, fullPage = true) { await page.screenshot({ path: path.join(output, `${name}.png`), fullPage }) }
async function expectDashboard(name) {
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
  if (name) await page.locator('header').getByText(name, { exact: true }).waitFor()
}
async function login(username, name) {
  await page.getByLabel('登录账号').fill(username)
  await page.getByLabel('登录密码').fill('123456')
  await page.getByRole('button', { name: '登录工作空间' }).click()
  await expectDashboard(name)
}
async function logout() {
  await page.getByRole('button', { name: /当前用户/ }).click()
  await page.getByRole('menuitem', { name: '退出登录' }).click()
  await page.getByRole('heading', { name: '欢迎回来' }).waitFor()
}
async function statsValues() {
  const cards = await page.locator('main section').first().locator(':scope > div').allTextContents()
  return cards.map((text) => text.replace(/\s+/g, ' ').trim())
}
function assertAmount(cards, label, amount) {
  const card = cards.find((text) => text.startsWith(label))
  assert(card, `未找到统计卡片 ${label}`)
  assert(card.includes(amount), `${label} 金额错误：${card}，应包含 ${amount}`)
}

try {
  await page.goto(baseURL, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: '欢迎回来' }).waitFor()
  assert((await page.title()) === '明晰财务管理', '网页标题未更名')
  await shot('12-login-desktop')
  pass('未登录访问受保护页面时进入明晰财务登录页')

  await page.getByLabel('登录账号').fill('finance')
  await page.getByLabel('登录密码').fill('wrong-password')
  await page.getByRole('button', { name: '登录工作空间' }).click()
  await page.getByRole('alert').filter({ hasText: '账号或密码不正确' }).waitFor()
  pass('错误密码显示明确反馈')

  await login('finance', '周予安')
  await page.getByRole('link', { name: '报销统计', exact: true }).waitFor()
  pass('财务登录显示实际姓名和报销统计入口')

  await page.getByRole('link', { name: '报销统计', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: '报销统计' }).waitFor()
  let cards = await statsValues()
  for (const label of ['待报销', '未报销', '其中：待打款', '已报销', '合计']) assert(cards.some((text) => text.startsWith(label)), `缺少 ${label} 统计`)
  assertAmount(cards, '待报销', '¥5,460.00')
  assertAmount(cards, '未报销', '¥1,280.00')
  assertAmount(cards, '其中：待打款', '¥0.00')
  assertAmount(cards, '已报销', '¥1,246.50')
  assertAmount(cards, '合计', '¥6,706.50')
  await shot('13-reimbursement-stats-finance')
  pass('报销统计五项指标及初始金额正确')

  await page.getByRole('link', { name: /报销管理/ }).click()
  await page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  await page.getByRole('button', { name: '通过审批' }).click()
  await page.getByRole('button', { name: '登记已打款' }).click()
  await page.getByRole('heading', { name: '登记线下打款结果' }).waitFor()
  const confirmButton = page.getByRole('button', { name: '确认线下已打款' })
  assert(await confirmButton.isDisabled(), '未确认实际转账时，登记按钮应禁用')
  await page.getByLabel('实际转账日期').fill('2026-12-29')
  await page.getByLabel('银行流水号（选填）').fill('TEST-BANK-20261229-001')
  await page.waitForTimeout(250)
  await shot('14-offline-payment-dialog', false)
  await page.locator('input[type=checkbox]').check()
  await confirmButton.click()
  await page.getByText('线下打款结果已登记，报销单已标记为已报销', { exact: true }).waitFor()
  const paidRecord = await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('mingxi-finance-v1'))
    return data.reimbursements.find((item) => item.id === 'r-demo-2')
  })
  assert(paidRecord.status === '已报销', '打款登记后状态未更新')
  assert(paidRecord.payment?.transactionReference === 'TEST-BANK-20261229-001', '银行流水号未保存')
  assert(paidRecord.payment?.confirmedBy === '周予安', '打款登记人未保存')
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  assert(await page.evaluate(() => JSON.parse(localStorage.getItem('mingxi-finance-v1')).reimbursements.find((item) => item.id === 'r-demo-2').status === '已报销'), '刷新后打款状态未保留')
  pass('财务线下打款登记、操作人、流水号及刷新持久化正确')

  await page.getByRole('link', { name: '报销统计', exact: true }).click()
  cards = await statsValues()
  assertAmount(cards, '待报销', '¥0.00')
  assertAmount(cards, '已报销', '¥6,706.50')
  assertAmount(cards, '合计', '¥6,706.50')
  pass('打款后待报销、已报销和合计同步更新')
  await logout()

  await login('employee', '林知夏')
  assert(await page.getByRole('link', { name: '报销统计', exact: true }).count() === 0, '员工不应看到报销统计')
  await page.goto(`${baseURL}/reimbursement-stats`, { waitUntil: 'networkidle' })
  await expectDashboard('林知夏')
  assert(!page.url().includes('reimbursement-stats'), '员工直接访问统计路由未被拦截')
  await page.getByRole('link', { name: /报销管理/ }).click()
  await page.getByRole('button', { name: '新建报销单' }).click()
  const claimant = page.getByLabel(/报销人/)
  assert(await claimant.inputValue() === '林知夏', '报销人未使用当前登录人')
  assert(await claimant.isEditable() === false, '报销人不应被手动冒名修改')
  await page.getByLabel('报销单名称').fill('员工12月办公用品报销')
  await page.locator('input[type=checkbox]').first().check()
  await page.getByRole('button', { name: '创建报销单' }).click()
  await page.getByRole('button', { name: '提交审批' }).click()
  await page.getByText('审批中', { exact: true }).first().waitFor()
  pass('员工无统计权限，可按实际登录姓名创建并提交报销')
  await logout()

  await login('boss', '陈明远')
  await page.getByRole('link', { name: '报销统计', exact: true }).waitFor()
  await page.getByRole('link', { name: /报销管理/ }).click()
  await page.getByRole('button', { name: '通过审批' }).click()
  await page.getByText('待打款', { exact: true }).first().waitFor()
  assert(await page.getByRole('button', { name: '登记已打款' }).count() === 0, 'BOSS 不应执行财务打款登记')
  await page.getByRole('button', { name: '查看详情' }).first().click()
  await page.getByText('审批已完成，需由财务在线下银行付款后登记结果。', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: '报销统计', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: '报销统计' }).waitFor()
  cards = await statsValues()
  assertAmount(cards, '待报销', '¥1,280.00')
  assertAmount(cards, '其中：待打款', '¥1,280.00')
  assertAmount(cards, '合计', '¥7,986.50')
  pass('BOSS 可审批和看统计，但不能登记打款')
  await logout()

  await login('finance', '周予安')
  await page.getByRole('link', { name: /报销管理/ }).click()
  await page.getByRole('button', { name: '登记已打款' }).click()
  await page.getByLabel('实际转账日期').fill('2026-12-29')
  await page.getByLabel('银行流水号（选填）').fill('TEST-BANK-20261229-002')
  await page.locator('input[type=checkbox]').check()
  await page.getByRole('button', { name: '确认线下已打款' }).click()
  await page.getByRole('link', { name: '报销统计', exact: true }).click()
  cards = await statsValues()
  assertAmount(cards, '待报销', '¥0.00')
  assertAmount(cards, '未报销', '¥0.00')
  assertAmount(cards, '已报销', '¥7,986.50')
  assertAmount(cards, '合计', '¥7,986.50')
  pass('完整跨角色流程后全部统计口径一致')

  await logout()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(baseURL, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: '欢迎回来' }).waitFor()
  assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), '375px 登录页存在横向溢出')
  await shot('15-login-mobile')
  await login('finance', null)
  await page.locator('header').getByText('周予安', { exact: true }).waitFor()
  assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), '375px 财务总览存在横向溢出')
  await shot('16-finance-dashboard-mobile')
  await page.getByRole('button', { name: '打开导航' }).click()
  await page.getByRole('link', { name: '报销统计', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: '报销统计' }).waitFor()
  await page.waitForTimeout(300)
  assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), '375px 报销统计存在横向溢出')
  await shot('17-reimbursement-stats-mobile')
  pass('375px 登录、用户姓名、财务工作区和报销统计无横向溢出')

  console.log(`CONSOLE_ERRORS ${JSON.stringify(consoleErrors)}`)
  console.log(`BAD_RESPONSES ${JSON.stringify(badResponses)}`)
  console.log(`CHECKS ${checks.length}`)
  if (consoleErrors.length || badResponses.length) process.exitCode = 2
} catch (error) {
  console.error(error)
  await shot('auth-error-state', false).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
