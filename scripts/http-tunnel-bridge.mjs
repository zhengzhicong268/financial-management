/**
 * 公网隧道本地桥接器（纯 HTTP 监听回环，供 cloudflared / localhost.run / ngrok 等 HTTPS 隧道回源）：
 * - 公网 HTTPS 证书由隧道边缘终止，桥接器在本地回环上跑 HTTP，因此不会发生 80->443 跳转死循环
 * - 转发 /api 到生产入口（默认 https://127.0.0.1，自签名仅回环使用），透传 Secure Cookie 并强制 X-Forwarded-Proto: https
 * - 其余请求服务 dist/ 前端构建产物（SPA fallback）
 */
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const port = Number(process.env.BRIDGE_PORT || 8085)
const bindHost = process.env.BRIDGE_HOST || '127.0.0.1'
const apiTarget = new URL(process.env.BRIDGE_API_TARGET || 'https://127.0.0.1')
const distDir = path.resolve(process.env.WEB_DIST_DIR || path.join(root, 'dist'))
const allowedOrigin = process.env.BRIDGE_ALLOWED_ORIGIN || 'https://localhost'

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
}

const bridge = createHttpServer((req, res) => {
  if ((req.url || '').startsWith('/api/')) {
    const headers = { ...req.headers, host: apiTarget.host, origin: req.headers.origin ? allowedOrigin : undefined, 'x-forwarded-proto': 'https' }
    if (!headers.origin) delete headers.origin
    const isHttps = apiTarget.protocol === 'https:'
    const reqFn = isHttps ? httpsRequest : httpRequest
    const upstream = reqFn({
      hostname: apiTarget.hostname,
      port: Number(apiTarget.port || (isHttps ? 443 : 80)),
      path: req.url, method: req.method, headers,
      rejectUnauthorized: false, timeout: 120_000,
    }, (upRes) => { res.writeHead(upRes.statusCode || 502, upRes.headers); upRes.pipe(res) })
    upstream.on('error', (err) => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: { message: err.message } })) })
    req.pipe(upstream)
    return
  }
  const rawPath = decodeURIComponent((req.url || '/').split('?')[0])
  let filePath = path.resolve(distDir, path.normalize(rawPath).replace(/^([/\\])+/, ''))
  if (!filePath.startsWith(distDir)) { res.writeHead(403).end(); return }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    if (path.extname(rawPath) && !rawPath.endsWith('.html')) { res.writeHead(404).end('Not Found'); return }
    filePath = path.join(distDir, 'index.html')
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache' })
  res.end(readFileSync(filePath))
})

bridge.listen(port, bindHost, () => console.log(`公网隧道 HTTP 桥接器已监听 http://${bindHost}:${port}（API 回源 ${apiTarget.origin}）`))
