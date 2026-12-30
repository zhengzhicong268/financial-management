/**
 * 一键初始化生产部署配置：
 * - 生成 .env.production（强随机 POSTGRES_PASSWORD、BOOTSTRAP_ADMIN_TOKEN）
 * - 自动生成包含域名与本机 IP SAN 的 HTTPS 证书（certs/）
 * 用法：node scripts/init-production.mjs --domain finance.example.com [--ip 1.2.3.4] [--force-cert]
 */
import { writeFileSync, existsSync, copyFileSync } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const root = process.cwd()
const args = process.argv.slice(2)
const getArg = (name, def = '') => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const domain = getArg('--domain', 'localhost')
const extraIp = getArg('--ip', '')

const envPath = path.join(root, '.env.production')
if (!existsSync(envPath)) {
  copyFileSync(path.join(root, 'deploy/env.production.example'), envPath)
  const pgPassword = randomBytes(24).toString('hex')
  const bootToken = randomBytes(32).toString('hex')
  const minioPass = randomBytes(24).toString('hex')
  let content = (await import('node:fs')).readFileSync(envPath, 'utf8')
  content = content
    .replace(/^DOMAIN=.*/m, `DOMAIN=${domain}`)
    .replace('POSTGRES_PASSWORD=请替换为强随机密码', `POSTGRES_PASSWORD=${pgPassword}`)
    .replace('BOOTSTRAP_ADMIN_TOKEN=请替换为至少32位随机初始化令牌', `BOOTSTRAP_ADMIN_TOKEN=${bootToken}`)
    .replace('MINIO_ROOT_PASSWORD=请替换为强随机密码', `MINIO_ROOT_PASSWORD=${minioPass}`)
  writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 })
  console.log(`已生成 ${envPath}（含强随机数据库密码与初始化令牌，不会提交 Git）`)
} else {
  console.log('检测到已有 .env.production，保留现有密码不覆盖')
}

const certArgs = ['scripts/generate-https-cert.mjs', '--domain', domain]
if (extraIp) certArgs.push('--ip', extraIp)
if (args.includes('--force-cert')) certArgs.push('--force')
const r = spawnSync(process.execPath, certArgs, { cwd: root, stdio: 'inherit' })
if (r.status !== 0) process.exit(r.status || 1)

console.log('\n下一步：')
console.log(`  1. 公网正式使用：将云厂商签发的证书覆盖 certs/fullchain.pem 与 certs/privkey.pem，并把 .env.production 中 DOMAIN 改为正式域名`)
console.log(`  2. 构建并启动：docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build`)
console.log(`  3. 首次空库初始化：使用 BOOTSTRAP_ADMIN_TOKEN 调用 /api/v1/auth/bootstrap 创建首个公司与 admin`)
