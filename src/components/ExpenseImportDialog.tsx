import { useRef, useState } from 'react'
import { Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useFinance } from '@/hooks/useFinanceData'
import { apiBlob, apiRequest, saveBlobAsFile } from '@/lib/api'

interface ImportResult {
  createdCount: number
  failedCount: number
  results: Array<{ rowNumber: number; ok: boolean; title: string; ownerLabel: string; message: string }>
}

export default function ExpenseImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { refresh } = useFinance()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')

  const downloadTemplate = async () => {
    try {
      const blob = await apiBlob('/reimbursements/expense-import-template')
      saveBlobAsFile(blob, '费用批量导入模板.xlsx')
      toast.success('模板已下载，请查看「填写说明」页后填写')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '下载模板失败')
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!file) return
    setUploading(true)
    setError('')
    try {
      const form = new FormData()
      form.append('file', file, file.name)
      const res = await apiRequest<ImportResult>('/reimbursements/import-expenses', { method: 'POST', body: form })
      setResult(res)
      await refresh()
      toast.success(`导入完成：成功 ${res.createdCount} 条，未导入 ${res.failedCount} 条`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败')
    } finally {
      setUploading(false)
    }
  }

  const close = (nextOpen: boolean) => {
    if (!nextOpen) { setFile(null); setResult(null); setError('') }
    onOpenChange(nextOpen)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">Excel 批量导入费用</DialogTitle>
          <DialogDescription>导入生成的是「未报销费用」记录，不会直接提交审批；导入后可在「新建报销单」中勾选合并提单。</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f3f7f4] p-4 text-sm">
          <div className="text-muted-foreground">第一步：先下载标准模板（含填写规则与可选类别说明）。</div>
          <Button type="button" variant="outline" onClick={() => void downloadTemplate()} className="h-10 bg-white"><Download />下载导入模板</Button>
        </div>

        {!result ? (
          <form onSubmit={submit} className="mt-4 space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-white px-4 py-8 text-center transition-colors hover:border-primary/50">
              <FileSpreadsheet className="size-9 text-primary" />
              <span className="mt-3 text-sm font-medium text-ink">{file ? file.name : '点击选择 .xlsx 文件（单次最多 300 行）'}</span>
              <span className="mt-1 text-xs text-muted-foreground">日期格式 YYYY-MM-DD；金额最多两位小数；发票号码选填且须已录入发票库</span>
              <input ref={inputRef} type="file" accept=".xlsx" aria-label="选择费用导入 Excel" className="sr-only" onChange={(e) => { setFile(e.target.files?.[0] || null); setError('') }} />
            </label>
            <ul className="space-y-1.5 rounded-xl bg-[#faf8f3] p-3 text-xs leading-5 text-muted-foreground">
              <li>· 「报销人姓名」留空默认归到你自己名下；员工只能导入本人费用。</li>
              <li>· 财务、BOSS 可填同事姓名代录，系统按公司在职成员姓名匹配；重名或找不到时会逐行报错跳过，不会归错人。</li>
              <li>· 每一行独立校验入库：成功行立即生成，失败行在下方逐行列出原因，方便改完模板重传。</li>
            </ul>
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => close(false)} className="h-11">取消</Button><Button type="submit" disabled={!file || uploading} className="h-11">{uploading ? <Loader2 className="animate-spin" /> : <Upload />}{uploading ? '正在逐行导入…' : '开始导入'}</Button></DialogFooter>
          </form>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-3 text-sm">
              <span className="rounded-lg bg-emerald-50 px-3 py-2 font-medium text-emerald-800">成功导入 {result.createdCount} 条</span>
              <span className={`rounded-lg px-3 py-2 font-medium ${result.failedCount ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-600'}`}>未导入 {result.failedCount} 条</span>
            </div>
            <div className="max-h-72 overflow-y-auto rounded-xl border border-border">
              <table className="w-full text-left text-xs"><thead className="sticky top-0 bg-[#f5f7f6] text-muted-foreground"><tr><th className="px-3 py-2">Excel 行号</th><th className="px-3 py-2">费用用途</th><th className="px-3 py-2">报销人</th><th className="px-3 py-2">结果说明</th></tr></thead>
                <tbody className="divide-y divide-border">{result.results.map((r) => <tr key={r.rowNumber} className={r.ok ? '' : 'bg-rose-50/50'}><td className="px-3 py-2 font-mono">{r.rowNumber}</td><td className="max-w-40 truncate px-3 py-2 text-ink">{r.title}</td><td className="px-3 py-2 text-muted-foreground">{r.ownerLabel}</td><td className={`px-3 py-2 ${r.ok ? 'text-emerald-700' : 'font-medium text-rose-700'}`}>{r.message}</td></tr>)}</tbody>
              </table>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => { setResult(null); setFile(null); if (inputRef.current) inputRef.current.value = '' }} className="h-11">继续导入其他文件</Button><Button type="button" onClick={() => close(false)} className="h-11">完成</Button></DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
