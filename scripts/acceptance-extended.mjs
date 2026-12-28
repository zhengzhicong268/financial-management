console.error('此脚本仅针对旧版 localStorage 与 123456 演示账号原型，已停用；前端现已连接 PostgreSQL 后端。请运行 npm run test:e2e 或参阅 MANUAL_TEST_GUIDE.md。')
process.exit(1)
import { chromium } from 'playwright'
import { execSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:4173'
const root = process.cwd()
const output = path.join(root, 'verification')
await mkdir(output, { recursive: true })

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--disable-dev-shm-usage'],
})

const results = []
const consoleErrors = []
const badResponses = []
let assertionCount = 0

function assert(condition, message) {
  assertionCount += 1
  if (!condition) throw new Error(message)
}

function money(value) {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', minimumFractionDigits: 2 }).format(value || 0)
}

function attachDiagnostics(page, label) {
  page.on('pageerror', (error) => consoleErrors.push(`${label}: pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (!text.startsWith('Warning: Parameter not found:')) consoleErrors.push(`${label}: ${text}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${label}: ${response.status()} ${response.url()}`)
  })
}

async function newPage(label, viewport = { width: 1440, height: 1000 }) {
  const context = await browser.newContext({ viewport, acceptDownloads: true })
  const page = await context.newPage()
  attachDiagnostics(page, label)
  return { context, page }
}

async function login(page, username, password = '123456') {
  await page.goto(`${baseURL}/login`, { waitUntil: 'networkidle' })
  await page.getByLabel('登录账号').fill(username)
  await page.getByLabel('登录密码').fill(password)
  await page.getByRole('button', { name: '登录工作空间' }).click()
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
}

async function logout(page) {
  await page.getByRole('button', { name: /当前用户/ }).click()
  await page.getByRole('menuitem', { name: '退出登录' }).click()
  await page.getByRole('heading', { name: '欢迎回来' }).waitFor()
}

async function data(page) {
  await page.waitForTimeout(60)
  return page.evaluate(() => JSON.parse(localStorage.getItem('mingxi-finance-v1')))
}

async function accountsData(page) {
  await page.waitForTimeout(60)
  return page.evaluate(() => JSON.parse(localStorage.getItem('mingxi-accounts-v1')))
}

async function createExpense(page, title, amount) {
  await page.goto(`${baseURL}/expenses`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: '费用记录' }).waitFor()
  await page.getByRole('button', { name: '记录费用', exact: true }).click()
  await page.getByLabel('费用用途').fill(title)
  await page.getByLabel('金额（元）').fill(String(amount))
  await page.getByRole('button', { name: '保存费用' }).click()
  await page.getByText('费用已记录', { exact: true }).last().waitFor()
}

async function createReimbursementFor(page, expenseTitle, reimbursementTitle) {
  await page.goto(`${baseURL}/reimbursements`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '新建报销单' }).click()
  await page.getByRole('heading', { name: '新建报销单' }).waitFor()
  await page.getByLabel('报销单名称').fill(reimbursementTitle)
  await page.locator('label').filter({ hasText: expenseTitle }).locator('input[type=checkbox]').check()
  await page.getByRole('button', { name: '创建报销单' }).click()
  await page.getByText('报销单已创建，可提交审批', { exact: true }).last().waitFor()
}

async function findReimbursementRow(page, title) {
  await page.goto(`${baseURL}/reimbursements`, { waitUntil: 'networkidle' })
  await page.getByLabel('搜索报销单').fill(title)
  return page.locator('section').filter({ hasText: title }).last()
}

async function statCards(page) {
  const cards = await page.locator('main section').first().locator(':scope > div').allTextContents()
  return cards.map((text) => text.replace(/\s+/g, ' ').trim())
}

function assertMetric(cards, label, amount) {
  const card = cards.find((item) => item.startsWith(label))
  assert(card && card.includes(money(amount)), `${label} 统计金额不符：${card || '未找到'}，预期 ${money(amount)}`)
}

function expectedStats(d, month) {
  const expenses = d.expenses.filter((item) => item.date.startsWith(month))
  const reimbursements = d.reimbursements.filter((item) => item.submitDate.startsWith(month))
  const amountOf = (items) => items.reduce((sum, item) => sum + item.expenseIds.reduce((inner, id) => inner + (d.expenses.find((expense) => expense.id === id)?.amount || 0), 0), 0)
  const pending = reimbursements.filter((item) => ['审批中', '待打款'].includes(item.status))
  const unreimbursed = expenses.filter((item) => !item.reimbursementId)
  const awaiting = reimbursements.filter((item) => item.status === '待打款')
  const paid = reimbursements.filter((item) => item.status === '已报销')
  return {
    待报销: amountOf(pending),
    未报销: unreimbursed.reduce((sum, item) => sum + item.amount, 0),
    '其中：待打款': amountOf(awaiting),
    已报销: amountOf(paid),
    合计: amountOf(reimbursements),
  }
}

async function run(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  const started = Date.now()
  try {
    await fn()
    results.push({ name, status: 'passed', durationMs: Date.now() - started })
    console.log(`PASS ${name}`)
  } catch (error) {
    results.push({ name, status: 'failed', message: error.message, durationMs: Date.now() - started })
    console.error(`FAIL ${name}: ${error.message}`)
  }
}

await run('EX-01 费用金额校验、编辑、搜索和删除', async () => {
  const { context, page } = await newPage('EX-01')
  try {
    await login(page, 'finance')
    await createExpense(page, 'TEST-费用CRUD', 88.5)
    let current = await data(page)
    const created = current.expenses.find((item) => item.title === 'TEST-费用CRUD')
    assert(created && created.amount === 88.5, '有效费用未保存')

    await page.getByLabel('搜索费用').fill('TEST-费用CRUD')
    await page.getByLabel(`编辑 ${'TEST-费用CRUD'}`).click()
    await page.getByLabel('金额（元）').fill('99.20')
    await page.getByRole('button', { name: '保存修改' }).click()
    current = await data(page)
    assert(current.expenses.find((item) => item.id === created.id)?.amount === 99.2, '费用编辑金额未更新')
    await page.getByText('¥99.20', { exact: true }).first().waitFor()

    await page.getByLabel('删除 TEST-费用CRUD').click()
    await page.getByRole('button', { name: '确认删除' }).click()
    current = await data(page)
    assert(!current.expenses.some((item) => item.id === created.id), '费用删除未生效')

    await page.getByRole('button', { name: '记录费用', exact: true }).click()
    await page.getByLabel('费用用途').fill('TEST-零金额不应保存')
    await page.getByLabel('金额（元）').fill('0')
    await page.getByRole('button', { name: '保存费用' }).click()
    await page.waitForTimeout(150)
    assert(await page.getByRole('heading', { name: '记录一笔费用' }).isVisible(), '0 元费用不应通过表单保存')
    assert(!(await data(page)).expenses.some((item) => item.title === 'TEST-零金额不应保存'), '0 元费用写入了数据')
  } finally {
    await context.close()
  }
})

await run('EX-02 XML 名称不一致提醒、人工改值、重复与文件限制', async () => {
  const { context, page } = await newPage('EX-02')
  try {
    await login(page, 'finance')
    await page.goto(`${baseURL}/invoices`, { waitUntil: 'networkidle' })
    const xml = path.join(root, 'src/test/fixtures/invoice.xml')
    await page.getByRole('button', { name: '上传发票', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles(xml)
    await page.getByRole('heading', { name: '确认识别结果' }).waitFor()
    await page.getByText('购买方名称与企业设置', { exact: false }).waitFor()
    assert(await page.getByLabel('价税合计（元）').inputValue() === '666.80', 'XML 金额不是 666.80')
    await page.getByLabel('销售方名称').fill('上海测试印刷服务有限公司（人工校正）')
    await page.getByRole('button', { name: '确认并保存' }).click()
    let current = await data(page)
    assert(current.invoices.some((item) => item.sellerName.includes('人工校正') && item.amount === 666.8), '人工校正后的发票未正确保存')

    await page.getByRole('button', { name: '上传发票', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles(xml)
    await page.getByRole('heading', { name: '确认识别结果' }).waitFor()
    await page.getByText('检测到相同发票代码与号码', { exact: false }).waitFor()
    await page.getByRole('button', { name: '确认并保存' }).click()
    current = await data(page)
    assert(current.invoices.filter((item) => item.number === '26110000000000991234').length === 2, '重复测试未产生两张同号记录')
    await page.getByRole('button', { name: /上海测试印刷服务有限公司/ }).last().click()
    await page.getByText('系统中存在相同发票代码与号码，请核对是否重复上传或重复报销。', { exact: true }).waitFor()
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: '上传发票', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles({ name: 'too-large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 1) })
    await page.getByText('单个文件不能超过 10 MB', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '上传发票', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
    await page.getByText('暂支持 PDF、XML、JPG、PNG、WebP 和 BMP 文件', { exact: true }).waitFor()
  } finally {
    await context.close()
  }
})

await run('EX-03 员工驳回、重新整理与再提交全流程', async () => {
  const { context, page } = await newPage('EX-03')
  try {
    await login(page, 'employee')
    await createExpense(page, 'TEST-员工出差打车', 128.6)
    await createReimbursementFor(page, 'TEST-员工出差打车', 'TEST-林知夏差旅报销')
    let row = await findReimbursementRow(page, 'TEST-林知夏差旅报销')
    await row.getByRole('button', { name: '提交审批' }).click()
    row = await findReimbursementRow(page, 'TEST-林知夏差旅报销')
    assert(await row.getByText('审批中', { exact: true }).isVisible(), '员工提交后未进入审批中')
    assert(await row.getByRole('button', { name: '通过审批' }).count() === 0, '员工不应审批自己的报销')
    await logout(page)

    await login(page, 'finance')
    row = await findReimbursementRow(page, 'TEST-林知夏差旅报销')
    await row.getByRole('button', { name: /TEST-林知夏差旅报销/ }).click()
    await page.getByRole('button', { name: '驳回补资料' }).click()
    assert(await page.getByRole('button', { name: '确认驳回' }).isDisabled(), '未填原因时可确认驳回')
    await page.getByLabel(/驳回原因/).fill('TEST-缺少明细，请补充')
    await page.getByRole('button', { name: '确认驳回' }).click()
    let current = await data(page)
    const rejected = current.reimbursements.find((item) => item.title === 'TEST-林知夏差旅报销')
    assert(rejected.status === '已驳回' && rejected.history.some((item) => item.note === 'TEST-缺少明细，请补充'), '驳回原因或状态未保存')
    await logout(page)

    await login(page, 'employee')
    row = await findReimbursementRow(page, 'TEST-林知夏差旅报销')
    await row.getByRole('button', { name: '重新整理' }).click()
    row = await findReimbursementRow(page, 'TEST-林知夏差旅报销')
    await row.getByRole('button', { name: '提交审批' }).click()
    current = await data(page)
    const resubmitted = current.reimbursements.find((item) => item.title === 'TEST-林知夏差旅报销')
    assert(resubmitted.status === '审批中' && resubmitted.history.some((item) => item.status === '待提交'), '重新整理和再次提交失败')
  } finally {
    await context.close()
  }
})

await run('EX-04 驳回后关联发票和费用状态回写', async () => {
  const { context, page } = await newPage('EX-04')
  try {
    await login(page, 'finance')
    await page.goto(`${baseURL}/invoices`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '上传发票', exact: true }).click()
    await page.getByRole('button', { name: '手动录入' }).click()
    await page.getByLabel('发票号码').fill('26110000000000997777')
    await page.getByLabel('开票日期').fill('2026-12-29')
    await page.getByLabel('购买方名称').fill('明晰科技有限公司')
    await page.getByLabel('销售方名称').fill('TEST-人工发票公司')
    await page.getByLabel('价税合计（元）').fill('55.60')
    await page.getByLabel('费用说明').fill('TEST-手工发票费用')
    await page.getByRole('button', { name: '确认并保存' }).click()
    await page.getByLabel('搜索发票').fill('TEST-人工发票公司')
    await page.getByRole('button', { name: '发起报销', exact: true }).first().click()
    await page.getByLabel('报销单名称').fill('TEST-发票状态回写报销')
    await page.getByRole('button', { name: '创建报销单' }).click()
    let row = await findReimbursementRow(page, 'TEST-发票状态回写报销')
    await row.getByRole('button', { name: '提交审批' }).click()
    row = await findReimbursementRow(page, 'TEST-发票状态回写报销')
    await row.getByRole('button', { name: /TEST-发票状态回写报销/ }).click()
    await page.getByRole('button', { name: '驳回补资料' }).click()
    await page.getByLabel(/驳回原因/).fill('TEST-票据需复核')
    await page.getByRole('button', { name: '确认驳回' }).click()
    const current = await data(page)
    const invoice = current.invoices.find((item) => item.number === '26110000000000997777')
    const expense = current.expenses.find((item) => item.invoiceId === invoice.id)
    assert(invoice.status === '未报销' && !invoice.reimbursementId, `驳回后发票状态错误：${invoice.status}`)
    assert(!expense.reimbursementId, '驳回后费用仍关联报销单')
  } finally {
    await context.close()
  }
})

await run('EX-05 报销统计含草稿与驳回、跨月份及 CSV 内容', async () => {
  const { context, page } = await newPage('EX-05')
  try {
    await login(page, 'finance')
    await createExpense(page, 'TEST-统计草稿费用', 73.25)
    await createReimbursementFor(page, 'TEST-统计草稿费用', 'TEST-统计待提交草稿')
    await page.goto(`${baseURL}/reimbursement-stats`, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { level: 1, name: '报销统计' }).waitFor()
    const currentMonth = new Date().toISOString().slice(0, 7)
    let current = await data(page)
    let expected = expectedStats(current, currentMonth)
    let cards = await statCards(page)
    for (const label of Object.keys(expected)) assertMetric(cards, label, expected[label])
    assert(expected.合计 >= 73.25, '合计应包含待提交草稿')

    await page.getByLabel('选择报销统计月份').fill('2026-11')
    await page.waitForTimeout(100)
    expected = expectedStats(current, '2026-11')
    cards = await statCards(page)
    for (const label of Object.keys(expected)) assertMetric(cards, label, expected[label])
    await page.getByLabel('选择报销统计月份').fill(currentMonth)
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出统计' }).click()
    const download = await downloadPromise
    const filePath = await download.path()
    const csv = await readFile(filePath, 'utf8')
    assert(csv.includes('记录类型') && csv.includes('TEST-统计待提交草稿'), '统计 CSV 内容缺少表头或草稿记录')
  } finally {
    await context.close()
  }
})

await run('EX-06 打款过程不发起外部银行网络请求', async () => {
  const { context, page } = await newPage('EX-06')
  const externalRequests = []
  page.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith('http://127.0.0.1') && !url.startsWith('data:') && !url.startsWith('blob:')) externalRequests.push(url)
  })
  try {
    await login(page, 'finance')
    await page.goto(`${baseURL}/reimbursements`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '通过审批' }).click()
    await page.getByRole('button', { name: '登记已打款' }).click()
    await page.getByLabel(/银行流水号/).fill('TEST-NETWORK-001')
    await page.locator('input[type=checkbox]').check()
    await page.getByRole('button', { name: '确认线下已打款' }).click()
    await page.getByText('线下打款结果已登记，报销单已标记为已报销', { exact: true }).waitFor()
    assert(externalRequests.length === 0, `打款过程出现外部请求：${externalRequests.join(', ')}`)
    assert(Boolean((await data(page)).reimbursements.find((item) => item.id === 'r-demo-2').payment), '打款登记结果未持久保存')
  } finally {
    await context.close()
  }
})

await run('EX-07 BOSS 审批后仅查看等待打款状态', async () => {
  const { context, page } = await newPage('EX-07')
  try {
    await login(page, 'boss')
    await page.goto(`${baseURL}/reimbursements`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '通过审批' }).click()
    assert(await page.getByRole('button', { name: '登记已打款' }).count() === 0, 'BOSS 可见打款登记按钮')
    await page.getByRole('button', { name: '查看详情' }).first().click()
    await page.getByText('审批已完成，需由财务在线下银行付款后登记结果。', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
  } finally {
    await context.close()
  }
})

await run('EX-08 admin 多管理员管理与旧密码失效', async () => {
  const { context, page } = await newPage('EX-08')
  try {
    await login(page, 'admin')
    await page.goto(`${baseURL}/accounts`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '新增账号' }).click()
    await page.getByLabel('真实姓名').fill('保护测试管理员')
    await page.getByLabel('登录账号').fill('protect-admin')
    await page.getByLabel(/账号角色/).selectOption('admin')
    await page.getByLabel(/初始密码/).fill('initial-pass-1')
    await page.getByRole('button', { name: '创建账号' }).click()
    const row = page.locator('tbody tr').filter({ hasText: 'protect-admin' })
    await row.getByRole('button', { name: '编辑' }).click()
    await page.getByLabel('账号状态').selectOption('inactive')
    await page.getByRole('button', { name: '保存修改' }).click()
    await page.getByText('账号资料已更新', { exact: true }).last().waitFor()
    assert((await accountsData(page)).filter((item) => item.role === 'admin' && item.active).length >= 1, '最后一个 admin 被错误停用')
    await logout(page)
    await login(page, 'admin')
    assert(await page.locator('header').getByText('开发管理员', { exact: true }).isVisible(), '内置 admin 登录状态异常')

    await page.goto(`${baseURL}/accounts`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '新增账号' }).click()
    await page.getByLabel('真实姓名').fill('密码验证用户')
    await page.getByLabel('登录账号').fill('password-check')
    await page.getByLabel(/账号角色/).selectOption('employee')
    await page.getByLabel(/初始密码/).fill('old-password-123')
    await page.getByRole('button', { name: '创建账号' }).click()
    await page.getByText('账号 密码验证用户 已创建', { exact: true }).last().waitFor()
    await page.locator('tbody tr').filter({ hasText: 'password-check' }).getByRole('button', { name: '编辑' }).click()
    await page.getByLabel(/重置密码/).fill('new-password-456')
    await page.getByRole('button', { name: '保存修改' }).click()
    await page.getByText('账号资料已更新', { exact: true }).last().waitFor()
    await logout(page)
    await page.getByLabel('登录账号').fill('password-check')
    await page.getByLabel('登录密码').fill('old-password-123')
    await page.getByRole('button', { name: '登录工作空间' }).click()
    await page.getByText('账号或密码不正确，请检查后再试。', { exact: true }).waitFor()
    await page.getByLabel('登录密码').fill('new-password-456')
    await page.getByRole('button', { name: '登录工作空间' }).click()
    await page.locator('header').getByText('密码验证用户', { exact: true }).waitFor()
  } finally {
    await context.close()
  }
})

await run('EX-09 JSON 备份、错误文件拒绝和账号边界', async () => {
  const { context, page } = await newPage('EX-09')
  const tempDir = await path.join(tmpdir(), `mingxi-backup-test-${Date.now()}`)
  await mkdir(tempDir, { recursive: true })
  try {
    await login(page, 'admin')
    await page.goto(`${baseURL}/accounts`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '新增账号' }).click()
    await page.getByLabel('真实姓名').fill('备份账号原名')
    await page.getByLabel('登录账号').fill('backup-account')
    await page.getByLabel(/账号角色/).selectOption('employee')
    await page.getByRole('button', { name: '创建账号' }).click()
    await page.getByText('账号 备份账号原名 已创建', { exact: true }).last().waitFor()
    await page.locator('tbody tr').filter({ hasText: 'backup-account' }).getByRole('button', { name: '编辑' }).click()
    await page.getByLabel('真实姓名').fill('备份后账号改名')
    await page.getByRole('button', { name: '保存修改' }).click()
    await page.getByText('账号资料已更新', { exact: true }).last().waitFor()

    await page.goto(`${baseURL}/settings`, { waitUntil: 'networkidle' })
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载 JSON 备份' }).click()
    const download = await downloadPromise
    const backupPath = path.join(tempDir, 'backup.json')
    await download.saveAs(backupPath)
    const backup = JSON.parse(await readFile(backupPath, 'utf8'))
    assert(Array.isArray(backup.invoices) && Array.isArray(backup.expenses), '备份 JSON 结构不完整')

    await createExpense(page, 'TEST-备份后新增', 12.34)
    const invalidPath = path.join(tempDir, 'invalid.json')
    await writeFile(invalidPath, '{"broken":true}', 'utf8')
    await page.goto(`${baseURL}/settings`, { waitUntil: 'networkidle' })
    await page.locator('input[type=file]').setInputFiles(invalidPath)
    await page.getByText('备份文件格式不正确，请选择本系统导出的 JSON 文件', { exact: true }).last().waitFor()
    assert((await data(page)).expenses.some((item) => item.title === 'TEST-备份后新增'), '无效备份破坏了现有数据')

    await page.locator('input[type=file]').setInputFiles(backupPath)
    await page.getByText('备份数据已恢复', { exact: true }).last().waitFor()
    await page.waitForFunction(() => {
      const data = JSON.parse(localStorage.getItem('mingxi-finance-v1'))
      return !data.expenses.some((item) => item.title === 'TEST-备份后新增')
    })
    const currentAccounts = await accountsData(page)
    assert(currentAccounts.some((item) => item.username === 'backup-account' && item.name === '备份后账号改名'), '业务备份恢复意外覆盖了账号列表')
  } finally {
    await context.close()
    await rm(tempDir, { recursive: true, force: true })
  }
})

await run('EX-10 完全关闭浏览器后使用同一用户目录恢复数据', async () => {
  const profile = await path.join(tmpdir(), `mingxi-persistent-${Date.now()}`)
  const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  const launchOptions = { executablePath: chromePath, headless: true, viewport: { width: 1280, height: 900 }, args: ['--disable-dev-shm-usage'] }
  try {
    let persistent = await chromium.launchPersistentContext(profile, launchOptions)
    let page = persistent.pages()[0] || await persistent.newPage()
    attachDiagnostics(page, 'EX-10-first')
    await login(page, 'finance')
    await createExpense(page, 'TEST-重启浏览器保留', 66.66)
    await persistent.close()

    persistent = await chromium.launchPersistentContext(profile, launchOptions)
    page = persistent.pages()[0] || await persistent.newPage()
    attachDiagnostics(page, 'EX-10-second')
    await page.goto(baseURL, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
    const current = await page.evaluate(() => JSON.parse(localStorage.getItem('mingxi-finance-v1')))
    assert(current.expenses.some((item) => item.title === 'TEST-重启浏览器保留' && item.amount === 66.66), '重启浏览器后业务数据丢失')
    await persistent.close()
    await rm(profile, { recursive: true, force: true })
  } finally {
    try { await rm(profile, { recursive: true, force: true }) } catch {}
  }
})

await run('EX-11 八条核心路由四档尺寸无页面级横向溢出', async () => {
  const { context, page } = await newPage('EX-11')
  try {
    await login(page, 'admin')
    const routes = ['/', '/invoices', '/expenses', '/reimbursements', '/reimbursement-stats', '/reports', '/accounts', '/settings']
    for (const width of [375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      for (const route of routes) {
        await page.goto(`${baseURL}${route}`, { waitUntil: 'networkidle' })
        assert(await page.locator('main').isVisible(), `${route} 主区域不可见`)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
        assert(!overflow, `${width}px 下 ${route} 存在页面级横向溢出`)
      }
    }
  } finally {
    await context.close()
  }
})

await run('EX-12 手机端弹窗字段和关闭操作完整', async () => {
  const { context, page } = await newPage('EX-12', { width: 375, height: 812 })
  try {
    await login(page, 'finance')
    await page.goto(`${baseURL}/invoices`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '上传发票', exact: true }).click()
    await page.getByRole('button', { name: '手动录入' }).click()
    await page.getByLabel('销售方名称').fill('TEST-手机弹窗')
    assert(await page.getByLabel('价税合计（元）').isVisible(), '手机识别确认页金额字段不可见')
    await page.keyboard.press('Escape')

    await page.goto(`${baseURL}/expenses`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '记录费用', exact: true }).click()
    await page.getByLabel('费用用途').fill('TEST-手机费用弹窗')
    await page.getByLabel('金额（元）').fill('20')
    await page.getByLabel('备注').fill('TEST-底部备注')
    await page.getByRole('button', { name: '保存费用' }).click()
    assert((await data(page)).expenses.some((item) => item.title === 'TEST-手机费用弹窗'), '手机弹窗底部字段无法提交')
  } finally {
    await context.close()
  }
})

await run('EX-13 OCR 金额直接识别与人工确认入账', async () => {
  const { context, page } = await newPage('EX-13')
  try {
    await login(page, 'finance')
    await page.goto(baseURL, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '上传发票', exact: true }).click()
    const imageBase64 = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 1500
      canvas.height = 920
      const context = canvas.getContext('2d')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.fillStyle = '#111111'
      context.textBaseline = 'top'
      context.font = 'bold 40px "Microsoft YaHei"'
      context.fillText('电子发票（普通发票）', 480, 45)
      context.font = '30px "Microsoft YaHei"'
      const lines = ['发票号码：26110000000000998888', '开票日期：2026年12月28日', '购买方信息', '名称：明晰科技有限公司', '统一社会信用代码/纳税人识别号：91310115MA1K4X8W6P', '销售方信息', '名称：上海人工补录测试公司', '统一社会信用代码/纳税人识别号：91310115TEST9W6P', '价税合计（小写） ¥321.50', '合计税额：¥18.20']
      lines.forEach((line, index) => context.fillText(line, 80, 135 + index * 68))
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await page.locator('input[type=file]').setInputFiles({ name: 'acceptance-ocr.png', mimeType: 'image/png', buffer: Buffer.from(imageBase64, 'base64') })
    await page.getByRole('heading', { name: '确认识别结果' }).waitFor({ timeout: 180000 })
    const ocrNumber = await page.getByLabel('发票号码').inputValue()
    const ocrSeller = await page.getByLabel('销售方名称').inputValue()
    const ocrAmount = await page.getByLabel('价税合计（元）').inputValue()
    if (!ocrNumber) await page.getByLabel('发票号码').fill('26110000000000998888')
    if (!ocrSeller) await page.getByLabel('销售方名称').fill('上海人工补录测试公司')
    if (!ocrAmount) await page.getByLabel('价税合计（元）').fill('321.50')
    assert(ocrAmount === '321.50', `OCR 应直接识别金额 321.50，实际为 ${ocrAmount || '(空)'}`)
    await page.getByRole('button', { name: '确认并保存' }).click()
    const current = await data(page)
    const saved = current.invoices.find((item) => item.sellerName === '上海人工补录测试公司')
    assert(saved && saved.amount === 321.5, '人工补录后的 OCR 发票金额未保存')
    assert(current.expenses.some((item) => item.invoiceId === saved.id && item.amount === 321.5), '人工补录发票未自动生成对应费用')
    console.log(`OCR acceptance extracted before correction: number=${ocrNumber}, seller=${ocrSeller}, amount=${ocrAmount || '(empty)'}`)
  } finally {
    await context.close()
  }
})

await run('EX-14 仓库无环境文件或私钥且 npm 发布开关为私有', async () => {
  const tracked = execSync('git ls-files', { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean)
  assert(!tracked.some((file) => /(^|\/)\.env($|\.)/.test(file)), '仓库跟踪了 .env 文件')
  for (const file of tracked) {
    if (!/\.(ts|tsx|js|mjs|json|md|html|py)$/.test(file)) continue
    const content = await readFile(path.join(root, file), 'utf8')
    assert(!content.includes('-----BEGIN PRIVATE KEY-----') && !content.includes('-----BEGIN RSA PRIVATE KEY-----'), `发现私钥内容：${file}`)
  }
  const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  assert(packageJson.private === true, 'package.json 未保持 private: true')
})

await browser.close()
const failed = results.filter((item) => item.status === 'failed')
const summary = {
  timestamp: new Date().toISOString(),
  baseURL,
  totalScenarios: results.length,
  passedScenarios: results.length - failed.length,
  failedScenarios: failed.length,
  assertionCount,
  consoleErrors,
  badResponses,
  results,
}
await writeFile(path.join(output, 'acceptance-extended-results.json'), JSON.stringify(summary, null, 2), 'utf8')
console.log(`SUMMARY ${JSON.stringify({ total: summary.totalScenarios, passed: summary.passedScenarios, failed: summary.failedScenarios, assertions: assertionCount, consoleErrors: consoleErrors.length, badResponses: badResponses.length })}`)
if (failed.length || consoleErrors.length || badResponses.length) process.exitCode = 1
