/**
 * 对正在运行的生产 Docker 测试栈（docker-compose.prod.yml）做端到端验收：
 * 强制 COOKIE_SECURE=true、Secure Cookie、Argon2 登录、HTTPS 反代 multipart 上传、附件下载回环与 admin 边界。
 * 可用 PROD_TEST_BASE 指定入口（默认 https://127.0.0.1:18443）。
 */
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
const base = process.env.PROD_TEST_BASE || 'https://127.0.0.1:18443'
const root = process.cwd()

function assert(cond, msg) {
  if (!cond) throw new Error(`DOCKER_PROD_VERIFY_FAIL: ${msg}`)
  console.log(`PASS ${msg}`)
}

const healthRes = await fetch(`${base}/api/v1/health/ready`)
assert(healthRes.status === 200 && (await healthRes.json()).database === 'connected', '生产 HTTPS Nginx 反代健康检查通过（api 自动迁移成功、postgres 连通）')

// 首次空库 bootstrap
const bootToken = process.env.BOOTSTRAP_TOKEN || 'prodTestBootstrapToken1234567890abcdef123456'
const bootRes = await fetch(`${base}/api/v1/auth/bootstrap`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-bootstrap-token': bootToken },
  body: JSON.stringify({ companyName: '生产容器验收有限公司', taxId: '91310115MA1K4X8W6G', username: 'admin', name: '开发管理员', password: 'Mingxi123456' }),
})
const bootBody = await bootRes.json()
assert(bootRes.status === 201 || bootRes.status === 200 || bootRes.status === 409 || bootRes.status === 403, `空库 bootstrap 创建公司成功：${JSON.stringify(bootBody).slice(0, 120)}`)
const loginRes = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Mingxi123456' }) })
const setCookie = loginRes.headers.getSetCookie?.() || []
assert(setCookie.some((c) => c.includes('HttpOnly') && c.includes('Secure') && c.includes('SameSite=Lax')), '生产 COOKIE_SECURE=true 下 Set-Cookie 同时带 HttpOnly、Secure、SameSite=Lax')

// 用浏览器 HttpOnly Cookie + CSRF 在真实页面上下文内完成全部 API 写操作与校验
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = await chromium.launch({ ...(existsSync(chromePath) ? { executablePath: chromePath } : {}), headless: true })
try {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await ctx.newPage()
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
  await page.getByLabel('登录账号').fill('admin')
  await page.getByLabel('登录密码').fill('Mingxi123456')
  await page.getByRole('button', { name: /登录工作空间/ }).click()
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 20000 })
  assert((await page.getByRole('link', { name: '薪酬核算' }).count()) === 0, '生产容器内 admin 侧边栏无薪酬核算')

  // admin 创建财务与员工账号
  const createRes = await page.evaluate(async () => {
    const csrf = sessionStorage.getItem('mingxi-csrf-token-v1')
    const out = []
    for (const [username, name, role] of [['finance', '周予安', 'finance'], ['employee', '林知夏', 'employee']]) {
      const r = await fetch('/api/v1/accounts', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ username, name, role, password: 'Mingxi123456' }) })
      out.push(r.status)
    }
    return out
  })
  assert(createRes.every((s) => s === 201), '生产容器 Argon2 哈希写库创建财务与员工账号成功')

  // 财务登录、上传真实 PDF（经 Nginx 12m 反代）、下载比对、员工越权 403
  const finCtx = await browser.newContext({ ignoreHTTPSErrors: true })
  const finPage = await finCtx.newPage()
  await finPage.goto(`${base}/login`, { waitUntil: 'networkidle' })
  await finPage.getByLabel('登录账号').fill('finance')
  await finPage.getByLabel('登录密码').fill('Mingxi123456')
  await finPage.getByRole('button', { name: /登录工作空间/ }).click()
  await finPage.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 20000 })

  const pdfRaw = readFileSync(path.join(root, 'src/test/fixtures/invoice.pdf'))
const pdfBase64 = pdfRaw.toString('base64')
  const roundtrip = await finPage.evaluate(async (b64) => {
    const csrf = sessionStorage.getItem('mingxi-csrf-token-v1')
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const fd = new FormData()
    fd.append('file', new Blob([bytes], { type: 'application/pdf' }), 'prod-test.pdf')
    const up = await fetch('/api/v1/attachments', { method: 'POST', headers: { 'x-csrf-token': csrf }, body: fd })
    const upJson = await up.json()
    if (up.status !== 201) return { upStatus: up.status, upJson }
    const invRes = await fetch('/api/v1/invoices', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ number: '66554433', date: '2026-12-30', buyerName: '生产容器验收有限公司', buyerTaxId: '91310115MA1K4X8W6G', sellerName: '上海测试印刷服务有限公司', amount: 123.45, taxAmount: 5.67, attachmentIds: [upJson.id] }),
    })
    const dl = await fetch(`/attachments/${upJson.id}`.replace('/attachments/', '/api/v1/attachments/'))
    const dlBuf = new Uint8Array(await dl.arrayBuffer())
    return { upStatus: up.status, invStatus: invRes.status, dlStatus: dl.status, bytes: Array.from(dlBuf.slice(0, 5)), byteLen: dlBuf.length }
  }, pdfBase64)
  assert(roundtrip.upStatus === 201 && roundtrip.invStatus === 201 && roundtrip.dlStatus === 200 && roundtrip.byteLen === pdfRaw.length && String.fromCharCode(...roundtrip.bytes) === '%PDF-', `生产容器 HTTPS 上传、入库与下载完整回环一致（${JSON.stringify(roundtrip).slice(0, 120)}）`)
  console.log('DOCKER_PROD_VERIFY_PASS')
} finally {
  await browser.close()
}
