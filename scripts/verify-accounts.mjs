console.error('此脚本仅针对旧版 localStorage 与 123456 演示账号原型，已停用；前端现已连接 PostgreSQL 后端。请运行 npm run test:e2e 或参阅 MANUAL_TEST_GUIDE.md。')
process.exit(1)
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:4174'
const output = path.join(process.cwd(), 'verification')
await mkdir(output, { recursive: true })

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-dev-shm-usage'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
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
async function login(username, password, name) {
  await page.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  await page.getByLabel('登录账号').fill(username)
  await page.getByLabel('登录密码').fill(password)
  await page.getByRole('button', { name: '登录工作空间' }).click()
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
  await page.locator('header').getByText(name, { exact: true }).waitFor()
}
async function logout() {
  await page.getByRole('button', { name: /当前用户/ }).click()
  await page.getByRole('menuitem', { name: '退出登录' }).click()
  await page.getByRole('heading', { name: '欢迎回来' }).waitFor()
}
async function openAccounts() {
  await page.getByRole('link', { name: '账号管理', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: '账号管理' }).waitFor()
}
async function createAccount(name, username, role, password) {
  await page.getByRole('button', { name: '新增账号' }).click()
  await page.getByRole('heading', { name: '新增账号' }).waitFor()
  await page.getByLabel('真实姓名').fill(name)
  await page.getByLabel('登录账号').fill(username)
  await page.getByLabel(/账号角色/).selectOption(role)
  await page.getByLabel(/初始密码/).fill(password)
  await page.getByRole('button', { name: '创建账号' }).click()
  await page.getByText(`账号 ${name} 已创建`, { exact: true }).waitFor()
}
function rowByUsername(username) {
  return page.locator('tbody tr').filter({ has: page.locator('td:nth-child(2)', { hasText: username }) }).filter({ hasText: username })
}

try {
  await page.goto(baseURL, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })
  await login('admin', '123456', '开发管理员')
  await page.getByRole('link', { name: '账号管理', exact: true }).waitFor()
  await page.getByRole('link', { name: '报销统计', exact: true }).waitFor()
  await openAccounts()
  assert(await page.getByText('123456', { exact: true }).count() === 0, '账号列表不应展示密码')
  pass('admin 登录显示姓名并拥有账号管理和报销统计入口')

  await createAccount('人事经理甲', 'hr-manager', 'hr', 'hrpass123')
  await createAccount('第二开发员', 'admin-dev2', 'admin', 'adminpass123')
  const adminOptions = await page.evaluate(() => JSON.parse(localStorage.getItem('mingxi-accounts-v1')).length)
  assert(adminOptions === 7, `admin 创建后账号总数应为 7，实际为 ${adminOptions}`)
  await shot('18-account-management-admin')
  pass('admin 可创建人事与新 admin 账号，列表不显示密码')

  await logout()
  await login('boss', '123456', '陈明远')
  await openAccounts()
  const bossUsernames = await page.locator('tbody tr td:nth-child(2)').allTextContents()
  assert(!bossUsernames.includes('admin') && !bossUsernames.includes('admin-dev2'), 'BOSS 不应看到 admin 账号行')
  assert(bossUsernames.includes('hr-manager'), 'BOSS 应看到人事账号')

  await page.getByRole('button', { name: '新增账号' }).click()
  const createRoles = await page.getByLabel(/账号角色/).locator('option').allTextContents()
  assert(JSON.stringify(createRoles) === JSON.stringify(['员工', '财务', '人事']), `BOSS 可创建角色错误：${createRoles.join(',')}`)
  await page.getByLabel('真实姓名').fill('BOSS创建员工')
  await page.getByLabel('登录账号').fill('created-by-boss')
  await page.getByLabel(/初始密码/).fill('initpass123')
  await page.getByRole('button', { name: '创建账号' }).click()
  await page.getByText('账号 BOSS创建员工 已创建', { exact: true }).waitFor()

  let row = rowByUsername('created-by-boss')
  await row.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('编辑账号角色').selectOption('finance')
  await page.getByLabel(/重置密码/).fill('bossreset123')
  await page.getByRole('button', { name: '保存修改' }).click()
  await page.getByText('账号资料已更新', { exact: true }).last().waitFor()

  row = rowByUsername('created-by-boss')
  await row.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('账号状态').selectOption('inactive')
  await page.getByRole('button', { name: '保存修改' }).click()
  await page.getByText('账号资料已更新', { exact: true }).last().waitFor()
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: '账号管理' }).waitFor()
  row = rowByUsername('created-by-boss')
  assert(await row.getByText('已停用', { exact: true }).isVisible(), '停用状态刷新后未保留')

  await logout()
  await page.getByLabel('登录账号').fill('created-by-boss')
  await page.getByLabel('登录密码').fill('bossreset123')
  await page.getByRole('button', { name: '登录工作空间' }).click()
  await page.getByRole('alert').filter({ hasText: '该账号已停用' }).waitFor()
  pass('BOSS 只能管理指定角色，可改角色、重置密码和停用账号，停用后无法登录')

  await login('hr', '123456', '顾清岚')
  await page.getByRole('link', { name: '账号管理', exact: true }).waitFor()
  assert(await page.getByRole('link', { name: '报销统计', exact: true }).count() === 0, '人事不应看到报销统计')
  await openAccounts()
  const hrUsernames = await page.locator('tbody tr td:nth-child(2)').allTextContents()
  assert(!hrUsernames.includes('boss') && !hrUsernames.includes('finance') && !hrUsernames.includes('admin'), `人事看到越权账号：${hrUsernames.join(',')}`)
  await createAccount('人事新建员工', 'hr-created', 'employee', 'hrcreated123')
  row = rowByUsername('hr-created')
  await row.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('真实姓名').fill('人事维护的新员工')
  await page.getByLabel(/重置密码/).fill('hrnewpass123')
  await page.getByRole('button', { name: '保存修改' }).click()
  await page.getByText('账号资料已更新', { exact: true }).last().waitFor()
  pass('人事只能看到和维护员工账号，不能进入报销统计')
  await logout()

  await login('finance', '123456', '周予安')
  assert(await page.getByRole('link', { name: '账号管理', exact: true }).count() === 0, '财务不应看到账号管理入口')
  await page.goto(`${baseURL}/accounts`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
  assert(!page.url().includes('/accounts'), '财务直接访问账号管理路由未拦截')
  pass('财务无账号管理权限且直接路由被拦截')
  await logout()

  await login('admin-dev2', 'adminpass123', '第二开发员')
  await page.getByRole('link', { name: '报销统计', exact: true }).waitFor()
  await page.getByRole('link', { name: /报销管理/ }).click()
  await page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  await page.getByRole('button', { name: '通过审批' }).click()
  await page.getByRole('button', { name: '登记已打款' }).waitFor()
  pass('新建 admin 同样拥有审批和打款登记权限')

  await openAccounts()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.waitForTimeout(200)
  assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), '375px 账号管理页面存在横向溢出')
  await shot('19-account-management-mobile')
  await page.getByRole('button', { name: '编辑' }).first().click()
  await page.getByRole('heading', { name: '编辑账号' }).waitFor()
  await page.keyboard.press('Escape')
  pass('375px 账号管理无页面级横向溢出且可直接编辑')

  console.log(`CONSOLE_ERRORS ${JSON.stringify(consoleErrors)}`)
  console.log(`BAD_RESPONSES ${JSON.stringify(badResponses)}`)
  console.log(`CHECKS ${checks.length}`)
  if (consoleErrors.length || badResponses.length) process.exitCode = 2
} catch (error) {
  console.error(error)
  await shot('accounts-error-state', false).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
