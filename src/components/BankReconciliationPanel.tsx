import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, FileSpreadsheet, Link2, RefreshCw, Trash2, Unlink, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { apiRequest } from '@/lib/api'
import { money } from '@/lib/finance'
import { cn } from '@/lib/utils'

interface LedgerOption {
  id: string
  title: string
  entryDate: string
  amount: number
  direction: 'INCOME' | 'EXPENSE'
  sourceType: string
  counterparty: string
}

interface BankLine {
  id: string
  tradeDate: string
  summary: string
  counterparty: string
  direction: 'INCOME' | 'EXPENSE'
  amount: number
  balance: number | null
  serialNo: string
  sourceFileName: string
  reconciled: boolean
  matchedEntryId: string | null
  matchNote: string
  matchedEntry: { id: string; title: string; entryDate: string; sourceType: string } | null
}

interface BankListResponse {
  items: BankLine[]
  summary: { count: number; income: number; expense: number; matchedCount: number; unmatchedCount: number }
}

interface PreviewRow {
  lineHash: string
  tradeDate: string
  summary: string
  counterparty: string
  direction: 'INCOME' | 'EXPENSE'
  amount: number
  balance: number | null
  serialNo: string
  duplicate: boolean
  suggestedEntryId: string | null
  candidates: (LedgerOption & { score: number })[]
}

interface PreviewResponse {
  fileName: string
  totalParsed: number
  skippedCount: number
  newCount: number
  duplicateCount: number
  suggestedCount: number
  availableEntries: LedgerOption[]
  rows: PreviewRow[]
}

export default function BankReconciliationPanel({ canWrite }: { canWrite: boolean }) {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const [status, setStatus] = useState<'ALL' | 'MATCHED' | 'UNMATCHED'>('ALL')
  const [data, setData] = useState<BankListResponse>({ items: [], summary: { count: 0, income: 0, expense: 0, matchedCount: 0, unmatchedCount: 0 } })
  const [preview, setPreview] = useState<PreviewResponse | null>(null)
  const [choices, setChoices] = useState<Record<string, { checked: boolean; entryId: string }>>({})
  const [uploading, setUploading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [manualLine, setManualLine] = useState<BankLine | null>(null)
  const [manualOptions, setManualOptions] = useState<LedgerOption[]>([])
  const [manualEntryId, setManualEntryId] = useState('')
  const [deletingLine, setDeletingLine] = useState<BankLine | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const params = new URLSearchParams()
    if (month) params.set('month', month)
    if (status !== 'ALL') params.set('status', status)
    setData(await apiRequest<BankListResponse>(`/cashflow/bank-statements?${params.toString()}`))
  }, [month, status])

  useEffect(() => { const t = window.setTimeout(() => { void load().catch(() => {}) }, 0); return () => window.clearTimeout(t) }, [load])

  const uploadFile = async (file?: File) => {
    if (!file) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const result = await apiRequest<PreviewResponse>('/cashflow/bank-statements/preview', { method: 'POST', body: fd })
      setPreview(result)
      const nextChoices: Record<string, { checked: boolean; entryId: string }> = {}
      for (const row of result.rows) nextChoices[row.lineHash] = { checked: !row.duplicate, entryId: row.suggestedEntryId || '' }
      setChoices(nextChoices)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '银行流水文件解析失败')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const confirmImport = async () => {
    if (!preview) return
    const rows = preview.rows
      .filter((row) => !row.duplicate && choices[row.lineHash]?.checked)
      .map((row) => ({ tradeDate: row.tradeDate, summary: row.summary, counterparty: row.counterparty, direction: row.direction, amount: row.amount, balance: row.balance, serialNo: row.serialNo, selectedEntryId: choices[row.lineHash]?.entryId || null }))
    if (!rows.length) return toast.warning('请至少勾选一笔未导入过的银行流水')
    setImporting(true)
    try {
      const res = await apiRequest<{ imported: number; duplicatesSkipped: number; matched: number }>('/cashflow/bank-statements/import', { method: 'POST', body: { fileName: preview.fileName, rows } })
      toast.success(`导入完成：新增 ${res.imported} 笔，重复跳过 ${res.duplicatesSkipped} 笔，已对账 ${res.matched} 笔`)
      setPreview(null)
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '银行流水导入失败')
    } finally {
      setImporting(false)
    }
  }

  const openManualMatch = async (line: BankLine) => {
    try {
      const ledger = await apiRequest<{ items: LedgerOption[] }>(`/cashflow?month=${line.tradeDate.slice(0, 7)}`)
      setManualLine(line)
      setManualOptions(ledger.items)
      setManualEntryId(line.matchedEntryId || '')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载台账候选流水失败')
    }
  }

  const submitManualMatch = async () => {
    if (!manualLine) return
    try {
      await apiRequest(`/cashflow/bank-statements/${manualLine.id}/reconcile`, { method: 'POST', body: { entryId: manualEntryId || null } })
      toast.success(manualEntryId ? '对账已保存' : '已取消对账关联')
      setManualLine(null)
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '对账操作失败')
    }
  }

  const checkedCount = preview ? preview.rows.filter((row) => !row.duplicate && choices[row.lineHash]?.checked).length : 0

  return (
    <div>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">银行流水笔数</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{data.summary.count} 笔</div></div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">银行收入 / 银行支出</div><div className="mt-2 font-mono text-lg font-semibold text-ink"><span className="text-emerald-700">{money(data.summary.income)}</span> / {money(data.summary.expense)}</div></div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">已对账笔数</div><div className="mt-2 font-mono text-2xl font-semibold text-emerald-700">{data.summary.matchedCount}</div></div>
        <div className={`rounded-2xl p-5 ${data.summary.unmatchedCount ? 'bg-amber-600 text-white' : 'bg-primary text-white'}`}><div className="text-xs text-white/80">未对账差异笔数（需核对差异原因）</div><div className="mt-2 font-mono text-2xl font-semibold">{data.summary.unmatchedCount}</div></div>
      </section>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="银行流水月份筛选" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-10 rounded-lg border border-input bg-white px-3 text-sm" />
          <div className="flex rounded-xl bg-[#e9eeeb] p-1">{([['ALL', '全部'], ['MATCHED', '已对账'], ['UNMATCHED', '未对账差异']] as const).map(([key, label]) => <button type="button" key={key} onClick={() => setStatus(key)} className={cn('rounded-lg px-3 py-1.5 text-xs font-medium', status === key ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground')}>{label}</button>)}</div>
          <button type="button" onClick={() => void load().catch(() => {})} aria-label="刷新银行流水" className="flex size-10 items-center justify-center rounded-lg border border-border bg-white text-muted-foreground hover:text-primary"><RefreshCw className="size-4" /></button>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="/api/v1/cashflow/bank-statements/template" className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-white px-3.5 text-sm font-medium text-ink hover:bg-accent"><FileSpreadsheet className="size-4 text-primary" />下载导入模板</a>
          {canWrite && <>
            <Button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="h-10"><Upload />{uploading ? '正在解析文件…' : '导入银行流水 Excel/CSV'}</Button>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => void uploadFile(e.target.files?.[0])} />
          </>}
        </div>
      </div>

      <p className="mb-4 rounded-xl bg-[#eef5f0] px-4 py-3 text-xs leading-5 text-[#245540]">对账只关联核对，不会重复生成台账金额。自动匹配规则：收支方向一致、金额精确相等、日期相差不超过 7 天；多出的银行流水或台账差异请核对未达账项或补记台账。</p>

      {data.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center"><div className="font-medium text-ink">本月暂无银行流水记录</div><p className="mt-2 text-xs text-muted-foreground">点击「下载导入模板」了解格式，或直接导入网银导出的 .xlsx / .csv 流水文件。</p></div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-[#fcfdfc]">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-4 py-3">交易日期 / 摘要</th><th className="px-3 py-3">对方户名 / 流水号</th><th className="px-3 py-3 text-right">银行发生额</th><th className="px-3 py-3">对账状态与关联台账</th>{canWrite && <th className="px-4 py-3 text-right">操作</th>}</tr></thead>
            <tbody className="divide-y divide-border">{data.items.map((line) => (
              <tr key={line.id} data-testid={`bank-line-${line.serialNo || line.id}`}>
                <td className="px-4 py-3.5"><div className="font-medium text-ink">{line.summary || '无摘要'}</div><div className="mt-0.5 text-xs text-muted-foreground">{line.tradeDate}</div></td>
                <td className="px-3 py-3.5 text-xs text-muted-foreground"><div>{line.counterparty || '—'}</div><div className="font-mono">{line.serialNo}</div></td>
                <td className={cn('px-3 py-3.5 text-right font-mono font-semibold', line.direction === 'INCOME' ? 'text-emerald-700' : 'text-ink')}>{line.direction === 'INCOME' ? '+' : '− '}{money(line.amount)}</td>
                <td className="px-3 py-3.5 text-xs">
                  {line.reconciled ? (
                    <div><span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700"><CheckCircle2 className="size-3" />已对账</span><div className="mt-1 text-muted-foreground">{line.matchedEntry ? `关联台账：${line.matchedEntry.title}（${line.matchedEntry.entryDate}）` : line.matchNote}</div></div>
                  ) : <span className="rounded bg-amber-50 px-2 py-0.5 font-medium text-amber-800">未对账差异</span>}
                </td>
                {canWrite && <td className="px-4 py-3.5 text-right"><div className="flex justify-end gap-1">
                  {line.reconciled
                    ? <button type="button" onClick={() => void apiRequest(`/cashflow/bank-statements/${line.id}/reconcile`, { method: 'POST', body: { entryId: null } }).then(load).then(() => toast.success('已取消对账')).catch((e: Error) => toast.error(e.message))} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-ink"><Unlink className="size-3.5" />取消对账</button>
                    : <button type="button" onClick={() => void openManualMatch(line)} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-xs font-medium text-primary hover:bg-accent"><Link2 className="size-3.5" />手动对账</button>}
                  <button type="button" aria-label={`删除银行流水 ${line.serialNo || line.id}`} onClick={() => setDeletingLine(line)} className="rounded p-2 text-muted-foreground hover:text-rose-700"><Trash2 className="size-4" /></button>
                </div></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <Dialog open={Boolean(preview)} onOpenChange={(openFlag) => { if (!openFlag && !importing) setPreview(null) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader><DialogTitle>银行流水导入预览</DialogTitle><DialogDescription>共解析 {preview?.totalParsed || 0} 笔（新记录 {preview?.newCount || 0}、重复 {preview?.duplicateCount || 0}，系统推荐匹配 {preview?.suggestedCount || 0} 笔；跳过无效行 {preview?.skippedCount || 0} 行）。请核对勾选行与关联台账后确认。</DialogDescription></DialogHeader>
          <div className="max-h-[52vh] overflow-auto rounded-xl border border-border">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="sticky top-0 bg-[#f5f7f6] text-muted-foreground"><tr><th className="px-3 py-2.5">导入</th><th className="px-3 py-2.5">交易日期 / 摘要</th><th className="px-3 py-2.5 text-right">金额</th><th className="px-3 py-2.5">关联台账流水（用于对账）</th></tr></thead>
              <tbody className="divide-y divide-border">
                {preview?.rows.map((row) => {
                  const choice = choices[row.lineHash] || { checked: false, entryId: '' }
                  const options = [...row.candidates, ...preview.availableEntries].filter((opt, idx, arr) => arr.findIndex((x) => x.id === opt.id) === idx)
                  return (
                    <tr key={row.lineHash} className={cn(row.duplicate && 'bg-rose-50/40 opacity-75')}>
                      <td className="px-3 py-2.5"><input aria-label={`导入流水 ${row.serialNo || row.tradeDate}`} type="checkbox" disabled={row.duplicate} checked={!row.duplicate && choice.checked} onChange={(e) => setChoices((prev) => ({ ...prev, [row.lineHash]: { ...choice, checked: e.target.checked } }))} className="size-4 accent-[#176344]" /></td>
                      <td className="px-3 py-2.5"><div className="font-medium text-ink">{row.summary || '无摘要'} {row.duplicate && <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-rose-700">已导入过</span>}</div><div className="text-muted-foreground">{row.tradeDate} · {row.counterparty || '对方未填'}</div></td>
                      <td className={cn('px-3 py-2.5 text-right font-mono font-semibold', row.direction === 'INCOME' ? 'text-emerald-700' : 'text-ink')}>{row.direction === 'INCOME' ? '+' : '− '}{money(row.amount)}</td>
                      <td className="px-3 py-2.5">
                        <select aria-label={`关联台账 ${row.serialNo || row.tradeDate}`} disabled={row.duplicate} value={choice.entryId} onChange={(e) => setChoices((prev) => ({ ...prev, [row.lineHash]: { ...choice, entryId: e.target.value } }))} className="h-9 w-full max-w-xs rounded-md border border-input bg-white px-2 text-xs">
                          <option value="">暂不对账（仅记录银行流水）</option>
                          {options.map((opt) => <option key={opt.id} value={opt.id}>{opt.title} · {opt.entryDate} · ¥{opt.amount.toFixed(2)}{row.candidates.some((c) => c.id === opt.id && c.score >= 40) ? '（推荐）' : ''}</option>)}
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setPreview(null)} disabled={importing}>取消</Button><Button type="button" onClick={() => void confirmImport()} disabled={importing || checkedCount === 0}>{importing ? '正在导入…' : `确认导入选中的 ${checkedCount} 笔`}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(manualLine)} onOpenChange={(openFlag) => { if (!openFlag) setManualLine(null) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>手动指定对账台账</DialogTitle><DialogDescription>银行流水：{manualLine?.tradeDate} · {manualLine?.summary}（{manualLine ? money(manualLine.amount) : ''}）。仅金额与收支方向一致的台账流水可关联。</DialogDescription></DialogHeader>
          <select aria-label="选择关联台账流水" value={manualEntryId} onChange={(e) => setManualEntryId(e.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm">
            <option value="">取消对账关联（标记为未对账）</option>
            {manualOptions.map((opt) => {
              const compatible = manualLine && opt.direction === manualLine.direction && Math.abs(opt.amount - manualLine.amount) < 0.005
              return <option key={opt.id} value={opt.id} disabled={!compatible}>{opt.title} · {opt.entryDate} · ¥{opt.amount.toFixed(2)}{compatible ? '' : '（金额或方向不符）'}</option>
            })}
          </select>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setManualLine(null)}>关闭</Button><Button type="button" onClick={() => void submitManualMatch()}>保存对账</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deletingLine)} onOpenChange={(openFlag) => { if (!openFlag) setDeletingLine(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>删除这条银行流水记录？</DialogTitle><DialogDescription>仅删除导入的银行流水副本，不会删除或修改收支台账中的原始记录；删除后可用原银行文件重新导入。</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setDeletingLine(null)}>取消</Button><Button type="button" className="bg-rose-700" onClick={() => { if (!deletingLine) return; void apiRequest(`/cashflow/bank-statements/${deletingLine.id}`, { method: 'DELETE' }).then(() => { setDeletingLine(null); return load() }).then(() => toast.success('银行流水记录已删除')).catch((e: Error) => toast.error(e.message)) }}>确认删除</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
