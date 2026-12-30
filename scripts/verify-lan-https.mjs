/**
 * 局域网 HTTPS 网关验收脚本（默认对 https://127.0.0.1:3443 验收，可用 LAN_HTTPS_BASE 覆盖）。
 * 只执行登录、读取与一次故意内容不符的失败上传（魔数校验拒绝，不写入任何业务数据）。
 */
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
const base = process.env.LAN_HTTPS_BASE || 'https://127.0.0.1:3443'
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = await chromium.launch({ ...(existsSync(chromePath) ? { executablePath: chromePath } : {}), headless: true })

function assert(cond, msg) {
  if (!cond) throw new Error(`HTTPS_VERIFY_FAIL: ${msg}`)
  console.log(`PASS ${msg}`)
}

async function loginPage(username, expectedName) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await context.newPage()
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
  await page.getByLabel('登录账号').fill(username)
  await page.getByLabel('登录密码').fill('Mingxi123456')
  await page.getByRole('button', { name: /登录工作空间/ }).click()
  await page.getByRole('heading', { level: 1, name: /财务总览/ }).waitFor({ timeout: 20000 })
  await page.locator('header').getByText(expectedName, { exact: true }).waitFor()
  return { context, page }
}

try {
  const healthRes = await fetch(`${base}/api/v1/health/ready`)
  const health = await healthRes.json()
  assert(healthRes.status === 200 && health?.database === 'connected', 'HTTPS 网关 /api/v1/health/ready 反代正常')

  const fin = await loginPage('finance', '周予安')
  await fin.page.getByRole('link', { name: '薪酬核算' }).click()
  await fin.page.getByRole('heading', { level: 1, name: '薪酬核算' }).waitFor()
  await fin.page.getByText('员工薪资档案').waitFor()
  await fin.page.waitForTimeout(800)
  const profileBody = await fin.page.locator('section', { hasText: '员工薪资档案' }).innerText()
  assert(!profileBody.includes('开发管理员'), '员工薪资档案表格中不包含 admin（开发管理员）')

  // 在真实浏览器页面内以 multipart 上传伪 PDF（带 CSRF，同源 HTTPS Origin）：验证网关流式转发与后端魔数拦截
  const uploadCheck = await fin.page.evaluate(async () => {
    const fd = new FormData()
    fd.append('file', new Blob([new TextEncoder().encode('not-a-real-pdf-bytes')], { type: 'application/pdf' }), 'bad.pdf')
    const res = await fetch('/api/v1/attachments', {
      method: 'POST',
      headers: { 'x-csrf-token': sessionStorage.getItem('mingxi-csrf-token-v1') || '' },
      body: fd,
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  })
  assert(uploadCheck.status === 400 && JSON.stringify(uploadCheck.body).includes('文件内容'), `HTTPS 网关流式转发 multipart 上传并由后端魔数校验拦截（HTTP ${uploadCheck.status}）`)
  await fin.context.close()

  const adm = await loginPage('admin', '开发管理员')
  for (const label of ['薪酬核算', '个人工资核算', '收支台账', '项目预算', '申请与借款', '报销统计']) {
    assert((await adm.page.getByRole('link', { name: label, exact: true }).count()) === 0, `admin 侧边栏无「${label}」入口`)
  }
  await adm.page.getByRole('link', { name: '发票管理' }).click()
  await adm.page.getByRole('heading', { level: 1, name: '发票管理' }).waitFor()
  assert((await adm.page.getByRole('button', { name: '上传发票' }).count()) === 0, 'admin 发票管理页无「上传发票」按钮')
  await adm.page.getByRole('link', { name: '报销管理' }).click()
  await adm.page.getByRole('heading', { level: 1, name: '报销管理' }).waitFor()
  assert((await adm.page.getByRole('button', { name: '新建报销单' }).count()) === 0, 'admin 报销管理页无「新建报销单」按钮')
  await adm.page.getByRole('link', { name: '费用记录' }).click()
  await adm.page.getByRole('heading', { level: 1, name: '费用记录' }).waitFor()
  assert((await adm.page.getByRole('button', { name: '记录费用' }).count()) === 0, 'admin 费用记录页无「记录费用」按钮')
  assert((await adm.page.getByRole('button', { name: 'Excel 批量导入' }).count()) === 0, 'admin 费用记录页无「Excel 批量导入」按钮')
  await adm.context.close()

  console.log('LAN_HTTPS_VERIFY_PASS')
} finally {
  await browser.close()
}
