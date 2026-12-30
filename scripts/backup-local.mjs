#!/usr/bin/env node
/** 明晰财务本地备份 CLI：备份 PostgreSQL 指定库 + 原始发票附件目录。用法见 --help。 */
import path from 'node:path'
import { createBackupArchive, loadDbConfig, REPO_ROOT } from './lib/local-backup.mjs'

function parseArgs(argv) {
  const opts = { outDir: path.join(REPO_ROOT, 'backups'), keep: 14, label: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') {
      console.log(`用法：node scripts/backup-local.mjs [选项]
  --out <目录>     备份输出目录（默认 ./backups，已被 Git 忽略）
  --db <数据库名>  要备份的数据库名（默认取 server/.env 的 DATABASE_URL）
  --label <备注>   文件名备注（仅保留字母数字下划线短横线，如 before-migration）
  --keep <数量>    仅保留最近 N 份标准备份（默认 14，0 表示不自动清理；pre-restore 兜底备份永不自动删）
  --json           最后一行输出 JSON 摘要供脚本调用`)
      process.exit(0)
    } else if (a === '--out') opts.outDir = path.resolve(argv[++i])
    else if (a === '--db') opts.dbName = argv[++i]
    else if (a === '--label') opts.label = argv[++i] || ''
    else if (a === '--keep') opts.keep = Number(argv[++i])
    else if (a === '--json') opts.json = true
    else throw new Error(`未知参数：${a}`)
  }
  return opts
}

try {
  const opts = parseArgs(process.argv.slice(2))
  const cfg = loadDbConfig()
  const result = await createBackupArchive({
    cfg,
    dbName: opts.dbName || cfg.dbName,
    outDir: opts.outDir,
    label: opts.label,
    keep: opts.keep,
  })
  const sizeMb = (result.byteSize / 1024 / 1024).toFixed(2)
  console.log(`✔ 备份完成：${result.archivePath}`)
  console.log(`  数据库：${result.manifest.database}（业务行数 ${JSON.stringify(result.manifest.counts)}）`)
  console.log(`  附件文件：${result.manifest.attachments.fileCount} 个，包大小 ${sizeMb} MB`)
  console.log(`  SHA-256：${result.sha256}（已写入 ${path.basename(result.shaPath)}）`)
  if (result.pruned.length) console.log(`  已按保留策略清理 ${result.pruned.length} 份旧标准备份：${result.pruned.join('、')}`)
  if (opts.json) console.log(`RESULT_JSON ${JSON.stringify({ archivePath: result.archivePath, shaPath: result.shaPath, sha256: result.sha256, byteSize: result.byteSize, database: result.manifest.database, counts: result.manifest.counts, attachmentCount: result.manifest.attachments.fileCount, pruned: result.pruned })}`)
} catch (err) {
  console.error(`✘ 备份失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
