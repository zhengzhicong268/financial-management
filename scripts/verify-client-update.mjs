import { chromium } from 'playwright'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const baseUrl = process.env.UPDATE_TEST_URL || 'https://127.0.0.1:3443'
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

let checks = 0
function pass(message) {
  checks += 1
  console.log(`PASS ${message}`)
}

async function loginAsFinance(page) {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' })
  await page.getByLabel('登录账号').fill('finance')
  await page.getByLabel('登录密码').fill('Mingxi123456')
  await page.getByRole('button', { name: /登录|进入系统/ }).click()
  await page.waitForURL(`${baseUrl}/`, { timeout: 20000 })
}

const manifest = JSON.parse(readFileSync(path.resolve(process.cwd(), 'downloads/manifest.json'), 'utf8'))
const browser = await chromium.launch({ headless: true, ...(existsSync(chromePath) ? { executablePath: chromePath } : {}), args: ['--ignore-certificate-errors'] })

try {
  const androidContext = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    userAgent: `Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 MingxiClient-android/1.0.0.outdated`,
  })
  const androidPage = await androidContext.newPage()
  await loginAsFinance(androidPage)
  const banner = androidPage.getByRole('status', { name: '客户端更新提示' })
  await banner.waitFor({ timeout: 15000 })
  await banner.getByText(`构建 ${manifest.packages.android.buildId}`).first().waitFor()
  assert.equal(await banner.getByRole('link', { name: '下载新版安装包' }).getAttribute('href'), '/api/v1/downloads/android')
  pass('安卓 WebView UA 携带旧 buildId 时右上角自动弹出更新卡片并指向安卓安装包下载地址')

  await banner.getByRole('button', { name: '忽略此版本' }).click()
  await banner.waitFor({ state: 'hidden' })
  await androidPage.getByRole('button', { name: /周予安|finance/ }).first().click()
  await androidPage.getByRole('menuitem', { name: '检查客户端更新' }).click()
  await banner.waitFor({ timeout: 10000 })
  pass('「忽略此版本」可隐藏卡片；账号菜单手动点「检查客户端更新」后重新展示新版本提示')
  await androidContext.close()

  const winContext = await browser.newContext({ ignoreHTTPSErrors: true })
  await winContext.addInitScript(() => {
    window.__installerCalled = false
    window.mingxiDesktop = {
      clientInfo: { platform: 'windows', version: '1.0.0', buildId: '1.0.0.oldwin' },
      downloadInstaller: async () => { window.__installerCalled = true; return { ok: true } },
    }
  })
  const winPage = await winContext.newPage()
  await loginAsFinance(winPage)
  const winBanner = winPage.getByRole('status', { name: '客户端更新提示' })
  await winBanner.waitFor({ timeout: 15000 })
  assert.equal(await winBanner.getByRole('link', { name: '下载新版安装包' }).getAttribute('href'), '/api/v1/downloads/windows')
  await winBanner.getByRole('link', { name: '下载新版安装包' }).click()
  await winPage.waitForFunction(() => window.__installerCalled === true)
  pass('Windows Electron 客户端识别 window.mingxiDesktop.clientInfo 后弹更新卡，点击下载走原生 downloadInstaller IPC')
  await winContext.close()

  const currentContext = await browser.newContext({
    ignoreHTTPSErrors: true,
    userAgent: `Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36 MingxiClient-android/${manifest.packages.android.buildId}`,
  })
  const currentPage = await currentContext.newPage()
  await loginAsFinance(currentPage)
  await currentPage.getByRole('button', { name: /周予安|finance/ }).first().click()
  await currentPage.getByRole('menuitem', { name: '检查客户端更新' }).click()
  await currentPage.getByText(/当前客户端已是最新版本/).waitFor({ timeout: 10000 })
  assert.equal(await currentPage.getByRole('status', { name: '客户端更新提示' }).count(), 0)
  pass('客户端 buildId 与服务器一致时不弹提示，手动检查反馈「已是最新版本」')
  await currentContext.close()

  const browserContext = await browser.newContext({ ignoreHTTPSErrors: true })
  const browserPage = await browserContext.newPage()
  await loginAsFinance(browserPage)
  assert.equal(await browserPage.getByRole('status', { name: '客户端更新提示' }).count(), 0)
  pass('普通浏览器访问不弹原生安装包更新提示')

  console.log(`CLIENT_UPDATE_PASS checks=${checks}`)
} finally {
  await browser.close()
}
