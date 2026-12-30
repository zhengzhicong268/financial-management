/**
 * 将 S3 兼容对象存储（MinIO / 阿里云 OSS / 腾讯云 COS）桶中的附件全量导出到本地目录并生成 SHA-256 清单。
 * 用法：在 server/.env 或当前环境配置 STORAGE_DRIVER=s3 与 S3_* 后执行 `npm run backup:s3`。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const root = process.cwd()
const requireFromServer = createRequire(path.join(root, 'server', 'package.json'))
const { S3Client, ListObjectsV2Command, GetObjectCommand } = requireFromServer('@aws-sdk/client-s3')

// 简易读取 server/.env（若当前环境未显式设置同名变量）
import { readFileSync, existsSync } from 'node:fs'
const envFile = process.env.ENV_FILE || path.join(root, 'server', '.env')
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
  }
}

const endpoint = process.env.S3_ENDPOINT || ''
const bucket = process.env.S3_BUCKET || 'mingxi-attachments'
if (!endpoint || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
  console.error('请先配置 S3_ENDPOINT、S3_ACCESS_KEY_ID、S3_SECRET_ACCESS_KEY（以及可选 S3_BUCKET）')
  process.exit(1)
}

const client = new S3Client({
  endpoint,
  region: process.env.S3_REGION || 'us-east-1',
  forcePathStyle: (process.env.S3_FORCE_PATH_STYLE || 'true') !== 'false',
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
})

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = path.resolve(process.env.BACKUP_OUTPUT_DIR || path.join(root, 'backups'), `s3-attachments-${stamp}`)
mkdirSync(outDir, { recursive: true })

const manifest = { exportedAt: new Date().toISOString(), endpoint, bucket, objectCount: 0, totalBytes: 0, objects: [] }
let continuationToken
do {
  const list = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: continuationToken }))
  for (const item of list.Contents || []) {
    if (!item.Key) continue
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: item.Key }))
    const bytes = Buffer.from(await res.Body.transformToByteArray())
    const dest = path.join(outDir, item.Key)
    if (!path.resolve(dest).startsWith(`${path.resolve(outDir)}${path.sep}`)) throw new Error(`非法对象键：${item.Key}`)
    mkdirSync(path.dirname(dest), { recursive: true })
    writeFileSync(dest, bytes)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    manifest.objects.push({ key: item.Key, size: bytes.length, sha256 })
    manifest.objectCount += 1
    manifest.totalBytes += bytes.length
  }
  continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined
} while (continuationToken)

writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
console.log(`S3_ATTACHMENT_BACKUP_PASS bucket=${bucket} objects=${manifest.objectCount} bytes=${manifest.totalBytes} dir=${outDir}`)
