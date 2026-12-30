/**
 * 明晰财务本地备份/恢复共享库（仅 Node 内置模块 + Docker 内 pg_dump/pg_restore + Windows 自带 tar）。
 * 安全约束：
 * - 数据库名、容器名、用户名只允许安全标识符，防止 shell/SQL 注入；备份与 manifest 绝不写入数据库密码。
 * - 归档内 manifest 记录 database.dump 与每个附件文件的 SHA-256；恢复前先逐项校验哈希。
 * - 正式覆盖数据库前自动为已有数据的当前库生成 pre-restore 兜底备份；附件仅合并不删除。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_DOCKER_PATH = 'E:\\Docker\\Docker\\resources\\bin\\docker.exe'
const TAR_BIN = fs.existsSync('C:\\Windows\\System32\\tar.exe') ? 'C:\\Windows\\System32\\tar.exe' : 'tar'

export function findDocker() {
  if (process.env.DOCKER_BIN && fs.existsSync(process.env.DOCKER_BIN)) return process.env.DOCKER_BIN
  if (fs.existsSync(DEFAULT_DOCKER_PATH)) return DEFAULT_DOCKER_PATH
  return 'docker'
}

export function parseDotEnv(content) {
  const out = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '')
    let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    } else {
      val = val.replace(/\s+#.*$/, '').trim()
    }
    out[key] = val
  }
  return out
}

export function assertIdent(name, label) {
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name)) {
    throw new Error(`${label} 不是合法的数据库/用户名标识符：${name}`)
  }
  if (['postgres', 'template0', 'template1'].includes(name)) {
    throw new Error(`${label} 不允许操作系统数据库：${name}`)
  }
  return name
}

export function assertContainerName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(name)) {
    throw new Error(`容器名不合法：${name}`)
  }
  return name
}

export function safeCleanupStage(dir) {
  const waitMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      // 不传内置 maxRetries，避免 Windows 上按指数退避长时间同步休眠
      fs.rmSync(dir, { recursive: true, force: true })
      return true
    } catch {
      waitMs(150)
    }
  }
  return false
}

export function loadDbConfig() {
  const envFile = path.join(REPO_ROOT, 'server', '.env')
  const fileEnv = fs.existsSync(envFile) ? parseDotEnv(fs.readFileSync(envFile, 'utf8')) : {}
  const databaseUrl = process.env.DATABASE_URL || fileEnv.DATABASE_URL || ''
  if (!databaseUrl) throw new Error('未找到 DATABASE_URL（请确认 server/.env 存在或在环境变量中提供）')
  const parsed = new URL(databaseUrl)
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '')).split('?')[0]
  const user = decodeURIComponent(parsed.username || 'mingxi')
  assertIdent(dbName, 'DATABASE_URL 数据库名')
  assertIdent(user, 'DATABASE_URL 用户名')
  const rawAttDir = process.env.ATTACHMENT_STORAGE_DIR || fileEnv.ATTACHMENT_STORAGE_DIR || 'storage/attachments'
  const attachmentsDir = path.isAbsolute(rawAttDir) ? rawAttDir : path.resolve(REPO_ROOT, 'server', rawAttDir)
  const container = process.env.POSTGRES_CONTAINER || 'mingxi-postgres-dev'
  assertContainerName(container)
  return { databaseUrl, dbName, user, attachmentsDir, container, dockerBin: findDocker() }
}

function runSync(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, ...options })
  if (res.error) throw new Error(`无法执行命令 ${path.basename(cmd)}：${res.error.message}`)
  return res
}

export function ensureContainerRunning(cfg, container = cfg.container) {
  assertContainerName(container)
  const res = runSync(cfg.dockerBin, ['inspect', '-f', '{{.State.Running}}', container])
  if (res.status !== 0 || String(res.stdout).trim() !== 'true') {
    throw new Error(`PostgreSQL 容器 ${container} 未在运行。请先运行 start-mingxi.bat 或 docker compose up -d postgres。`)
  }
}

export function psqlScalar(cfg, sql, { database = 'postgres', container = cfg.container, user = cfg.user } = {}) {
  assertContainerName(container)
  assertIdent(user, '数据库用户名')
  const res = runSync(cfg.dockerBin, ['exec', container, 'psql', '-U', user, '-d', database, '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql])
  if (res.status !== 0) throw new Error(`psql 查询失败：${String(res.stderr).trim()}`)
  return String(res.stdout).trim()
}

export function psqlExec(cfg, sql, { database = 'postgres', container = cfg.container, user = cfg.user } = {}) {
  assertContainerName(container)
  assertIdent(user, '数据库用户名')
  const res = runSync(cfg.dockerBin, ['exec', container, 'psql', '-U', user, '-d', database, '-v', 'ON_ERROR_STOP=1', '-c', sql])
  if (res.status !== 0) throw new Error(`psql 执行失败：${String(res.stderr).trim()}`)
  return res.stdout
}

export async function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

async function walkFiles(rootDir) {
  const results = []
  if (!fs.existsSync(rootDir)) return results
  async function walk(current, base) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      const rel = path.relative(base, full).split(path.sep).join('/')
      if (entry.isDirectory()) await walk(full, base)
      else if (entry.isFile()) results.push(rel)
    }
  }
  await walk(rootDir, rootDir)
  return results.sort()
}

function assertSafeRel(rel) {
  const norm = path.normalize(rel)
  if (path.isAbsolute(norm) || norm.startsWith('..') || rel.includes('\0')) {
    throw new Error(`备份包含不安全的相对路径：${rel}`)
  }
  return norm
}

export function queryCounts(cfg, dbName, container) {
  try {
    const sql = `SELECT json_build_object('companies',(SELECT count(*) FROM companies),'users',(SELECT count(*) FROM users),'invoices',(SELECT count(*) FROM invoices WHERE "deletedAt" IS NULL),'expenses',(SELECT count(*) FROM expenses WHERE "deletedAt" IS NULL),'reimbursements',(SELECT count(*) FROM reimbursements WHERE status <> 'CANCELLED'),'repairCases',(SELECT count(*) FROM data_repair_cases))::text`
    return JSON.parse(psqlScalar(cfg, sql, { database: dbName, container }))
  } catch {
    return {}
  }
}

export function databaseExists(cfg, dbName, container = cfg.container) {
  assertIdent(dbName, '数据库名')
  const val = psqlScalar(cfg, `SELECT count(*) FROM pg_database WHERE datname = '${dbName}'`, { database: 'postgres', container })
  return val === '1'
}

export function publicTableCount(cfg, dbName, container = cfg.container) {
  if (!databaseExists(cfg, dbName, container)) return 0
  return Number(psqlScalar(cfg, `SELECT count(*) FROM information_schema.tables WHERE table_schema='public'`, { database: dbName, container }))
}

function timestampName() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function gitCommitShort() {
  try {
    const r = runSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT })
    return r.status === 0 ? String(r.stdout).trim() : ''
  } catch { return '' }
}

/** 创建一份完整备份（pg_dump custom + 附件目录副本 + manifest.json），打包为 .tar.gz 并生成 .sha256 旁车文件。 */
export async function createBackupArchive(opts = {}) {
  const cfg = opts.cfg || loadDbConfig()
  const container = opts.container || cfg.container
  const user = opts.user || cfg.user
  const dbName = opts.dbName || cfg.dbName
  assertIdent(dbName, '备份数据库名')
  ensureContainerRunning(cfg, container)

  const outDir = path.resolve(opts.outDir || path.join(REPO_ROOT, 'backups'))
  fs.mkdirSync(outDir, { recursive: true })
  const label = String(opts.label || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)
  const prefix = label === 'pre-restore' ? 'mingxi-pre-restore' : 'mingxi-backup'
  const fileName = `${prefix}-${timestampName()}${label && label !== 'pre-restore' ? `-${label}` : ''}.tar.gz`
  const archivePath = path.join(outDir, fileName)
  if (fs.existsSync(archivePath)) throw new Error(`备份文件名冲突，请稍后一秒再试：${fileName}`)

  const stageDir = fs.mkdtempSync(path.join(outDir, '.tmp-backup-'))
  const dumpPath = path.join(stageDir, 'database.dump')
  try {
    // 1. pg_dump 自定义格式（事务级一致性快照，不阻塞线上读写）
    const dumpFd = fs.openSync(dumpPath, 'w')
    let dumpRes
    try {
      dumpRes = spawnSync(cfg.dockerBin, ['exec', container, 'pg_dump', '-U', user, '-d', dbName, '--format=custom', '--no-owner', '--no-privileges'], { stdio: ['ignore', dumpFd, 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    } finally {
      fs.closeSync(dumpFd)
    }
    if (dumpRes.status !== 0) throw new Error(`pg_dump 失败：${String(dumpRes.stderr || '').trim()}`)
    const dumpSize = fs.statSync(dumpPath).size
    if (!dumpSize) throw new Error('pg_dump 生成的数据库文件为空')

    // 2. 用 pg_restore --list 校验 dump 格式可正常被恢复工具读取
    const listFd = fs.openSync(dumpPath, 'r')
    let listRes
    try {
      listRes = spawnSync(cfg.dockerBin, ['exec', '-i', container, 'pg_restore', '--list'], { stdio: [listFd, 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    } finally {
      fs.closeSync(listFd)
    }
    if (listRes.status !== 0 || !String(listRes.stdout || '').toString().includes('TABLE')) {
      throw new Error(`pg_restore --list 校验失败，备份不可用于恢复：${String(listRes.stderr || '').toString()}`)
    }

    // 3. 复制附件目录到暂存区（若源目录存在）
    const sourceAtt = opts.attachmentsDir || cfg.attachmentsDir
    const stageAtt = path.join(stageDir, 'attachments')
    fs.mkdirSync(stageAtt, { recursive: true })
    if (fs.existsSync(sourceAtt)) fs.cpSync(sourceAtt, stageAtt, { recursive: true })
    const attRelFiles = await walkFiles(stageAtt)
    const attEntries = []
    for (const rel of attRelFiles) {
      const full = path.join(stageAtt, rel)
      attEntries.push({ path: rel, byteSize: fs.statSync(full).size, sha256: await sha256File(full) })
    }

    const dumpHash = await sha256File(dumpPath)
    const manifest = {
      format: 'mingxi-backup-v1',
      createdAt: new Date().toISOString(),
      label: label || null,
      gitCommit: gitCommitShort(),
      database: dbName,
      counts: queryCounts(cfg, dbName, container),
      databaseDump: { file: 'database.dump', byteSize: dumpSize, sha256: dumpHash },
      attachments: { fileCount: attEntries.length, totalBytes: attEntries.reduce((s, f) => s + f.byteSize, 0), files: attEntries },
    }
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

    // 4. 打包 .tar.gz 并校验归档可列出内容
    const tarRes = runSync(TAR_BIN, ['-czf', archivePath, '-C', stageDir, 'database.dump', 'manifest.json', 'attachments'])
    if (tarRes.status !== 0) throw new Error(`tar 打包失败：${String(tarRes.stderr).trim()}`)
    const verifyTar = runSync(TAR_BIN, ['-tzf', archivePath])
    if (verifyTar.status !== 0 || !String(verifyTar.stdout).includes('manifest.json') || !String(verifyTar.stdout).includes('database.dump')) {
      throw new Error('生成的 .tar.gz 归档完整性检查失败')
    }

    const archiveSha = await sha256File(archivePath)
    const shaPath = `${archivePath}.sha256`
    fs.writeFileSync(shaPath, `${archiveSha}  ${fileName}\n`, 'utf8')

    const pruned = typeof opts.keep === 'number' && opts.keep > 0 ? pruneOldBackups(outDir, opts.keep) : []
    return { archivePath, shaPath, sha256: archiveSha, byteSize: fs.statSync(archivePath).size, manifest, pruned }
  } finally {
    safeCleanupStage(stageDir)
  }
}

/** 只清理标准 mingxi-backup-* 备份以保留最近 keep 份，绝不清理 pre-restore 兜底备份。 */
export function pruneOldBackups(outDir, keep) {
  if (!fs.existsSync(outDir)) return []
  const candidates = fs.readdirSync(outDir).filter((name) => /^mingxi-backup-\d{8}-\d{6}(-[A-Za-z0-9_-]+)?\.tar\.gz$/.test(name)).sort().reverse()
  const toRemove = candidates.slice(keep)
  for (const name of toRemove) {
    fs.rmSync(path.join(outDir, name), { force: true })
    fs.rmSync(path.join(outDir, `${name}.sha256`), { force: true })
  }
  return toRemove
}

export async function readManifestAndVerify(archivePath) {
  const resolved = path.resolve(archivePath)
  if (!fs.existsSync(resolved)) throw new Error(`备份文件不存在：${resolved}`)
  const isDir = fs.statSync(resolved).isDirectory()
  const stageDir = isDir ? resolved : fs.mkdtempSync(path.join(path.dirname(resolved), '.tmp-restore-verify-'))
  try {
    if (!isDir) {
      const sidecar = `${resolved}.sha256`
      if (fs.existsSync(sidecar)) {
        const expected = fs.readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0]
        const actual = await sha256File(resolved)
        if (expected && expected !== actual) throw new Error('压缩包 SHA-256 与 .sha256 校验文件不一致，文件可能已损坏或被改动')
      }
      const tarRes = runSync(TAR_BIN, ['-xzf', resolved, '-C', stageDir])
      if (tarRes.status !== 0) throw new Error(`解压失败（压缩包可能损坏）：${String(tarRes.stderr).trim()}`)
    }
    return await verifyExtractedStage(stageDir)
  } catch (err) {
    if (!isDir) safeCleanupStage(stageDir)
    throw err
  }
}

async function verifyExtractedStage(stageDir) {
  try {
    const manifestPath = path.join(stageDir, 'manifest.json')
    const dumpPath = path.join(stageDir, 'database.dump')
    if (!fs.existsSync(manifestPath) || !fs.existsSync(dumpPath)) throw new Error('备份包内缺少 manifest.json 或 database.dump')
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    if (manifest.format !== 'mingxi-backup-v1') throw new Error(`不支持的备份格式标识：${manifest.format}`)
    const dumpHash = await sha256File(dumpPath)
    if (manifest.databaseDump?.sha256 !== dumpHash) throw new Error('database.dump 的 SHA-256 与 manifest 记录不一致，备份不完整')
    for (const entry of manifest.attachments?.files || []) {
      const rel = assertSafeRel(entry.path)
      const full = path.join(stageDir, 'attachments', rel)
      if (!fs.existsSync(full)) throw new Error(`备份包缺少附件文件：${entry.path}`)
      const actualHash = await sha256File(full)
      if (actualHash !== entry.sha256) throw new Error(`附件哈希校验失败：${entry.path}`)
    }
    return { stageDir, manifest, cleanup: () => safeCleanupStage(stageDir) }
  } catch (err) {
    safeCleanupStage(stageDir)
    throw err
  }
}
