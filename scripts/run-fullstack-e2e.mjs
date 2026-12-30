/** 一键执行：一次性 PostgreSQL 测试库 + 真实后端(3001) + 真实 HTTP 冒烟 + Vite 前端(5174) + Playwright UI E2E。 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { rmSync } from 'node:fs'

const root = process.cwd()
const serverDir = path.join(root, 'server')
const suffix = Math.random().toString(36).slice(2, 8).toLowerCase().replace(/[^a-z0-9]/g, 'x')
const dbName = `mingxi_e2e_${suffix}xyz`.replace(/[^a-z0-9_]/g, '')
const dbBaseUrl = (process.env.E2E_DB_BASE_URL || 'postgresql://mingxi:dev-only-password@127.0.0.1:5432').replace(/\/+$/, '')
const databaseUrl = `${dbBaseUrl}/${dbName}?schema=public`
const bootstrapToken = `e2e-token-${randomBytes(24).toString('hex')}`
const dockerBin = 'E:\\Docker\\Docker\\resources\\bin\\docker.exe'
const docker = existsSync(dockerBin) ? dockerBin : 'docker'
const pgContainer = process.env.E2E_PG_CONTAINER || 'mingxi-postgres-dev'
const children = []
const attachmentStorageDir = path.join(root, 'verification', `tmp-attachments-${suffix}`)

function runCmd(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (r.status !== 0) throw new Error(`命令失败：${cmd} ${args.join(' ')}`)
}

function runNode(scriptArgs, opts = {}) {
  runCmd(process.execPath, scriptArgs, opts)
}

function startChild(scriptArgs, cwd, env) {
  const child = spawn(process.execPath, scriptArgs, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (d) => process.stdout.write(`[child] ${d}`))
  child.stderr.on('data', (d) => process.stderr.write(`[child-err] ${d}`))
  children.push(child)
  return child
}

async function waitHttp(url, timeoutMs = 40000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 800))
  }
  throw new Error(`服务未在预期时间内就绪：${url}`)
}

let apiChild = null
let webChild = null
try {
  console.log(`== 创建一次性测试数据库 ${dbName} ==`)
  runCmd(docker, ['exec', pgContainer, 'createdb', '-U', 'mingxi', dbName])

  const serverEnv = { ...process.env, DATABASE_URL: databaseUrl }
  console.log('== 执行前端工具纯算法单元测试 ==')
  runNode(['./server/node_modules/tsx/dist/cli.mjs', '--test', 'scripts/test-finance-tools.ts'], { cwd: root, env: process.env })
  runNode(['./server/node_modules/tsx/dist/cli.mjs', '--test', 'scripts/test-image-compress.ts'], { cwd: root, env: process.env })
  runNode(['./server/node_modules/tsx/dist/cli.mjs', '--test', 'scripts/test-ofd-and-bank.ts'], { cwd: root, env: process.env })
  runNode(['./server/node_modules/tsx/dist/cli.mjs', '--test', 'scripts/test-vouchers.ts'], { cwd: root, env: process.env })

  console.log('== 编译最新后端代码 ==')
  runNode(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { cwd: serverDir, env: serverEnv })

  console.log('== 执行 Prisma 迁移 ==')
  runNode(['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { cwd: serverDir, env: serverEnv })

  apiChild = startChild(['dist/main.js'], serverDir, {
    DATABASE_URL: databaseUrl, PORT: '3001', HOST: '127.0.0.1', BOOTSTRAP_ADMIN_TOKEN: bootstrapToken, ATTACHMENT_STORAGE_DIR: attachmentStorageDir, POSTGRES_CONTAINER: pgContainer,
    BACKUP_OUTPUT_DIR: path.join(root, 'verification', `tmp-backup-out-${suffix}`), AUTO_BACKUP_CONFIG_PATH: path.join(root, 'verification', `tmp-auto-backup-${suffix}.json`),
  })
  await waitHttp('http://127.0.0.1:3001/api/v1/health/ready')
  console.log('== 后端就绪，运行 HTTP 账务冒烟测试 ==')
  runNode(['scripts/smoke-ledger.mjs'], { cwd: serverDir, env: { ...serverEnv, BASE_URL: 'http://127.0.0.1:3001', BOOTSTRAP_TOKEN: bootstrapToken } })

  webChild = startChild(['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5174', '--strictPort'], root, {
    API_PROXY_TARGET: 'http://127.0.0.1:3001',
  })
  await waitHttp('http://127.0.0.1:5174/')
  console.log('== 前端就绪，运行 Playwright 浏览器端到端测试 ==')
  runNode(['scripts/verify-backend-ui.mjs'], { env: { ...process.env, DATABASE_URL: databaseUrl, BASE_URL: 'http://127.0.0.1:5174' } })
  console.log('ALL_FULLSTACK_E2E_PASS')
} finally {
  for (const child of [webChild, apiChild]) {
    if (child && child.exitCode === null) {
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        else child.kill('SIGTERM')
      } catch { /* ignore */ }
    }
  }
  await new Promise((r) => setTimeout(r, 1500))
  spawnSync(docker, ['exec', pgContainer, 'psql', '-U', 'mingxi', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`], { stdio: 'ignore' })
  rmSync(attachmentStorageDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 })
  rmSync(path.join(root, 'verification', `tmp-backup-out-${suffix}`), { recursive: true, force: true })
  rmSync(path.join(root, 'verification', `tmp-auto-backup-${suffix}.json`), { force: true })
}
