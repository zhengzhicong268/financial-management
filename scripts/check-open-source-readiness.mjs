import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const selfPath = 'scripts/check-open-source-readiness.mjs'
const files = execFileSync('git', ['ls-files'], { encoding: 'utf-8' }).split('\n').filter(Boolean)
const errors = []
const warnings = []

const forbiddenPathRules = [
  { test: /(^|\/)\.env($|\.(?!example$).+$)/i, label: '真实 .env 环境文件' },
  { test: /(^|\/)\.env\.(production|prod|staging|local)/i, label: '环境配置 .env.*' },
  { test: /\.(pem|key|pfx|p12|keystore|jks)$/i, label: '私钥或证书密钥文件' },
  { test: /^(certs|backups|verification|tools)\//, label: '本地证书/备份/验证产物/工具缓存目录' },
  { test: /^server\/storage\//, label: '服务端本地上传的原始发票存储目录' },
  { test: /^test-data\/invoice-samples\/(files\/|.*\.local\.)/, label: '真实发票样本或本地标注' },
  { test: /^downloads\/.*\.(exe|apk|dmg|zip)$/i, label: '客户端安装包构建产物（应通过 Release 分发而非入库）' },
]

const binaryExt = /\.(png|jpe?g|gif|webp|ico|icns|woff2?|ttf|otf|eot|pdf|zip|gz|7z|mp4|webm)$/i
const secretPatterns = [
  { re: new RegExp(['-----BEGIN ', '[A-Z ]*', 'PRIVATE KEY', '-----'].join('')), label: 'PEM 私钥块' },
  { re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/, label: '疑似大模型/API 密钥' },
  { re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, label: '疑似 GitHub Token' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/, label: '疑似 GitHub 细粒度令牌' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: '疑似 AWS Access Key' },
]

for (const file of files) {
  for (const rule of forbiddenPathRules) {
    if (rule.test.test(file)) errors.push(`[路径风险] ${file} 属于${rule.label}`)
  }
  let stat
  try { stat = statSync(file) } catch { continue }
  if (stat.size > 5 * 1024 * 1024) {
    errors.push(`[大文件风险] ${file} 体积 ${(stat.size / 1024 / 1024).toFixed(2)} MB，超过 5 MB`)
  }
  if (file === selfPath || binaryExt.test(file) || file.endsWith('package-lock.json')) continue
  let content
  try { content = readFileSync(file, 'utf-8') } catch { continue }
  if (content.includes('\u0000')) continue
  for (const pattern of secretPatterns) {
    if (pattern.re.test(content)) errors.push(`[密钥风险] ${file} 命中${pattern.label}`)
  }
}

try {
  const license = readFileSync('LICENSE', 'utf-8')
  if (!license.includes('Permission is hereby granted, free of charge')) errors.push('LICENSE 缺少 MIT 正文')
  if (!license.includes('No Claude') || !license.includes('Claude User')) errors.push('LICENSE 缺少 No Claude 附加条款')
} catch {
  errors.push('根目录缺少 LICENSE 文件')
}

for (const w of warnings) console.warn(`WARN ${w}`)
if (errors.length) {
  console.error(`OPEN_SOURCE_CHECK_FAIL count=${errors.length}`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}
console.log(`OPEN_SOURCE_CHECK_PASS trackedFiles=${files.length} checkedSecrets=${files.length - 1}`)
