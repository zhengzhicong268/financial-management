import { BadRequestException, ConflictException, Injectable, InternalServerErrorException, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PrismaService } from '../../prisma/prisma.service'
import { toJsonValue } from '../../common/json'
import type { AuthContext } from '../../common/auth.types'

export interface AutoBackupSettings {
  enabled: boolean
  intervalHours: number
  keep: number
  outputDir: string
  lastRunAt: string | null
  lastRunStatus: 'SUCCESS' | 'FAILED' | null
  lastRunMessage: string | null
  lastArchivePath: string | null
  nextRunAt: string | null
}

export interface UpdateBackupSettingsInput {
  enabled?: boolean
  intervalHours?: number
  keep?: number
  outputDir?: string
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/
const ARCHIVE_NAME_RE = /^mingxi-(?:backup|pre-restore)-[A-Za-z0-9_.-]+\.tar\.gz$/
const PRUNE_NAME_RE = /^mingxi-backup-\d{8}-\d{6}(-[A-Za-z0-9_-]+)?\.tar\.gz$/
const TAR_BIN = fs.existsSync('C:\\Windows\\System32\\tar.exe') ? 'C:\\Windows\\System32\\tar.exe' : 'tar'

@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private running = false
  private readonly configPath: string
  private readonly defaultOutputDir: string
  private readonly attachmentsDir: string

  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService) {
    this.configPath = config.get<string>('AUTO_BACKUP_CONFIG_PATH') || path.join(process.cwd(), 'storage', 'auto-backup-config.json')
    this.defaultOutputDir = path.resolve(config.get<string>('BACKUP_OUTPUT_DIR') || path.join(process.cwd(), '..', 'backups'))
    const configuredAtt = config.get<string>('ATTACHMENT_STORAGE_DIR', '')
    this.attachmentsDir = path.resolve(configuredAtt || path.join(process.cwd(), 'storage', 'attachments'))
  }

  onModuleInit() {
    this.timer = setInterval(() => { void this.tick() }, 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private loadSettings(): AutoBackupSettings {
    const defaults: AutoBackupSettings = {
      enabled: false,
      intervalHours: 24,
      keep: 14,
      outputDir: this.defaultOutputDir,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunMessage: null,
      lastArchivePath: null,
      nextRunAt: null,
    }
    try {
      if (!fs.existsSync(this.configPath)) return defaults
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<AutoBackupSettings>
      return { ...defaults, ...raw }
    } catch {
      return defaults
    }
  }

  private saveSettingsFile(settings: AutoBackupSettings) {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true })
    const tmp = `${this.configPath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8')
    fs.renameSync(tmp, this.configPath)
  }

  async status() {
    const settings = this.loadSettings()
    const backups = this.listArchives(settings.outputDir)
    if (!settings.lastRunAt && backups.length > 0) {
      settings.lastRunAt = backups[0].createdAt
      settings.lastRunStatus = 'SUCCESS'
    }
    return { settings: { ...settings, running: this.running }, backups }
  }

  private listArchives(outDir: string) {
    try {
      if (!fs.existsSync(outDir)) return []
      return fs.readdirSync(outDir)
        .filter((name) => ARCHIVE_NAME_RE.test(name) && fs.statSync(path.join(outDir, name)).isFile())
        .map((fileName) => {
          const st = fs.statSync(path.join(outDir, fileName))
          return { fileName, byteSize: st.size, createdAt: st.mtime.toISOString() }
        })
        .sort((a, b) => b.fileName.localeCompare(a.fileName))
        .slice(0, 50)
    } catch {
      return []
    }
  }

  async updateSettings(auth: AuthContext, input: UpdateBackupSettingsInput, requestId?: string) {
    const before = this.loadSettings()
    const next: AutoBackupSettings = {
      ...before,
      enabled: input.enabled ?? before.enabled,
      intervalHours: input.intervalHours ?? before.intervalHours,
      keep: input.keep ?? before.keep,
      outputDir: input.outputDir?.trim() ? path.resolve(input.outputDir.trim()) : before.outputDir,
    }
    try {
      fs.mkdirSync(next.outputDir, { recursive: true })
      fs.accessSync(next.outputDir, fs.constants.W_OK)
    } catch {
      throw new BadRequestException({ code: 'BACKUP_DIR_UNWRITABLE', message: '备份保存目录不存在且无法创建或不可写，请换一个本地目录' })
    }
    if (!next.enabled) {
      next.nextRunAt = null
    } else if (!before.enabled || input.intervalHours !== undefined || !before.nextRunAt || next.intervalHours !== before.intervalHours) {
      next.nextRunAt = new Date(Date.now() + next.intervalHours * 3600_000).toISOString()
    }
    this.saveSettingsFile(next)
    await this.writeAudit(auth, 'backup.settings.update', before, { enabled: next.enabled, intervalHours: next.intervalHours, keep: next.keep, outputDir: next.outputDir, nextRunAt: next.nextRunAt }, requestId)
    return this.status()
  }

  async runNow(auth: AuthContext, requestId?: string) {
    if (this.running) throw new ConflictException({ code: 'BACKUP_RUNNING', message: '备份正在进行中，请稍后再试' })
    const result = await this.performBackup('manual')
    await this.writeAudit(auth, 'backup.run_now', null, { fileName: path.basename(result.archivePath), byteSize: result.byteSize, keep: this.loadSettings().keep }, requestId)
    return { result: { fileName: path.basename(result.archivePath), byteSize: result.byteSize, sha256: result.sha256 }, status: await this.status() }
  }

  getArchiveDownload(outputDir: string, fileName: string) {
    if (!ARCHIVE_NAME_RE.test(fileName) || fileName.includes('..')) {
      throw new BadRequestException({ code: 'INVALID_BACKUP_FILE', message: '备份文件名不合法' })
    }
    const resolvedOut = path.resolve(outputDir)
    const full = path.resolve(resolvedOut, fileName)
    if (!full.startsWith(`${resolvedOut}${path.sep}`)) {
      throw new BadRequestException({ code: 'INVALID_BACKUP_FILE', message: '非法备份文件路径' })
    }
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      throw new NotFoundException({ code: 'BACKUP_NOT_FOUND', message: '备份文件不存在或已被清理' })
    }
    return { full, size: fs.statSync(full).size, fileName }
  }

  private async tick() {
    if (this.running) return
    const settings = this.loadSettings()
    if (!settings.enabled) return
    const dueAt = settings.nextRunAt ? Date.parse(settings.nextRunAt) : 0
    if (Number.isFinite(dueAt) && Date.now() < dueAt) return
    try {
      await this.performBackup('scheduled')
    } catch {
      // 失败已写入 lastRunStatus / lastRunMessage，等待下个周期重试
    }
  }

  private runProcess(cmd: string, args: string[], options: { stdoutFile?: string; stdinFile?: string } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const outFd = options.stdoutFile ? fs.openSync(options.stdoutFile, 'w') : null
      const inFd = options.stdinFile && fs.existsSync(options.stdinFile) ? fs.openSync(options.stdinFile, 'r') : null
      const child = spawn(cmd, args, { stdio: [inFd !== null ? inFd : 'ignore', outFd !== null ? outFd : 'pipe', 'pipe'], windowsHide: true })
      let stdout = ''
      let stderr = ''
      child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
      child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
      const cleanupFds = () => {
        if (outFd !== null) try { fs.closeSync(outFd) } catch { /* ignore */ }
        if (inFd !== null) try { fs.closeSync(inFd) } catch { /* ignore */ }
      }
      const timer = setTimeout(() => { child.kill('SIGKILL') }, 5 * 60_000)
      timer.unref()
      child.on('error', (err) => { clearTimeout(timer); cleanupFds(); reject(err) })
      child.on('close', (code) => { clearTimeout(timer); cleanupFds(); resolve({ code: code ?? 1, stdout, stderr }) })
    })
  }

  private dockerBin() {
    const configured = process.env.DOCKER_BIN || this.config.get<string>('DOCKER_BIN', '')
    if (configured) return configured
    const fallback = 'E:\\Docker\\Docker\\resources\\bin\\docker.exe'
    return fs.existsSync(fallback) ? fallback : 'docker'
  }

  private safeCleanup(dir: string) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try { fs.rmSync(dir, { recursive: true, force: true }); return } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150)
      }
    }
  }

  private async sha256File(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256')
      const stream = fs.createReadStream(filePath)
      stream.on('data', (chunk) => hash.update(chunk))
      stream.on('end', () => resolve(hash.digest('hex')))
      stream.on('error', reject)
    })
  }

  private walkFiles(rootDir: string): string[] {
    const out: string[] = []
    if (!fs.existsSync(rootDir)) return out
    const walk = (current: string, base: string) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name)
        const rel = path.relative(base, full).split(path.sep).join('/')
        if (entry.isDirectory()) walk(full, base)
        else if (entry.isFile()) out.push(rel)
      }
    }
    walk(rootDir, rootDir)
    return out.sort()
  }

  private async performBackup(label: 'manual' | 'scheduled') {
    const settings = this.loadSettings()
    this.running = true
    const outDir = settings.outputDir
    const stamp = this.timestampName()
    const prefix = `mingxi-backup-${stamp}-${label}`
    let fileName = `${prefix}.tar.gz`
    for (let seq = 2; fs.existsSync(path.join(outDir, fileName)); seq += 1) fileName = `${prefix}-${seq}.tar.gz`
    const archivePath = path.join(outDir, fileName)
    const stageDir = path.join(outDir, `.tmp-backup-${stamp}-${Math.random().toString(36).slice(2, 7)}`)

    try {
      const databaseUrl = this.config.get<string>('DATABASE_URL', '')
      const parsed = new URL(databaseUrl)
      const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '')).split('?')[0]
      const user = decodeURIComponent(parsed.username || 'mingxi')
      if (!IDENT_RE.test(dbName) || !IDENT_RE.test(user) || ['postgres', 'template0', 'template1'].includes(dbName)) {
        throw new Error('DATABASE_URL 中的数据库名或用户名不是合法标识符')
      }
      const container = process.env.POSTGRES_CONTAINER || 'mingxi-postgres-dev'
      const docker = this.dockerBin()
      const inspect = await this.runProcess(docker, ['inspect', '-f', '{{.State.Running}}', container])
      if (inspect.code !== 0 || inspect.stdout.trim() !== 'true') throw new Error(`PostgreSQL 容器 ${container} 未在运行`)

      fs.mkdirSync(outDir, { recursive: true })
      fs.mkdirSync(stageDir, { recursive: true })
      const dumpPath = path.join(stageDir, 'database.dump')

      const dumpRes = await this.runProcess(docker, ['exec', container, 'pg_dump', '-U', user, '-d', dbName, '--format=custom', '--no-owner', '--no-privileges'], { stdoutFile: dumpPath })
      if (dumpRes.code !== 0 || !fs.existsSync(dumpPath) || fs.statSync(dumpPath).size === 0) {
        throw new Error(`pg_dump 失败：${dumpRes.stderr.trim() || '备份文件为空'}`)
      }
      const listRes = await this.runProcess(docker, ['exec', '-i', container, 'pg_restore', '--list'], { stdinFile: dumpPath })
      if (listRes.code !== 0 || !listRes.stdout.includes('TABLE')) {
        throw new Error(`pg_restore --list 校验失败：${listRes.stderr.trim()}`)
      }

      const stageAtt = path.join(stageDir, 'attachments')
      fs.mkdirSync(stageAtt, { recursive: true })
      if (fs.existsSync(this.attachmentsDir)) fs.cpSync(this.attachmentsDir, stageAtt, { recursive: true })
      const attFiles = this.walkFiles(stageAtt)
      const attEntries = []
      for (const rel of attFiles) {
        const full = path.join(stageAtt, rel)
        attEntries.push({ path: rel, byteSize: fs.statSync(full).size, sha256: await this.sha256File(full) })
      }

      let counts = {}
      try {
        const sql = `SELECT json_build_object('companies',(SELECT count(*) FROM companies),'users',(SELECT count(*) FROM users),'invoices',(SELECT count(*) FROM invoices WHERE "deletedAt" IS NULL),'expenses',(SELECT count(*) FROM expenses WHERE "deletedAt" IS NULL),'reimbursements',(SELECT count(*) FROM reimbursements WHERE status <> 'CANCELLED'),'repairCases',(SELECT count(*) FROM data_repair_cases))::text`
        const countRes = await this.runProcess(docker, ['exec', container, 'psql', '-U', user, '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql])
        if (countRes.code === 0) counts = JSON.parse(countRes.stdout.trim())
      } catch { /* 统计信息非必需 */ }

      const manifest = {
        format: 'mingxi-backup-v1',
        createdAt: new Date().toISOString(),
        label,
        gitCommit: '',
        database: dbName,
        counts,
        databaseDump: { file: 'database.dump', byteSize: fs.statSync(dumpPath).size, sha256: await this.sha256File(dumpPath) },
        attachments: { fileCount: attEntries.length, totalBytes: attEntries.reduce((s, f) => s + f.byteSize, 0), files: attEntries },
      }
      fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

      const tarRes = await this.runProcess(TAR_BIN, ['-czf', archivePath, '-C', stageDir, 'database.dump', 'manifest.json', 'attachments'])
      if (tarRes.code !== 0) throw new Error(`tar 打包失败：${tarRes.stderr.trim()}`)
      const verifyRes = await this.runProcess(TAR_BIN, ['-tzf', archivePath])
      if (verifyRes.code !== 0 || !verifyRes.stdout.includes('manifest.json') || !verifyRes.stdout.includes('database.dump')) {
        throw new Error('生成的 .tar.gz 归档完整性检查失败')
      }
      const sha256 = await this.sha256File(archivePath)
      fs.writeFileSync(`${archivePath}.sha256`, `${sha256}  ${fileName}\n`, 'utf8')
      this.pruneOldBackups(outDir, settings.keep)

      const nextRunAt = settings.enabled ? new Date(Date.now() + settings.intervalHours * 3600_000).toISOString() : null
      this.saveSettingsFile({
        ...settings,
        lastRunAt: new Date().toISOString(),
        lastRunStatus: 'SUCCESS',
        lastRunMessage: fileName,
        lastArchivePath: archivePath,
        nextRunAt,
      })
      return { archivePath, sha256, byteSize: fs.statSync(archivePath).size }
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 300)
      try {
        const current = this.loadSettings()
        this.saveSettingsFile({
          ...current,
          lastRunAt: new Date().toISOString(),
          lastRunStatus: 'FAILED',
          lastRunMessage: message,
          nextRunAt: current.enabled ? new Date(Date.now() + current.intervalHours * 3600_000).toISOString() : null,
        })
      } catch { /* 忽略状态写盘失败 */ }
      throw new InternalServerErrorException({ code: 'BACKUP_FAILED', message: `备份失败：${message}` })
    } finally {
      this.safeCleanup(stageDir)
      this.running = false
    }
  }

  private pruneOldBackups(outDir: string, keep: number) {
    const candidates = fs.readdirSync(outDir).filter((name) => PRUNE_NAME_RE.test(name)).sort().reverse()
    for (const name of candidates.slice(keep)) {
      try { fs.rmSync(path.join(outDir, name), { force: true }) } catch { /* ignore */ }
      try { fs.rmSync(path.join(outDir, `${name}.sha256`), { force: true }) } catch { /* ignore */ }
    }
  }

  private timestampName() {
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  }

  private async writeAudit(auth: AuthContext, action: string, before: unknown, after: unknown, requestId?: string) {
    try {
      await this.prisma.auditLog.create({
        data: {
          companyId: auth.companyId,
          actorUserId: auth.userId,
          action,
          entityType: 'AutoBackup',
          entityId: 'system-auto-backup',
          beforeJson: before === null ? undefined : toJsonValue(before),
          afterJson: toJsonValue(after),
          requestId: requestId || null,
        },
      })
    } catch { /* 审计写入失败不影响备份文件本身 */ }
  }
}
