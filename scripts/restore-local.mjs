#!/usr/bin/env node
/**
 * 明晰财务本地恢复 CLI（安全版）：
 * - 不加 --yes：只做干跑预检（校验压缩包 SHA-256、解压内每个文件哈希、打印计划），绝不改动数据库或附件目录。
 * - 加 --yes：先为已有数据的当前库自动做一次 pre-restore 兜底备份，再重建目标库并用 pg_restore 恢复，
 *   最后恢复并核对行数、合并补齐缺失附件（绝不删除备份后新产生的文件）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  assertIdent, assertContainerName, createBackupArchive, databaseExists, ensureContainerRunning,
  loadDbConfig, publicTableCount, psqlExec, queryCounts, readManifestAndVerify, REPO_ROOT, sha256File,
} from './lib/local-backup.mjs'

function parseArgs(argv) {
  const opts = { yes: false, noAttachments: false, skipPreBackup: false, json: false, outDir: path.join(REPO_ROOT, 'backups') }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') {
      console.log(`用法：node scripts/restore-local.mjs --file <备份.tar.gz> [选项]
  --file <路径>          备份 .tar.gz 文件路径（必填）
  --db <数据库名>        要恢复到哪个数据库（默认恢复回 server/.env 的原数据库；也可填一个全新库名做异地演练）
  --container <容器名>   PostgreSQL 容器名（默认 mingxi-postgres-dev）
  --yes                  真正执行恢复（不加该参数时只做干跑预检，不改任何数据）
  --no-attachments       只恢复数据库，不恢复附件文件
  --skip-pre-backup      跳过恢复前自动兜底备份（不推荐，仅测试脚本使用）
  --out-dir <目录>       自动兜底备份与临时校验目录的父目录（默认 ./backups）
  --json                 最后一行输出 RESULT_JSON 摘要`)
      process.exit(0)
    } else if (a === '--file') opts.file = argv[++i]
    else if (a === '--db') opts.dbName = argv[++i]
    else if (a === '--container') opts.container = argv[++i]
    else if (a === '--out-dir') opts.outDir = path.resolve(argv[++i])
    else if (a === '--yes') opts.yes = true
    else if (a === '--no-attachments') opts.noAttachments = true
    else if (a === '--skip-pre-backup') opts.skipPreBackup = true
    else if (a === '--json') opts.json = true
    else throw new Error(`未知参数：${a}`)
  }
  return opts
}

try {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.file) throw new Error('必须通过 --file 指定备份包路径（可先运行 npm run backup:local 生成备份）')
  const cfg = loadDbConfig()
  const container = opts.container || cfg.container
  assertContainerName(container)
  const targetDb = assertIdent(opts.dbName || cfg.dbName, '目标数据库名')
  ensureContainerRunning(cfg, container)

  const verify = await readManifestAndVerify(opts.file)
  try {
    const { manifest, stageDir } = verify
    const targetExists = databaseExists(cfg, targetDb, container)
    const targetTables = publicTableCount(cfg, targetDb, container)
    const summary = {
      mode: opts.yes ? 'EXECUTE' : 'DRY_RUN',
      archiveFile: path.resolve(opts.file),
      sourceDatabase: manifest.database,
      sourceCreatedAt: manifest.createdAt,
      targetDatabase: targetDb,
      container,
      targetExists,
      targetPublicTables: targetTables,
      sourceCounts: manifest.counts,
      attachmentFilesInBackup: manifest.attachments?.fileCount || 0,
      willBackupAttachments: !opts.noAttachments,
    }

    if (!opts.yes) {
      console.log('=== 恢复干跑预检（MODE=DRY_RUN）===')
      console.log(`✔ 压缩包与内部文件 SHA-256 校验全部通过：${summary.archiveFile}`)
      console.log(`  备份生成时间：${summary.sourceCreatedAt}，源库名：${summary.sourceDatabase}`)
      console.log(`  计划恢复到目标库：${targetDb}（当前${targetExists ? `已存在，含 ${targetTables} 张表` : '不存在，将新建'}）`)
      console.log(`  备份数据行数：${JSON.stringify(summary.sourceCounts)}`)
      if (!opts.noAttachments) console.log(`  附件策略：合并补齐备份中的 ${summary.attachmentFilesInBackup} 个文件（不会删除目标目录中备份后新产生的文件）`)
      console.log('⚠ 本次为预检模式，未修改任何数据。确认无误后加 --yes 参数重新执行才会真正恢复。')
      if (opts.json) console.log(`RESULT_JSON ${JSON.stringify(summary)}`)
      process.exit(0)
    }

    // 1. 若目标库已有数据，先做兜底备份（保证可后悔）
    let preBackupPath = null
    if (targetTables > 0 && !opts.skipPreBackup) {
      const pre = await createBackupArchive({
        cfg, container, dbName: targetDb, outDir: opts.outDir, label: 'pre-restore', keep: 0,
      })
      preBackupPath = pre.archivePath
      console.log(`✔ 覆盖前已自动备份当前目标库到兜底包：${preBackupPath}`)
    }

    // 2. 关闭旧连接并重建目标数据库（避免旧版本残留表/约束干扰 pg_restore）
    const safeDbIdent = `"${targetDb}"`
    psqlExec(cfg, `DROP DATABASE IF EXISTS ${safeDbIdent} WITH (FORCE)`, { database: 'postgres', container })
    psqlExec(cfg, `CREATE DATABASE ${safeDbIdent} OWNER "${cfg.user}"`, { database: 'postgres', container })

    // 3. pg_restore 流式恢复
    const dumpPath = path.join(stageDir, 'database.dump')
    const inFd = fs.openSync(dumpPath, 'r')
    let restoreRes
    try {
      restoreRes = spawnSync(cfg.dockerBin, ['exec', '-i', container, 'pg_restore', '-U', cfg.user, '-d', targetDb, '--no-owner', '--no-privileges', '--exit-on-error'], { stdio: [inFd, 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    } finally {
      fs.closeSync(inFd)
    }
    if (restoreRes.status !== 0) {
      const tail = String(restoreRes.stderr || '').split('\n').slice(-15).join('\n')
      throw new Error(`pg_restore 执行失败：${tail}${preBackupPath ? `\n可使用兜底包回滚：${preBackupPath}` : ''}`)
    }

    // 4. 核对恢复后的业务行数与 manifest 一致
    const actualCounts = queryCounts(cfg, targetDb, container)
    for (const [key, expectedVal] of Object.entries(manifest.counts || {})) {
      if (typeof expectedVal === 'number' && actualCounts[key] !== expectedVal) {
        throw new Error(`恢复后行数校验失败：${key} 预期 ${expectedVal}，实际 ${actualCounts[key]}${preBackupPath ? `，请用兜底包恢复：${preBackupPath}` : ''}`)
      }
    }

    // 5. 合并补齐附件（不删除备份后新文件；已有同哈希文件跳过）
    let attCopied = 0
    let attSkipped = 0
    if (!opts.noAttachments) {
      const targetAttDir = cfg.attachmentsDir
      fs.mkdirSync(targetAttDir, { recursive: true })
      for (const entry of manifest.attachments?.files || []) {
        const src = path.join(stageDir, 'attachments', entry.path)
        const dest = path.join(targetAttDir, entry.path)
        if (fs.existsSync(dest)) {
          const existingHash = await sha256File(dest)
          if (existingHash === entry.sha256) { attSkipped++; continue }
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.copyFileSync(src, dest)
        attCopied++
      }
    }

    // 6. 若恢复的就是本机应用默认库，做一次只读健康检查确认后端自动重连
    let backendHealthy = null
    if (targetDb === cfg.dbName) {
      try {
        const res = await fetch('http://127.0.0.1:3000/api/v1/health/ready')
        backendHealthy = res.ok
      } catch { backendHealthy = false }
    }

    console.log(`✔ 恢复完成：目标数据库 ${targetDb} 已还原为备份时间点数据`)
    console.log(`  恢复后业务行数核对一致：${JSON.stringify(actualCounts)}`)
    if (!opts.noAttachments) console.log(`  附件处理：新补齐/修复 ${attCopied} 个，原有且哈希一致跳过 ${attSkipped} 个（未删除任何备份后新文件）`)
    if (preBackupPath) console.log(`  后悔药（覆盖前原数据备份）保留在：${preBackupPath}`)
    if (backendHealthy !== null) console.log(`  后端服务健康检查：${backendHealthy ? '正常（Prisma 已自动重连）' : '未返回 200（若后端未启动属正常，请确认后端进程在运行）'}`)

    const out = { ...summary, mode: 'EXECUTED', preBackupPath, restoredCounts: actualCounts, attachmentsCopied: attCopied, attachmentsSkipped: attSkipped, backendHealthy }
    if (opts.json) console.log(`RESULT_JSON ${JSON.stringify(out)}`)
  } finally {
    verify.cleanup()
  }
} catch (err) {
  console.error(`✘ 恢复失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
