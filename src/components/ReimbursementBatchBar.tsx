import { useState } from 'react'
import { CheckCircle2, FileSpreadsheet, FileArchive, Loader2, Printer, X, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { useFinance } from '@/hooks/useFinanceData'
import { apiPostBlob, apiRequest, saveBlobAsFile } from '@/lib/api'
import { money, reimbursementAmount } from '@/lib/finance'
import { printReimbursementSheet } from '@/lib/print-reimbursement-sheet'
import type { Reimbursement } from '@/types'

interface BatchPayResponse {
  succeeded: Array<{ id: string; code: string; claimant: string; amount: number }>
  failed: Array<{ id: string; code: string; reason: string }>
  summary: { requested: number; succeededCount: number; failedCount: number; succeededAmount: number }
}

export default function ReimbursementBatchBar({ selected, onClear }: { selected: Reimbursement[]; onClear: () => void }) {
  const { user } = useAuth()
  const { expenses, invoices, settings, refresh } = useFinance()
  const [busy, setBusy] = useState<'excel' | 'zip' | 'pay' | null>(null)
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchResult, setBatchResult] = useState<BatchPayResponse | null>(null)
  const [paymentForm, setPaymentForm] = useState({ paymentDate: new Date().toISOString().slice(0, 10), paymentMethod: '银行转账', transactionReference: '' })
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')

  const total = selected.reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0)
  const ids = selected.map((item) => item.id)
  const eligibleCount = selected.filter((item) => item.status === '待打款').length

  const exportExcel = async () => {
    setBusy('excel')
    try {
      const blob = await apiPostBlob('/reimbursements/export-sheet', { ids })
      saveBlobAsFile(blob, `报销单签字归档_${new Date().toISOString().slice(0, 10)}.xlsx`)
      toast.success(`已导出 ${selected.length} 张报销单的签字表 Excel`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出 Excel 失败')
    } finally {
      setBusy(null)
    }
  }

  const downloadZip = async () => {
    setBusy('zip')
    try {
      const blob = await apiPostBlob('/reimbursements/download-zip', { ids })
      saveBlobAsFile(blob, `报销发票原件_${new Date().toISOString().slice(0, 10)}.zip`)
      toast.success('发票原件打包 ZIP 已开始下载')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '打包下载失败')
    } finally {
      setBusy(null)
    }
  }

  const submitBatchPay = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!confirmed || !paymentForm.paymentDate) return
    setBusy('pay')
    setError('')
    try {
      const result = await apiRequest<BatchPayResponse>('/reimbursements/batch-payment', { method: 'POST', body: { ...paymentForm, ids } })
      setBatchResult(result)
      await refresh()
      onClear()
      if (result.summary.failedCount === 0) toast.success(`已批量登记打款 ${result.summary.succeededCount} 张报销单`)
      else toast.warning(`成功打款 ${result.summary.succeededCount} 张，跳过 ${result.summary.failedCount} 张（原因见下方明细）`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量打款登记失败')
    } finally {
      setBusy(null)
    }
  }

  return <>
    {selected.length > 0 && <section aria-label="批量处理报销单" className="mb-5 rounded-2xl border border-[#bfd8c8] bg-[#f0f7f2] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          已勾选 <strong className="font-mono text-primary">{selected.length}</strong> 张报销单，金额合计 <strong className="font-mono text-base text-ink">{money(total)}</strong>
          <button type="button" onClick={onClear} className="ml-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-ink"><X className="size-3" />取消勾选</button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void exportExcel()} disabled={Boolean(busy)} className="h-10 bg-white">{busy === 'excel' ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />}导出报销单 Excel</Button>
          <Button type="button" variant="outline" onClick={() => { const ok = printReimbursementSheet(selected, expenses, invoices, settings.companyName, settings.taxId); if (!ok) toast.error('浏览器拦截了打印窗口，请允许弹出窗口后重试') }} className="h-10 bg-white"><Printer />打印 / 另存 PDF</Button>
          <Button type="button" variant="outline" onClick={() => void downloadZip()} disabled={Boolean(busy)} className="h-10 bg-white">{busy === 'zip' ? <Loader2 className="animate-spin" /> : <FileArchive />}下载发票原件 ZIP</Button>
          {user?.role === 'finance' && (
            <Button type="button" onClick={() => { setBatchResult(null); setConfirmed(false); setError(''); setBatchOpen(true) }} disabled={Boolean(busy)} className="h-10"><CheckCircle2 />批量登记打款</Button>
          )}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">导出与打包按勾选单据生成；普通员工仅可导出/下载本人名下的报销单。批量登记打款仅财务可操作，非「待打款」单据会自动跳过并列出原因。</p>
    </section>}

    <Dialog open={batchOpen} onOpenChange={(open) => { if (!open) setBatchOpen(false) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">批量登记线下打款</DialogTitle>
          <DialogDescription>不会连接银行或自动扣款，只在实际网银/银行 App 付款后批量更新系统状态。</DialogDescription>
        </DialogHeader>

        {batchResult ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-emerald-50 p-3"><div className="text-xs text-emerald-700">成功登记</div><div className="mt-1 font-mono text-2xl font-semibold text-emerald-800">{batchResult.summary.succeededCount}</div></div>
              <div className="rounded-xl bg-rose-50 p-3"><div className="text-xs text-rose-700">跳过 / 失败</div><div className="mt-1 font-mono text-2xl font-semibold text-rose-800">{batchResult.summary.failedCount}</div></div>
              <div className="rounded-xl bg-[#f3f7f4] p-3"><div className="text-xs text-muted-foreground">本次打款金额</div><div className="mt-1 font-mono text-lg font-semibold text-primary">{money(batchResult.summary.succeededAmount)}</div></div>
            </div>
            {batchResult.failed.length > 0 && (
              <div>
                <div className="text-sm font-medium text-rose-800">未打款单据及原因（以下单据状态未被改动）：</div>
                <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">{batchResult.failed.map((f) => <li key={f.id} className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-900"><span className="font-mono font-semibold">{f.code}</span>：{f.reason}</li>)}</ul>
              </div>
            )}
            {batchResult.succeeded.length > 0 && (
              <div>
                <div className="text-sm font-medium text-primary">已成功标记为「已报销」：</div>
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-muted-foreground">{batchResult.succeeded.map((s) => <li key={s.id} className="flex justify-between rounded bg-[#f5f8f6] px-3 py-1.5"><span>{s.claimant}（{s.code}）</span><span className="font-mono">{money(s.amount)}</span></li>)}</ul>
              </div>
            )}
            <DialogFooter><Button type="button" onClick={() => setBatchOpen(false)} className="h-11">完成</Button></DialogFooter>
          </div>
        ) : (
          <form onSubmit={submitBatchPay} className="space-y-4">
            <div className="rounded-xl bg-[#f3f7f4] p-4 text-sm">
              <p>本次勾选共 <strong>{selected.length}</strong> 张，其中 <strong className="text-primary">{eligibleCount}</strong> 张为「待打款」可登记。</p>
              {eligibleCount < selected.length && <p className="mt-1.5 text-xs text-amber-800">其余 {selected.length - eligibleCount} 张状态不是「待打款」，提交后会被自动跳过并在结果中列出原因。</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="实际转账日期"><Input aria-label="批量打款日期" required type="date" value={paymentForm.paymentDate} onChange={(e) => setPaymentForm((c) => ({ ...c, paymentDate: e.target.value }))} className="h-11" /></Field>
              <Field label="付款方式"><select aria-label="批量付款方式" value={paymentForm.paymentMethod} onChange={(e) => setPaymentForm((c) => ({ ...c, paymentMethod: e.target.value }))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option>银行转账</option><option>现金</option><option>其他</option></select></Field>
            </div>
            <Field label="银行流水号 / 批次摘要（选填）" hint="多笔合并转账时可填统一批次号；逐笔独立流水号建议分批登记。"><Input value={paymentForm.transactionReference} onChange={(e) => setPaymentForm((c) => ({ ...c, transactionReference: e.target.value }))} className="h-11 font-mono" placeholder="选填，写入每张单据的打款记录" /></Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#dfd7c8] bg-[#faf7f1] p-4 text-sm leading-6 text-[#665845]"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1.5 size-4 shrink-0 accent-[#176344]" /><span>我确认已对上述「待打款」报销单在银行完成实际付款，并核对了收款人与金额。</span></label>
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800"><XCircle className="mr-1 inline size-4" />{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setBatchOpen(false)} className="h-11">取消</Button><Button type="submit" disabled={!confirmed || !paymentForm.paymentDate || Boolean(busy)} className="h-11">{busy === 'pay' ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}{busy === 'pay' ? '正在逐张登记…' : `确认登记 ${eligibleCount} 张打款`}</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  </>
}
