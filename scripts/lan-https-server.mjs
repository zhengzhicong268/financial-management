/**
 * 零 Docker 局域网 HTTPS 网关：
 * - 同源托管前端生产构建产物 dist/（SPA fallback index.html，含 pdfjs-cmaps / standard_fonts）
 * - 将 /api/* 反向代理到本地后端（默认 http://127.0.0.1:3000），透传 Cookie 与流式 multipart 上传
 * - 转发 X-Forwarded-Proto: https（配合后端 trustProxy 与 COOKIE_SECURE=true 使用）
 * - 同一端口兼容误输入 http://IP:端口：首字节嗅探，明文 HTTP 自动 302 跳转到 https://，TLS 流量正常转发
 *
 * 启动：npm run start:lan-https（可用 --port 3443 或环境变量 LAN_HTTPS_PORT 指定端口）
 */
import { createServer as createHttpsServer } from 'node:https'
import { request as httpRequest } from 'node:http'
import { createServer as createNetServer, connect as netConnect } from 'node:net'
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
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
}

function proxyApi(req, res) {
  const headers = { ...req.headers }
  headers.host = apiTarget.host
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
    if (path.extname(rawPath) && !rawPath.endsWith('.html')) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found')
      return
    }
    filePath = path.join(distDir, 'index.html')
  }
  const ext = path.extname(filePath).toLowerCase()
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=604800, immutable',
    'x-content-type-options': 'nosniff',
  })
  res.end(readFileSync(filePath))
}

// 内部 HTTPS 服务只绑定回环临时端口，由外层 net 嗅探器把 TLS 连接原样转发进来
const httpsApp = createHttpsServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (req, res) => {
  if ((req.url || '').startsWith('/api/')) return proxyApi(req, res)
  return serveStatic(req, res)
})

httpsApp.listen(0, '127.0.0.1', () => {
  const internalTlsPort = httpsApp.address().port
  const front = createNetServer((client) => {
    let settled = false
    const timer = setTimeout(() => { if (!settled) client.destroy() }, 8000)
    client.once('data', (chunk) => {
      settled = true
      clearTimeout(timer)
      if (chunk[0] === 0x16) {
        // TLS ClientHello：透明转发给内部 HTTPS 服务
        client.unshift(chunk)
        const upstream = netConnect(internalTlsPort, '127.0.0.1')
        upstream.on('error', () => client.destroy())
        client.on('error', () => upstream.destroy())
        client.pipe(upstream)
        upstream.pipe(client)
        return
      }
      // 明文 HTTP（用户直接输入 IP:端口）：解析 Host 与路径，302 到 https://
      const text = chunk.toString('latin1')
      if (/^(GET|POST|HEAD|OPTIONS|PUT|DELETE|PATCH)\s/.test(text)) {
        const lines = text.split('\r\n')
        const hostLine = lines.find((l) => l.toLowerCase().startsWith('host:'))
        const authority = hostLine ? hostLine.slice(5).trim() : `127.0.0.1:${port}`
        const reqPath = (lines[0].split(' ')[1] || '/').replace(/^https?:\/\/[^/]+/, '')
        client.end(`HTTP/1.1 302 Found\r\nLocation: https://${authority}${reqPath}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      } else {
        client.destroy()
      }
    })
    client.on('error', () => { clearTimeout(timer) })
  })

  front.listen(port, host, () => {
    const lanIps = Object.entries(os.networkInterfaces())
      .filter(([name]) => !/vmware|vbox|virtualbox|hyper-v|wsl|docker|vethernet/i.test(name))
      .flatMap(([, list]) => list || [])
      .filter((i) => i && i.family === 'IPv4' && !i.internal)
      .map((i) => i.address)
    console.log(`明晰财务 局域网 HTTPS 网关已启动（后端代理目标：${apiTarget.origin}）`)
    console.log(`  本机访问：https://127.0.0.1:${port}`)
    for (const ip of lanIps) console.log(`  局域网访问：https://${ip}:${port}（浏览器只输 IP:${port} 也会 302 自动跳到 HTTPS）`)
    console.log('  注意：若电脑连的是手机热点（如 192.168.43.x 网段），多数手机热点默认开启客户端隔离，同热点下手机无法互访；请改连普通 Wi-Fi 路由器，或使用公网隧道地址。')
    console.log('  提示：自签名证书首次打开浏览器会提示“不安全”，点「高级 → 继续前往」即可；正式公网请换用正规 CA 证书。')
  })
})
