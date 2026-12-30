/**
 * 免 Docker 下载官方 MinIO 服务端二进制到 tools/minio/（已 gitignore），方便本机直接体验对象存储。
 * Windows 优先走国内镜像 dl.minio.org.cn；其他平台走官方 dl.min.io。
 */
import { createWriteStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { spawnSync } from 'node:child_process'

const root = process.cwd()
const dir = path.join(root, 'tools', 'minio')
mkdirSync(dir, { recursive: true })

let url, outFile, cmdArgs
if (process.platform === 'win32') {
  outFile = path.join(dir, 'minio.exe')
  url = process.env.MINIO_DOWNLOAD_URL || 'https://dl.minio.org.cn/server/minio/release/windows-amd64/minio.exe'
  cmdArgs = [outFile, ['--version']]
} else {
  outFile = path.join(dir, 'minio')
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64'
  url = process.env.MINIO_DOWNLOAD_URL || `https://dl.min.io/server/minio/release/${process.platform === 'darwin' ? 'darwin' : 'linux'}-${arch}/minio`
  cmdArgs = [outFile, ['--version']]
}

if (existsSync(outFile) && statSync(outFile).size > 50 * 1024 * 1024) {
  console.log(`已存在 MinIO 二进制：${outFile}`)
} else {
  console.log(`正在下载 MinIO：${url}`)
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`下载失败：HTTP ${res.status}`)
  const tmp = `${outFile}.part`
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
    rmSync(outFile, { force: true })
    const { renameSync, chmodSync } = await import('node:fs')
    renameSync(tmp, outFile)
    if (process.platform !== 'win32') chmodSync(outFile, 0o755)
  } finally {
    rmSync(tmp, { force: true })
  }
}

const v = spawnSync(cmdArgs[0], cmdArgs[1], { encoding: 'utf8' })
if (v.status !== 0) throw new Error(`MinIO 二进制校验失败：${v.stderr || v.error?.message}`)
console.log(`MinIO 就绪：${v.stdout.trim()}`)
console.log(`保存位置：${outFile}`)
console.log('启动本机 MinIO 开发实例：npm run start:minio')
