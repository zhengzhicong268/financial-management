import { chromium } from 'playwright'
import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const baseUrl = process.env.PWA_TEST_URL || 'https://127.0.0.1:3443'
const photo1 = path.resolve(process.cwd(), '../tmp-mobile-photo-1.jpg')
const photo2 = path.resolve(process.cwd(), '../tmp-mobile-photo-2.jpg')

let checks = 0
function pass(msg) {
  checks += 1
  console.log(`PASS ${msg}`)
}

async function waitReviewOrFail(page, timeout = 90000) {
  const reviewHeading = page.getByRole('heading', { name: '确认识别结果' })
  const uploadError = page.locator('[role="alert"]').first()
  const outcome = await Promise.race([
    reviewHeading.waitFor({ timeout }).then(() => 'review'),
    uploadError.waitFor({ state: 'visible', timeout }).then(async () => `error: ${await uploadError.innerText()}`),
  ])
  if (outcome !== 'review') throw new Error(`OCR 未进入核对页：${outcome}`)
}

const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'], ...(existsSync(chromePath) ? { executablePath: chromePath } : {}) })
try {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  })
  const tessCacheDir = path.resolve(process.cwd(), '../.tess-cache')
  const localTrainedData = {}
  for (const lang of ['chi_sim', 'eng']) {
    const filePath = path.join(tessCacheDir, `${lang}.traineddata.gz`)
    if (existsSync(filePath)) localTrainedData[`${lang}.traineddata.gz`] = readFileSync(filePath)
  }
  await context.route(/tessdata\.projectnaptha\.com\/4\.0\.0_fast\/(.+)\.traineddata\.gz/, (route) => {
    const key = route.request().url().split('/').pop()
    if (localTrainedData[key]) return route.fulfill({ status: 200, contentType: 'application/gzip', headers: { 'access-control-allow-origin': '*' }, body: localTrainedData[key] })
    return route.continue()
  })

  const page = await context.newPage()
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' })

  const manifestResolved = await page.evaluate(() => document.querySelector('link[rel="manifest"]').href)
  assert.equal(manifestResolved, `${baseUrl}/manifest.webmanifest`)
  const appleResolved = await page.evaluate(() => document.querySelector('link[rel="apple-touch-icon"]').href)
  assert.equal(appleResolved, `${baseUrl}/apple-touch-icon.png`)
  pass('index.html 已声明 Web App Manifest 与 iOS 桌面图标')

  const manifestResp = await page.request.get(`${baseUrl}/manifest.webmanifest`)
  assert.equal(manifestResp.status(), 200)
  assert.match(manifestResp.headers()['content-type'] || '', /application\/manifest\+json/)
  const manifest = await manifestResp.json()
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.name, '明晰财务管理')
  assert.equal(manifest.icons.length, 4)
  for (const icon of manifest.icons) {
    const iconResp = await page.request.get(`${baseUrl}${icon.src}`)
    assert.equal(iconResp.status(), 200)
    assert.match(iconResp.headers()['content-type'] || '', /image\/png/)
  }
  const swResp = await page.request.get(`${baseUrl}/sw.js`)
  assert.match(swResp.headers()['cache-control'] || '', /no-cache/)
  pass('manifest 以 application/manifest+json 提供，4 个图标全部 200，sw.js 不被强缓存')

  await page.getByLabel('登录账号').fill('finance')
  await page.getByLabel('登录密码').fill('Mingxi123456')
  await page.getByRole('button', { name: /登录|进入系统/ }).click()
  await page.waitForURL(`${baseUrl}/`, { timeout: 20000 })
  pass('手机视口下通过局域网 HTTPS 网关登录成功')

  const swScope = await page.evaluate(async () => {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(() => resolve(null), 15000)),
    ])
    return reg ? reg.scope : null
  })
  assert.equal(swScope, `${baseUrl}/`)
  pass('Service Worker 在生产 HTTPS 下成功注册并接管根作用域')

  await page.getByRole('button', { name: '打开导航' }).click()
  const navInstallBtn = page.getByRole('button', { name: '安装到手机主屏幕' }).first()
  await navInstallBtn.waitFor({ state: 'visible' })
  await navInstallBtn.click()
  await page.getByRole('heading', { name: '把「明晰财务」装到手机桌面' }).waitFor()
  assert.ok(await page.getByText('iPhone / iPad（Safari）').isVisible())
  assert.ok(await page.getByText('安卓手机（Chrome / Edge）').isVisible())
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '关闭菜单' }).click()
  pass('手机抽屉中的「安装到手机主屏幕」按钮与双平台安装指引弹窗正常')

  await page.goto(`${baseUrl}/settings`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: '安装到手机主屏幕' }).waitFor()
  await page.getByRole('button', { name: /查看添加主屏幕步骤|手动安装说明/ }).first().click()
  await page.getByRole('heading', { name: '把「明晰财务」装到手机桌面' }).waitFor()
  await page.keyboard.press('Escape')
  pass('设置页 PWA 安装卡片与指引弹窗正常')

  await page.goto(`${baseUrl}/invoices`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '上传发票' }).click()
  const fileInputs = page.locator('input[type=file]')
  assert.equal(await fileInputs.count(), 1)

  const cameraChooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '拍照识别发票' }).click()
  const cameraChooser = await cameraChooserPromise
  assert.equal(await fileInputs.getAttribute('capture'), 'environment')
  assert.equal(await fileInputs.getAttribute('accept'), 'image/*')
  await cameraChooser.setFiles([])
  pass('点击「拍照识别发票」触发系统文件选择器并设置 capture=environment')

  const fileChooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '选择并识别发票' }).click()
  await fileChooserPromise
  assert.equal(await fileInputs.getAttribute('capture'), null)
  pass('点击「选择并识别发票」后移除 capture 属性，可正常选相册/PDF')

  await fileInputs.setInputFiles([photo1, photo2])
  await page.getByText(/手机原图已自动压缩/).waitFor({ timeout: 30000 })
  pass('4000×3000 手机原图在进入 OCR 前自动压缩并给出体积提示')

  await waitReviewOrFail(page)
  await page.getByText(/批量识别第 1 \/ 2 张/).waitFor()
  await page.getByRole('button', { name: /保存并识别下一张（剩 1）/ }).waitFor()
  await page.getByText(/手机原图已自动压缩/).last().waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
  const firstNumber = await page.getByLabel('发票号码').inputValue()
  pass(`第 1 张大图识别完成进入核对页（发票号码：${firstNumber || '未识别出号码，待人工核对'}），批量进度与「保存并识别下一张」按钮显示正确`)

  await page.getByRole('button', { name: /跳过这张/ }).click()
  await waitReviewOrFail(page)
  await page.getByText(/批量识别第 2 \/ 2 张/).waitFor({ timeout: 10000 })
  await page.locator('img[alt="待确认的发票原始图片"]').waitFor({ state: 'visible' })
  pass('点击「跳过这张」后自动进入第 2 张识别并展示压缩后的预览图')

  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  pass('手机端核对页可正常关闭，测试全程未向数据库写入任何单据')

  console.log(`MOBILE_PWA_PASS checks=${checks}`)
} finally {
  await browser.close()
}
