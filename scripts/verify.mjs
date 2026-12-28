console.error('此脚本仅针对旧版 localStorage 与 123456 演示账号原型，已停用；前端现已连接 PostgreSQL 后端。请运行 npm run test:e2e 或参阅 MANUAL_TEST_GUIDE.md。')
process.exit(1)
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

const baseURL = process.env.BASE_URL || 'http://localhost:7101'
const root = process.cwd()
const output = path.join(root, 'verification')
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
const ocrWarnings = []
page.on('console', (message) => {
  if (message.type() !== 'error') return
  const text = message.text()
  if (text.startsWith('Warning: Parameter not found:')) ocrWarnings.push(text)
  else consoleErrors.push(`console: ${text} (${message.location().url})`)
})
page.on('response', (response) => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`) })
page.on('requestfailed', (request) => consoleErrors.push(`requestfailed: ${request.url()} ${request.failure()?.errorText}`))

const checks = []
function pass(name) { checks.push(name); console.log(`PASS ${name}`) }
async function shot(name, fullPage = true) {
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage })
}
async function gotoRoute(route, heading) {
  await page.goto(`${baseURL}${route}`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { level: 1, name: heading }).waitFor()
}

try {
  await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body style="font-family:'Microsoft YaHei',sans-serif;padding:48px"><h2 style="text-align:center">电子发票（普通发票）</h2><div style="font-size:16px;line-height:2.2">发票号码：26110000000000991333<br>开票日期：2026年12月28日<br>购买方信息<br>名称：明晰科技有限公司<br>统一社会信用代码/纳税人识别号：91310115MA1K4X8W6P<br>销售方信息<br>名称：上海测试印刷服务有限公司<br>统一社会信用代码/纳税人识别号：91310115TEST9W6P<br>价税合计（小写） ¥666.80<br>合计税额：¥37.69</div></body></html>`)
  await page.pdf({ path: path.join(root, 'src/test/fixtures/invoice.pdf'), format: 'A4' })

  await page.goto(baseURL, { waitUntil: 'networkidle' })
  await page.getByLabel('登录账号').fill('finance')
  await page.getByLabel('登录密码').fill('123456')
  await page.getByRole('button', { name: '登录工作空间' }).click()
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor()
  await shot('01-dashboard-desktop')
  pass('桌面总览渲染')

  const routes = [
    ['/invoices', '发票管理', '02-invoices'],
    ['/expenses', '费用记录', '03-expenses'],
    ['/reimbursements', '报销管理', '04-reimbursements'],
    ['/reimbursement-stats', '报销统计', '04b-reimbursement-stats'],
    ['/reports', '报表分析', '05-reports'],
    ['/settings', '设置与规划', '06-settings'],
  ]
  for (const [route, heading, image] of routes) {
    await page.getByRole('link', { name: heading === '报销管理' ? /报销管理/ : heading, exact: heading !== '报销管理' }).click()
    await page.getByRole('heading', { level: 1, name: heading }).waitFor()
    if (!page.url().endsWith(route)) throw new Error(`导航未到达 ${route}`)
    await shot(image)
  }
  pass('七个页面全部可访问')

  await gotoRoute('/invoices', '发票管理')
  await page.getByRole('button', { name: '上传发票', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles(path.join(root, 'src/test/fixtures/invoice.xml'))
  await page.getByRole('heading', { name: '确认识别结果' }).waitFor()
  const sellerInput = page.getByLabel('销售方名称')
  const buyerTaxInput = page.getByLabel('购买方税号')
  const amountInput = page.getByLabel('价税合计（元）')
  if (await sellerInput.inputValue() !== '上海测试印刷服务有限公司') throw new Error('XML 销售方名称提取错误')
  if (await buyerTaxInput.inputValue() !== '91310115MA1K4X8W6P') throw new Error('XML 购买方税号提取错误')
  if (await amountInput.inputValue() !== '666.80') throw new Error('XML 金额提取错误')
  await shot('07-invoice-recognition', false)
  await page.getByRole('button', { name: '确认并保存' }).click()
  await page.getByText('上海测试印刷服务有限公司').first().waitFor()
  pass('XML 公司名、税号、金额识别与保存')

  await gotoRoute('/expenses', '费用记录')
  await page.getByText('上海测试印刷服务有限公司发票费用').first().waitFor()
  pass('发票保存时自动创建关联费用')

  await gotoRoute('/invoices', '发票管理')
  await page.getByLabel('搜索发票').fill('26110000000000991234')
  await page.getByRole('button', { name: '发起报销', exact: true }).first().click()
  await page.getByRole('heading', { name: '新建报销单' }).waitFor()
  const reimbursementTitle = await page.getByLabel('报销单名称').inputValue()
  await page.getByRole('button', { name: '创建报销单' }).click()
  await gotoRoute('/reimbursements', '报销管理')
  await page.getByLabel('搜索报销单').fill(reimbursementTitle)
  await page.getByText(reimbursementTitle, { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '提交审批' }).click()
  await page.getByText('审批中', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '通过审批' }).click()
  await page.getByText('待打款', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '登记已打款' }).click()
  await page.getByLabel('实际转账日期').fill('2026-12-29')
  await page.locator('input[type=checkbox]').check()
  await page.getByRole('button', { name: '确认线下已打款' }).click()
  await page.getByText('已报销', { exact: true }).first().waitFor()
  pass('费用合并报销、审批与线下打款登记')

  await gotoRoute('/settings', '设置与规划')
  await page.getByLabel('月度费用预算（元）').fill('16000')
  await page.getByRole('button', { name: '保存企业设置' }).click()
  const storedBudget = await page.evaluate(() => JSON.parse(localStorage.getItem('mingxi-finance-v1')).settings.monthlyBudget)
  if (storedBudget !== 16000) throw new Error('设置未持久化')
  pass('企业设置持久化')

  await page.getByRole('button', { name: /搜索发票、费用或报销/ }).click()
  await page.getByPlaceholder('输入关键词').fill('26110000000000991234')
  await page.getByText('上海测试印刷服务有限公司', { exact: true }).last().click()
  await page.getByLabel('搜索发票').waitFor()
  if (!(await page.getByLabel('搜索发票').inputValue()).includes('26110000000000991234')) throw new Error('全局搜索未传递关键词')
  pass('全局搜索与结果跳转')

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出台账' }).click()
  const download = await downloadPromise
  if (!download.suggestedFilename().endsWith('.csv')) throw new Error('导出文件不是 CSV')
  pass('发票 CSV 导出触发')

  await gotoRoute('/invoices', '发票管理')
  await page.getByRole('button', { name: '上传发票', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles(path.join(root, 'src/test/fixtures/invoice.pdf'))
  await page.getByRole('heading', { name: '确认识别结果' }).waitFor()
  if (await page.getByLabel('销售方名称').inputValue() !== '上海测试印刷服务有限公司') throw new Error('PDF 销售方名称提取错误')
  if (await page.getByLabel('发票号码').inputValue() !== '26110000000000991333') throw new Error('PDF 发票号码提取错误')
  if (await page.getByLabel('价税合计（元）').inputValue() !== '666.80') throw new Error('PDF 金额提取错误')
  pass('PDF 文字层字段识别')
  await page.keyboard.press('Escape')

  await gotoRoute('/', /财务总览/)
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
    const lines = [
      '发票号码：26110000000000992222',
      '开票日期：2026年12月28日',
      '购买方信息',
      '名称：明晰科技有限公司',
      '统一社会信用代码/纳税人识别号：91310115MA1K4X8W6P',
      '销售方信息',
      '名称：上海测试印刷服务有限公司',
      '统一社会信用代码/纳税人识别号：91310115TEST9W6P',
      '价税合计（小写） ¥666.80',
      '合计税额：¥37.69',
    ]
    lines.forEach((line, index) => context.fillText(line, 80, 135 + index * 68))
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await page.locator('input[type=file]').setInputFiles({ name: 'ocr-invoice.png', mimeType: 'image/png', buffer: Buffer.from(imageBase64, 'base64') })
  await page.getByRole('heading', { name: '确认识别结果' }).waitFor({ timeout: 180000 })
  const ocrSeller = await page.getByLabel('销售方名称').inputValue()
  const ocrNumber = await page.getByLabel('发票号码').inputValue()
  const ocrAmount = await page.getByLabel('价税合计（元）').inputValue()
  console.log(`OCR extracted: number=${ocrNumber}, seller=${ocrSeller}, amount=${ocrAmount}`)
  await shot('08-image-ocr-result', false)
  if (!ocrNumber && !ocrSeller && !ocrAmount) throw new Error('图片 OCR 未提取到任何关键字段')
  pass('图片 OCR 实际识别与人工确认界面')
  await page.getByRole('button', { name: '关闭', exact: true }).click().catch(async () => page.keyboard.press('Escape'))

  await page.setViewportSize({ width: 375, height: 812 })
  await gotoRoute('/', /财务总览/)
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  if (mobileOverflow) throw new Error('375px 页面存在横向溢出')
  await shot('09-dashboard-mobile')
  await page.getByRole('button', { name: '打开导航' }).click()
  await page.getByRole('link', { name: '发票管理' }).click()
  await page.getByRole('heading', { level: 1, name: '发票管理' }).waitFor()
  await page.waitForTimeout(350)
  await shot('10-invoices-mobile')
  pass('375px 移动端布局与导航')

  for (const width of [768, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    await gotoRoute('/', /财务总览/)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    if (overflow) throw new Error(`${width}px 页面存在横向溢出`)
    await shot(`11-dashboard-${width}`)
  }
  pass('768px 与 1024px 响应式布局')

  console.log(`CONSOLE_ERRORS ${JSON.stringify(consoleErrors)}`)
  console.log(`BAD_RESPONSES ${JSON.stringify(badResponses)}`)
  console.log(`OCR_WARNINGS ${ocrWarnings.length}`)
  console.log(`CHECKS ${checks.length}`)
  if (consoleErrors.length || badResponses.length) process.exitCode = 2
} catch (error) {
  console.error(error)
  await shot('error-state', false).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
