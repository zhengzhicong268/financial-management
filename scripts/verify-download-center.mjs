import { chromium } from 'playwright'
import { existsSync, readFileSync } from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'

const baseUrl = process.env.DOWNLOAD_TEST_URL || 'https://127.0.0.1:3443'
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'

let checks = 0
function pass(message) {
  checks += 1
  console.log(`PASS ${message}`)
}

const browser = await chromium.launch({ headless: true, ...(existsSync(chromePath) ? { executablePath: chromePath } : {}), args: ['--ignore-certificate-errors'] })
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true })
  const page = await context.newPage()
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('link', { name: /下载手机 App \/ 电脑客户端安装包/ }).click()
  await page.waitForURL(`${baseUrl}/download`)
  await page.getByRole('heading', { name: '下载明晰财务手机 App 与电脑客户端' }).waitFor()
  await page.locator('img[alt="手机扫码打开客户端下载页"]').waitFor({ timeout: 10000 })
  pass('未登录访客可从登录页进入下载中心并看到二维码与两个平台卡片')

  const listResp = await page.request.get(`${baseUrl}/api/v1/downloads/packages`)
  assert.equal(listResp.status(), 200)
  const list = await listResp.json()

  for (const [platform, label] of [['android', '下载安卓安装包（APK）'], ['windows', '下载 Windows 安装包（EXE）']]) {
    if (!list.packages[platform]) {
      await page.getByText(platform === 'android' ? '安卓安装包尚未在服务器生成' : 'Windows 安装包尚未在服务器生成').waitFor()
      pass(`${platform} 未构建时页面显示友好提示`)
      continue
    }
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      page.getByRole('link', { name: label }).click(),
    ])
    const downloadedPath = await download.path()
    const buf = readFileSync(downloadedPath)
    const sha = crypto.createHash('sha256').update(buf).digest('hex')
    assert.equal(sha, list.packages[platform].sha256)
    assert.equal(buf.length, list.packages[platform].size)
    pass(`${platform} 通过 HTTPS 网关实际下载完整安装包，大小（${buf.length} 字节）与 SHA-256 完全一致`)
  }

  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' })
  await page.getByLabel('登录账号').fill('finance')
  await page.getByLabel('登录密码').fill('Mingxi123456')
  await page.getByRole('button', { name: /登录|进入系统/ }).click()
  await page.waitForURL(`${baseUrl}/`, { timeout: 20000 })
  await page.getByRole('link', { name: '下载客户端安装包' }).first().click()
  await page.getByRole('heading', { name: '下载明晰财务手机 App 与电脑客户端' }).waitFor()
  await page.getByRole('link', { name: '返回工作台' }).click()
  await page.waitForURL(`${baseUrl}/`)
  pass('已登录用户在侧边栏可进入下载中心并一键返回工作台')

  console.log(`DOWNLOAD_CENTER_PASS checks=${checks}`)
} finally {
  await browser.close()
}
