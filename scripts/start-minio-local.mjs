/**
 * 启动本机 MinIO 开发实例（默认 127.0.0.1:9000，控制台 http://127.0.0.1:9001）。
 * 数据持久化在 tools/minio-data（已 gitignore）。
 */
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import path from 'node:path'

const root = process.cwd()
const bin = process.env.MINIO_BIN || path.join(root, 'tools', 'minio', process.platform === 'win32' ? 'minio.exe' : 'minio')
if (!existsSync(bin)) {
  console.error('未找到 MinIO 二进制，请先执行：npm run setup:minio（或使用 Docker 启动 MinIO）')
  process.exit(1)
}
const port = process.env.MINIO_API_PORT || '9000'
const consolePort = process.env.MINIO_CONSOLE_PORT || '9001'
const rootUser = process.env.MINIO_ROOT_USER || 'mingxiadmin'
const rootPassword = process.env.MINIO_ROOT_PASSWORD || 'MingxiMinioDev123456'
const dataDir = process.env.MINIO_DATA_DIR || path.join(root, 'tools', 'minio-data')

const child = spawn(bin, ['server', dataDir, '--address', `127.0.0.1:${port}`, '--console-address', `127.0.0.1:${consolePort}`], {
  stdio: 'inherit',
  env: { ...process.env, MINIO_ROOT_USER: rootUser, MINIO_ROOT_PASSWORD: rootPassword },
})
child.on('exit', (code) => process.exit(code ?? 0))

console.log(`MinIO API: http://127.0.0.1:${port}`)
console.log(`MinIO 控制台: http://127.0.0.1:${consolePort}（账号 ${rootUser}）`)
console.log('若要让后端把附件存到这里，在 server/.env 设置：')
console.log(`STORAGE_DRIVER=s3\nS3_ENDPOINT=http://127.0.0.1:${port}\nS3_BUCKET=mingxi-attachments\nS3_ACCESS_KEY_ID=${rootUser}\nS3_SECRET_ACCESS_KEY=${rootPassword}\nS3_FORCE_PATH_STYLE=true`)
