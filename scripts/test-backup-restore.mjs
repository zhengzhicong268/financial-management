#!/usr/bin/env node
/**
 * 备份与恢复端到端自测（只在一次性临时数据库和临时附件目录上运行，绝不触碰 mingxi_dev 业务数据）。
 * 运行：npm run test:backup
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dockerBin = fs.existsSync('E:\\Docker\\Docker\\resources\\bin\\docker.exe') ? 'E:\\Docker\\Docker\\resources\\bin\\docker.exe' : 'docker'
const container = process.env.POSTGRES_CONTAINER || 'mingxi-postgres-dev'
const rand = Math.random().toString(36).slice(2, 8)
const dbA = `mingxi_bktest_a_${rand}`
const dbB = `mingxi_bktest_b_${rand}`
const baseUrl = `postgresql://mingxi:dev-only-password@127.0.0.1:5432`
const urlA = `${baseUrl}/${dbA}?schema=public`
const attDir = path.join(root, 'verification', `tmp-bk-att-${rand}`)
const backupsDir = path.join(root, 'verification', `tmp-bk-out-${rand}`)
fs.mkdirSync(path.join(attDir, 'sub'), { recursive: true })
fs.mkdirSync(backupsDir, { recursive: true })

let checks = 0
function assert(cond, msg) { checks++; if (!cond) throw new Error(`[check ${checks}] ${msg}`) }

function runNode(args, env = {}, cwd = root) {
  const res = spawnSync(process.execPath, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { status: res.status, out: `${res.stdout || ''}\n${res.stderr || ''}`, stdout: res.stdout || '' }
}

function dockerPsql(db, sql) {
  const res = spawnSync(dockerBin, ['exec', container, 'psql', '-U', 'mingxi', '-d', db, '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql], { encoding: 'utf8' })
  if (res.status !== 0) throw new Error(`psql 失败：${res.stderr}`)
  return String(res.stdout).trim()
}

function runBackup(args) {
  const r = runNode(['scripts/backup-local.mjs', ...args], { DATABASE_URL: urlA, ATTACHMENT_STORAGE_DIR: attDir })
  assert(r.status === 0, `备份脚本执行失败：${r.out}`)
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('RESULT_JSON '))
  return line ? JSON.parse(line.slice('RESULT_JSON '.length)) : null
}

function runRestore(args) {
  const r = runNode(['scripts/restore-local.mjs', ...args], { DATABASE_URL: urlA, ATTACHMENT_STORAGE_DIR: attDir })
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('RESULT_JSON '))
  return { status: r.status, out: r.out, json: line ? JSON.parse(line.slice('RESULT_JSON '.length)) : null }
}

function dropDbIfExists(db) {
  spawnSync(dockerBin, ['exec', container, 'psql', '-U', 'mingxi', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`], { stdio: 'ignore' })
}

let summaryCompanyName = ''
try {
  // 0. 准备一次性数据库 A（真实跑 Prisma 迁移 + 种子脚本）与临时附件
  const createRes = spawnSync(dockerBin, ['exec', container, 'createdb', '-U', 'mingxi', dbA], { encoding: 'utf8' })
  assert(createRes.status === 0, `创建临时数据库 ${dbA} 失败：${createRes.stderr}`)
  const mig = runNode(['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { DATABASE_URL: urlA }, path.join(root, 'server'))
  assert(mig.status === 0, `临时库执行 Prisma 迁移失败：${mig.out.slice(-500)}`)
  const seed = runNode(['scripts/seed-dev.mjs'], { DATABASE_URL: urlA, SEED_DEFAULT_PASSWORD: 'Mingxi123456' }, path.join(root, 'server'))
  assert(seed.status === 0, `临时库执行种子脚本失败：${seed.out.slice(-500)}`)
  summaryCompanyName = dockerPsql(dbA, 'SELECT name FROM companies LIMIT 1')
  fs.writeFileSync(path.join(attDir, 'att-1.pdf'), '%PDF-1.4 backup attachment one')
  fs.writeFileSync(path.join(attDir, 'sub', 'att-2.txt'), 'original-attachment-content')
  console.log('== 临时测试库与附件准备就绪 ==')

  // 1. 备份
  const b1 = runBackup(['--out', backupsDir, '--db', dbA, '--label', 'seeded', '--keep', '0', '--json'])
  assert(b1 && fs.existsSync(b1.archivePath) && fs.existsSync(b1.shaPath), '备份未生成 .tar.gz 或 .sha256 文件')
  assert(b1.counts.invoices > 0 && b1.attachmentCount === 2, `备份 manifest 统计异常：${JSON.stringify(b1)}`)

  // 2. 备份后篡改数据库与附件，并新增备份后文件
  dockerPsql(dbA, `UPDATE companies SET name = '篡改后的临时公司XYZ' WHERE name = '${summaryCompanyName.replace(/'/g, "''")}'`)
  fs.rmSync(path.join(attDir, 'att-1.pdf'), { force: true })
  fs.writeFileSync(path.join(attDir, 'sub', 'att-2.txt'), 'CORRUPTED-LOCAL-CONTENT')
  fs.writeFileSync(path.join(attDir, 'post-backup-new.txt'), 'NEW-FILE-CREATED-AFTER-BACKUP')

  // 3. 不加 --yes 干跑预检：不改数据库、不生成 pre-restore 备份
  const dry = runRestore(['--file', b1.archivePath, '--db', dbA, '--out-dir', backupsDir, '--json'])
  assert(dry.status === 0 && dry.json?.mode === 'DRY_RUN', `干跑预检失败：${dry.out}`)
  assert(dockerPsql(dbA, 'SELECT name FROM companies LIMIT 1') === '篡改后的临时公司XYZ', '干跑模式竟然改写了数据库内容')
  assert(fs.readdirSync(backupsDir).every((n) => !n.startsWith('mingxi-pre-restore')), '干跑模式不应产生 pre-restore 兜底备份')

  // 4. 加 --yes 正式恢复：自动 pre-restore 兜底、行数恢复、附件合并修复且保留新文件
  const real = runRestore(['--file', b1.archivePath, '--db', dbA, '--out-dir', backupsDir, '--yes', '--json'])
  assert(real.status === 0 && real.json?.mode === 'EXECUTED', `正式恢复失败：${real.out}`)
  assert(real.json.preBackupPath && fs.existsSync(real.json.preBackupPath), '恢复前未自动创建 pre-restore 兜底备份文件')
  assert(dockerPsql(dbA, 'SELECT name FROM companies LIMIT 1') === summaryCompanyName, '恢复后公司名未还原为备份时状态')
  assert(dockerPsql(dbA, 'SELECT count(*) FROM invoices WHERE "deletedAt" IS NULL') === String(b1.counts.invoices), '恢复后未删除发票行数与备份不一致')
  assert(fs.readFileSync(path.join(attDir, 'att-1.pdf'), 'utf8') === '%PDF-1.4 backup attachment one', '备份后被删的附件未被找回')
  assert(fs.readFileSync(path.join(attDir, 'sub', 'att-2.txt'), 'utf8') === 'original-attachment-content', '被篡改的附件未被校验哈希后修复')
  assert(fs.readFileSync(path.join(attDir, 'post-backup-new.txt'), 'utf8') === 'NEW-FILE-CREATED-AFTER-BACKUP', '备份后新产生的附件文件被恢复流程误删')

  // 5. 跨库恢复演练：恢复到全新目标库 dbB（--no-attachments）
  const cross = runRestore(['--file', b1.archivePath, '--db', dbB, '--out-dir', backupsDir, '--yes', '--no-attachments', '--json'])
  assert(cross.status === 0 && cross.json?.restoredCounts?.invoices === b1.counts.invoices, `跨库恢复到新库失败：${cross.out}`)
  assert(cross.json.preBackupPath === null, '恢复到全新空库不应触发多余兜底备份')

  // 6. 损坏/篡改检测：旁车 SHA-256 不匹配时拒绝恢复且不改目标库
  const badCopy = path.join(backupsDir, 'tampered-copy.tar.gz')
  const origBytes = fs.readFileSync(b1.archivePath)
  const tampered = Buffer.from(origBytes)
  tampered[tampered.length - 10] ^= 0xff
  fs.writeFileSync(badCopy, tampered)
  fs.copyFileSync(b1.shaPath, `${badCopy}.sha256`) // 旁车里仍是原压缩包哈希
  const badRes = runRestore(['--file', badCopy, '--db', dbA, '--out-dir', backupsDir, '--yes', '--json'])
  assert(badRes.status !== 0 && badRes.out.includes('SHA-256'), `篡改备份包未被 SHA-256 校验拦截：${badRes.out}`)
  assert(dockerPsql(dbA, 'SELECT name FROM companies LIMIT 1') === summaryCompanyName, '损坏备份被拒绝后目标库仍应保持恢复后原状')

  // 7. 保留策略：--keep 2 只清理标准备份，pre-restore 兜底备份一个不删
  runBackup(['--out', backupsDir, '--db', dbA, '--label', 'k1', '--keep', '0', '--json'])
  runBackup(['--out', backupsDir, '--db', dbA, '--label', 'k2', '--keep', '2', '--json'])
  runBackup(['--out', backupsDir, '--db', dbA, '--label', 'k3', '--keep', '2', '--json'])
  const names = fs.readdirSync(backupsDir)
  const stdBackups = names.filter((n) => /^mingxi-backup-.*\.tar\.gz$/.test(n))
  const preBackups = names.filter((n) => n.startsWith('mingxi-pre-restore-') && n.endsWith('.tar.gz'))
  assert(stdBackups.length === 2, `保留策略未把标准备份裁剪到 2 份：${stdBackups.join(',')}`)
  assert(preBackups.length >= 1, '保留策略误删了 pre-restore 兜底备份')

  console.log(`BACKUP_RESTORE_TEST_PASS checks=${checks}`)
} catch (err) {
  console.error('TEST_ORIGINAL_FAILURE:', err?.stack || err)
  throw err
} finally {
  const { safeCleanupStage, loadDbConfig, psqlExec } = await import('./lib/local-backup.mjs')
  const cfg = loadDbConfig()
  try { psqlExec(cfg, 'DROP DATABASE IF EXISTS "' + dbA + '" WITH (FORCE)', { database: 'postgres' }) } catch {}
  try { psqlExec(cfg, 'DROP DATABASE IF EXISTS "' + dbB + '" WITH (FORCE)', { database: 'postgres' }) } catch {}
  safeCleanupStage(attDir)
  safeCleanupStage(backupsDir)
}
