import { useCallback, useEffect, useState } from 'react'
import { Check, DatabaseBackup, Download, HardDriveDownload, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { apiRequest } from '@/lib/api'

interface BackupItem { fileName: string; byteSize: number; createdAt: string }
interface BackupStatusResponse {
  settings: {
    enabled: boolean
    intervalHours: number
    keep: number
    outputDir: string
    lastRunAt: string | null
    lastRunStatus: 'SUCCESS' | 'FAILED' | null
    lastRunMessage: string | null
    nextRunAt: string | null
    running: boolean
  }
  backups: BackupItem[]
}

function formatDateTime(value: string | null) {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('zh-CN', { hour12: false })
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export default function AutoBackupCard() {
  const [status, setStatus] = useState<BackupStatusResponse | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [intervalHours, setIntervalHours] = useState(24)
  const [keep, setKeep] = useState(14)
  const [outputDir, setOutputDir] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [runningNow, setRunningNow] = useState(false)
  const [error, setError] = useState('')

  const applyStatus = useCallback((data: BackupStatusResponse) => {
    setStatus(data)
    setEnabled(data.settings.enabled)
    setIntervalHours(data.settings.intervalHours)
    setKeep(data.settings.keep)
    setOutputDir(data.settings.outputDir)
  }, [])

  const load = useCallback(async () => {
    try {
      applyStatus(await apiRequest<BackupStatusResponse>('/backup/status'))
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '读取备份状态失败')
    } finally {
      setLoading(false)
    }
  }, [applyStatus])

  useEffect(() => { void load() }, [load])

  const saveSettings = async (nextEnabled = enabled) => {
    if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 168) return setError('备份间隔应为 1 到 168 之间的整数小时')
    if (!Number.isInteger(keep) || keep < 1 || keep > 100) return setError('保留份数应为 1 到 100 之间的整数')
    if (!outputDir.trim()) return setError('请填写服务器上的备份保存目录')
    setSaving(true)
    try {
      applyStatus(await apiRequest<BackupStatusResponse>('/backup/settings', { method: 'PATCH', body: { enabled: nextEnabled, intervalHours, keep, outputDir: outputDir.trim() } }))
      setError('')
      toast.success(nextEnabled ? '自动备份设置已保存并开启' : '备份设置已保存')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存备份设置失败')
    } finally {
      setSaving(false)
    }
  }

  const runNow = async () => {
    setRunningNow(true)
    try {
      const res = await apiRequest<{ status: BackupStatusResponse }>('/backup/run-now', { method: 'POST' })
      applyStatus(res.status)
      setError('')
      toast.success('数据库与发票附件完整备份已完成')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '立即备份失败')
      await load()
    } finally {
      setRunningNow(false)
    }
  }

  const download = async (fileName: string) => {
    try {
      const response = await fetch(`/api/v1/backup/download?file=${encodeURIComponent(fileName)}`, { credentials: 'same-origin' })
      if (!response.ok) throw new Error('下载备份文件失败，请确认登录状态与权限')
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = fileName
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '下载失败')
    }
  }

  return (
    <section aria-label="自动备份设置" className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><DatabaseBackup className="size-5" /></span>
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">自动备份与灾难恢复</h2>
            <p className="mt-1 text-xs text-muted-foreground">同时备份 PostgreSQL 数据库和全部发票附件，带 SHA-256 完整性校验</p>
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => void load()} disabled={loading} aria-label="刷新备份列表"><RefreshCw className="size-4" />刷新</Button>
      </div>

      {loading ? <p className="mt-5 text-sm text-muted-foreground">正在读取服务器备份状态…</p> : <>
        <div className="mt-5 flex items-center justify-between gap-4 rounded-xl bg-[#f5f7f6] px-4 py-3">
          <div>
            <div className="text-sm font-medium text-ink">启用自动定时备份</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">默认关闭，由你自主开启。开启后服务器按间隔自动执行，不自动上传到云端。</p>
          </div>
          <Switch aria-label="启用自动定时备份" checked={enabled} onCheckedChange={setEnabled} />
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="备份间隔（小时）" hint="范围 1–168 小时"><Input aria-label="备份间隔小时" type="number" min="1" max="168" value={intervalHours} onChange={(event) => setIntervalHours(Number(event.target.value))} className="h-11 bg-white" /></Field>
          <Field label="保留最近份数" hint="恢复前的兜底备份不会被自动清理"><Input aria-label="保留备份份数" type="number" min="1" max="100" value={keep} onChange={(event) => setKeep(Number(event.target.value))} className="h-11 bg-white" /></Field>
        </div>
        <div className="mt-4">
          <Field label="备份保存目录（服务器本地路径）" hint="建议定期点击下载把压缩包另存到另一台电脑或移动硬盘，防同一台机器硬盘损坏。">
            <Input aria-label="备份保存目录" value={outputDir} onChange={(event) => setOutputDir(event.target.value)} className="h-11 bg-white font-mono text-xs" />
          </Field>
        </div>

        <div className="mt-4 grid gap-2 rounded-xl bg-[#f3f7f4] px-4 py-3 text-xs text-muted-foreground sm:grid-cols-2">
          <div>上次备份：{formatDateTime(status?.settings.lastRunAt || null)}{status?.settings.lastRunStatus && <span className={`ml-2 font-medium ${status.settings.lastRunStatus === 'SUCCESS' ? 'text-emerald-700' : 'text-rose-700'}`}>{status.settings.lastRunStatus === 'SUCCESS' ? '成功' : '失败'}</span>}</div>
          <div>下次执行：{status?.settings.enabled && status.settings.nextRunAt ? formatDateTime(status.settings.nextRunAt) : '未开启自动备份'}</div>
        </div>
        {status?.settings.lastRunStatus === 'FAILED' && status.settings.lastRunMessage && <p className="mt-2 text-xs text-rose-700">上次失败原因：{status.settings.lastRunMessage}</p>}

        <div className="mt-4 flex flex-wrap gap-2.5">
          <Button type="button" disabled={saving || runningNow} onClick={() => void saveSettings()} className="h-10"><Check />{saving ? '保存中…' : '保存备份设置'}</Button>
          <Button type="button" variant="outline" disabled={saving || runningNow} onClick={() => void runNow()} className="h-10">{runningNow ? <Loader2 className="animate-spin" /> : <HardDriveDownload />}{runningNow ? '正在备份数据库与附件…' : '立即完整备份一次'}</Button>
        </div>

        <div className="mt-5">
          <div className="text-sm font-medium text-ink">服务器最近备份（最多展示 50 份）</div>
          {status?.backups.length ? <ul className="mt-2.5 space-y-2">{status.backups.slice(0, 8).map((item) => (
            <li key={item.fileName} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-white px-3 py-2 text-xs">
              <div className="min-w-0"><div className="truncate font-mono text-ink">{item.fileName}</div><div className="mt-0.5 text-muted-foreground">{formatDateTime(item.createdAt)} · {formatBytes(item.byteSize)}</div></div>
              <Button type="button" variant="outline" size="sm" onClick={() => void download(item.fileName)}><Download />下载</Button>
            </li>
          ))}</ul> : <p className="mt-2 text-xs text-muted-foreground">暂无服务器备份文件，可点击“立即完整备份一次”生成第一份。</p>}
        </div>

        <p className="mt-4 rounded-lg bg-amber-50/70 px-3 py-2.5 text-xs leading-5 text-amber-900">安全说明：恢复覆盖数据库属于高危操作，不在网页端开放。恢复时请在本机运行 <code className="font-mono">node scripts/restore-local.mjs --file &lt;压缩包路径&gt;</code> 先校验，确认无误后加 <code className="font-mono">--yes</code> 执行（会自动先做兜底备份）。</p>
      </>}
      {error && <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
    </section>
  )
}
