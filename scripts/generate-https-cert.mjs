/**
 * 生成局域网/自部署 HTTPS 证书（纯 JS selfsigned，无需系统 openssl）。
 * 输出：certs/privkey.pem、certs/fullchain.pem（有效期 365 天，避免 Chrome 对超过 398 天证书报 NET::ERR_CERT_VALIDITY_TOO_LONG）。
 * 用法：
 *   npm run cert:generate
 *   node scripts/generate-https-cert.mjs --domain finance.example.com --ip 192.168.1.50
 * 正式公网环境可把云厂商签发的正规 CA 证书内容分别覆盖到这两个文件后重启网关/Nginx，浏览器即无证书警告。
 */
import { createRequire } from 'node:module'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { networkInterfaces } from 'node:os'

const require = createRequire(import.meta.url)
const selfsigned = require('selfsigned')

const args = process.argv.slice(2)
function collect(flag) {
  const out = []
  for (let i = 0; i < args.length; i++) if (args[i] === flag && args[i + 1]) out.push(args[i + 1])
  return out
}

const outDir = path.resolve(process.env.CERT_DIR || path.join(process.cwd(), 'certs'))
const keyPath = path.join(outDir, 'privkey.pem')
const certPath = path.join(outDir, 'fullchain.pem')
if (existsSync(keyPath) && existsSync(certPath) && !args.includes('--force')) {
  console.log(`证书已存在（如需重新生成加 --force）：${certPath}`)
  process.exit(0)
}

const ips = new Set(['127.0.0.1', ...collect('--ip')])
for (const list of Object.values(networkInterfaces())) {
  for (const item of list || []) {
    if (item.family === 'IPv4' && !item.internal) ips.add(item.address)
  }
}
const dnsNames = new Set(['localhost', ...collect('--domain')])
const altNames = [
  ...[...dnsNames].map((dns) => ({ type: 2, value: dns })),
  ...[...ips].map((ip) => ({ type: 7, ip })),
]

const days = Number(process.env.CERT_DAYS || 365)
const pems = await selfsigned.generate([{ name: 'commonName', value: [...dnsNames][0] || 'mingxi.local' }], {
  algorithm: 'sha256',
  keySize: 2048,
  days,
  extensions: [
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames },
  ],
})

mkdirSync(outDir, { recursive: true })
writeFileSync(keyPath, pems.private, { mode: 0o600 })
writeFileSync(certPath, pems.cert)
try { chmodSync(keyPath, 0o600) } catch { /* Windows 忽略权限位 */ }

console.log(`HTTPS 证书已生成（有效期 ${days} 天）：`)
console.log(`  私钥：${keyPath}`)
console.log(`  证书：${certPath}`)
console.log(`  SAN IP：${[...ips].join(', ')}`)
console.log(`  SAN DNS：${[...dnsNames].join(', ')}`)
