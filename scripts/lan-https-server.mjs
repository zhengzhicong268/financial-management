/**
 * 零 Docker 局域网 HTTPS 网关：
 * - 同源托管前端生产构建产物 dist/（SPA fallback index.html，含 pdfjs-cmaps / standard_fonts）
 * - 将 /api/* 反向代理到本地后端（默认 http://127.0.0.1:3000），透传 Cookie 与流式 multipart 上传
 * - 转发 X-Forwarded-Proto: https（配合后端 trustProxy 与 COOKIE_SECURE=true 使用）
 *
 * 启动：npm run start:lan-https（可用 --port 3443 或环境变量 LAN_HTTPS_PORT 指定端口）
 */
import { createServer as createHttpsServer } from 'node:https'
import { request as httpRequest } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const root = process.cwd()
const args = process.argv.slice(2)
const portArgIdx = args.indexOf('--port')
const port = Number(portArgIdx >= 0 ? args[portArgIdx + 1] : (process.env.LAN_HTTPS_PORT || 3443))
const host = process.env.LAN_HTTPS_HOST || '0.0.0.0'
const apiTarget = new URL(process.env.API_PROXY_TARGET || 'http://127.0.0.1:3000')
const distDir = path.resolve(process.env.WEB_DIST_DIR || path.join(root, 'dist'))
const certDir = path.resolve(process.env.CERT_DIR || path.join(root, 'certs'))
const keyFile = process.env.TLS_KEY_PATH || path.join(certDir, 'privkey.pem')
const certFile = process.env.TLS_CERT_PATH || path.join(certDir, 'fullchain.pem')

if (!existsSync(keyFile) || !existsSync(certFile)) {
  console.error(`未找到 HTTPS 证书：${certFile}\n请先执行 npm run cert:generate 生成证书`)
  process.exit(1)
}
if (!existsSync(path.join(distDir, 'index.html'))) {
  console.error(`未找到前端构建产物 ${path.join(distDir, 'index.html')}\n请先执行 npm run build`)
  process.exit(1)
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
}

function proxyApi(req, res) {
  const headers = { ...req.headers }
  headers.host = apiTarget.host
  // 网关已做同源 HTTPS 终止，把 Origin 归一化为后端信任的本地来源，避免 CORS 拒绝局域网 IP 来源
  if (headers.origin) headers.origin = process.env.LAN_PROXY_ORIGIN || 'http://127.0.0.1:5173'
  headers['x-forwarded-proto'] = 'https'
  headers['x-forwarded-host'] = req.headers.host || `127.0.0.1:${port}`
  headers['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ')

  const upstream = httpRequest({
    hostname: apiTarget.hostname,
    port: Number(apiTarget.port || (apiTarget.protocol === 'https:' ? 443 : 80)),
    path: req.url,
    method: req.method,
    headers,
    timeout: 120_000,
  }, (upRes) => {
    res.writeHead(upRes.statusCode || 502, upRes.headers)
    upRes.pipe(res)
  })
  upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')))
  upstream.on('error', (err) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: { code: 'GATEWAY_UPSTREAM_ERROR', message: `后端 API 未连接或已停止：${err.message}` } }))
  })
  req.pipe(upstream)
}

function serveStatic(req, res) {
  const rawPath = decodeURIComponent((req.url || '/').split('?')[0])
  const safeRel = path.normalize(rawPath).replace(/^([/\\])+/, '')
  let filePath = path.resolve(distDir, safeRel)
  if (!filePath.startsWith(distDir)) {
    res.writeHead(403).end('Forbidden')
    return
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    // 静态资源（带扩展名）找不到返回 404；前端路由回退 index.html
    if (path.extname(rawPath) && !rawPath.endsWith('.html')) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found')
      return
    }
    filePath = path.join(distDir, 'index.html')
  }
  const ext = path.extname(filePath).toLowerCase()
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=604800, immutable',
    'x-content-type-options': 'nosniff',
  }
  res.writeHead(200, headers)
  res.end(readFileSync(filePath))
}

const server = createHttpsServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (req, res) => {
  if ((req.url || '').startsWith('/api/')) return proxyApi(req, res)
  return serveStatic(req, res)
})

server.listen(port, host, () => {
  const lanIps = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)
  console.log(`明晰财务 局域网 HTTPS 网关已启动（后端代理目标：${apiTarget.origin}）`)
  console.log(`  本机访问：https://127.0.0.1:${port}`)
  for (const ip of lanIps) console.log(`  局域网访问（手机/其他电脑同一 Wi-Fi 下打开）：https://${ip}:${port}`)
  console.log('  提示：自签名证书首次打开浏览器会提示“不安全”，点「高级 → 继续前往」即可；正式公网请换用正规 CA 证书。')
})
