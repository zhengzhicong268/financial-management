import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Download, FilePlus2, Plus, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, EmptyState, StatusPill } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import InvoiceUploadDialog from '@/components/InvoiceUploadDialog'
import ExpenseDialog from '@/components/ExpenseDialog'
import ReimbursementDialog from '@/components/ReimbursementDialog'
import { useFinance } from '@/hooks/useFinanceData'
import { useAuth } from '@/hooks/useAuth'
import { categories, downloadCsv, invoiceKey, money } from '@/lib/finance'
import type { Expense, Invoice } from '@/types'
import { SearchInput } from '@/components/SearchInput'
import { AttachmentPreviewCard } from '@/components/AttachmentPreviewCard'

export default function Invoices() {
  const { invoices, expenses, settings, deleteInvoice } = useFinance()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [searchParams, setSearchParams] = useSearchParams()
  const [status, setStatus] = useState('全部状态')
  const [category, setCategory] = useState('全部类别')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [selected, setSelected] = useState<Invoice | null>(null)
  const [deleting, setDeleting] = useState<Invoice | null>(null)
  const [expenseInvoice, setExpenseInvoice] = useState<Invoice | null>(null)
  const [reimbursementExpense, setReimbursementExpense] = useState<Expense | null>(null)
  const query = searchParams.get('q') || ''
  const setQuery = (value: string) => setSearchParams(value ? { q: value } : {})

  const filtered = useMemo(() => invoices.filter((item) => {
    const matchesQuery = `${item.sellerName}${item.buyerName}${item.number}${item.notes}${item.sellerTaxId}${item.creatorName || ''}`.toLowerCase().includes(query.toLowerCase())
    return matchesQuery && (status === '全部状态' || item.status === status) && (category === '全部类别' || item.category === category)
  }), [invoices, query, status, category])

  const duplicateIds = new Set(invoices.filter((item, index) => invoices.findIndex((other) => invoiceKey(other) === invoiceKey(item)) !== index).map((item) => item.id))
  const expenseFor = (invoice: Invoice) => expenses.find((item) => item.invoiceId === invoice.id)

  const exportInvoices = () => {
    downloadCsv(`发票台账_${new Date().toISOString().slice(0, 10)}.csv`, ['发票号码', '发票代码', '开票日期', '发票类型', '销售方名称', '销售方税号', '购买方名称', '购买方税号', '价税合计', '税额', '费用类别', '报销状态', '来源文件'], filtered.map((item) => [item.number, item.code, item.date, item.type, item.sellerName, item.sellerTaxId, item.buyerName, item.buyerTaxId, item.amount.toFixed(2), item.taxAmount.toFixed(2), item.category, item.status, item.fileName]))
    toast.success(`已导出 ${filtered.length} 张发票`)
  }

  return <>
    <PageHeader title="发票管理" description="集中保存票面信息，识别公司名与税号，并跟踪每张发票的费用和报销状态。">
      <Button type="button" variant="outline" onClick={exportInvoices} disabled={!filtered.length} className="h-11 bg-white"><Download />导出台账</Button>
      {!isAdmin && <Button type="button" onClick={() => setUploadOpen(true)} className="h-11"><FilePlus2 />上传发票</Button>}
    </PageHeader>

    <section className="mb-5 grid gap-3 rounded-2xl border border-border bg-[#fcfdfc] p-4 md:grid-cols-[1fr_180px_180px]">
      <SearchInput ariaLabel="搜索发票" value={query} onChange={setQuery} placeholder="搜索公司名、税号、发票号码、上传人或用途" />
      <select aria-label="按报销状态筛选" value={status} onChange={(event) => setStatus(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option>全部状态</option><option>未报销</option><option>报销中</option><option>已报销</option></select>
      <select aria-label="按费用类别筛选" value={category} onChange={(event) => setCategory(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option>全部类别</option>{categories.map((item) => <option key={item}>{item}</option>)}</select>
    </section>

    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>共 {filtered.length} 张发票 · 价税合计 <span className="font-mono font-semibold text-ink">{money(filtered.reduce((sum, item) => sum + item.amount, 0))}</span></span><span>台账实时保存到 PostgreSQL；当前可见范围：{user && ['finance', 'boss', 'admin'].includes(user.role) ? '全公司票据' : '仅本人相关票据'}</span></div>

    <section className="overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]">
      {filtered.length === 0 ? <EmptyState title={query || status !== '全部状态' || category !== '全部类别' ? '没有匹配的发票' : '还没有发票记录'} description={query ? '尝试清空搜索或调整筛选条件。' : '上传一张电子发票或发票照片，确认识别结果后即可入账。'} action={query || isAdmin ? (query ? '清空筛选' : undefined) : '上传第一张发票'} onAction={() => { if (query || status !== '全部状态' || category !== '全部类别') { setQuery(''); setStatus('全部状态'); setCategory('全部类别') } else setUploadOpen(true) }} /> : <>
        <div className="hidden overflow-x-auto md:block"><table className="w-full text-left text-sm"><thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-5 py-3.5 font-medium">销售方 / 发票</th><th className="px-4 py-3.5 font-medium">开票日期</th><th className="px-4 py-3.5 font-medium">类别</th><th className="px-4 py-3.5 text-right font-medium">价税合计</th><th className="px-4 py-3.5 font-medium">状态</th><th className="px-4 py-3.5 font-medium">关联费用</th><th className="px-5 py-3.5 text-right font-medium">{isAdmin ? '查看' : '操作'}</th></tr></thead><tbody className="divide-y divide-border">{filtered.map((item) => { const linked = expenseFor(item); return <tr key={item.id} className="group hover:bg-[#f8faf8]"><td className="max-w-72 px-5 py-4"><button type="button" onClick={() => setSelected(item)} className="block min-h-11 w-full cursor-pointer rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex items-center gap-1.5 font-medium text-ink">{item.sellerName}{duplicateIds.has(item.id) && <span title="疑似重复发票"><ShieldAlert className="size-4 shrink-0 text-rose-600" /></span>}</span><span className="mt-1 block font-mono text-xs text-muted-foreground">{item.number} · {item.type.replace('电子发票（', '').replace('）', '')}</span></button></td><td className="whitespace-nowrap px-4 py-4 text-muted-foreground">{item.date}</td><td className="whitespace-nowrap px-4 py-4 text-muted-foreground">{item.category}</td><td className="whitespace-nowrap px-4 py-4 text-right font-mono font-semibold text-ink">{money(item.amount)}</td><td className="px-4 py-4"><StatusPill status={item.status} /></td><td className="px-4 py-4 text-xs text-muted-foreground">{linked ? '已关联' : '未记录'}</td><td className="whitespace-nowrap px-5 py-3 text-right">{!isAdmin && <button type="button" onClick={() => linked ? setReimbursementExpense(linked) : setExpenseInvoice(item)} disabled={Boolean(linked?.reimbursementId)} className="min-h-11 cursor-pointer rounded-lg px-2.5 text-sm font-medium text-primary hover:bg-accent disabled:cursor-default disabled:text-muted-foreground">{linked?.reimbursementId ? '已入报销单' : linked ? '发起报销' : '记为费用'}</button>}<button type="button" onClick={() => setSelected(item)} className="min-h-11 cursor-pointer rounded-lg px-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-ink">详情</button></td></tr>})}</tbody></table></div>
        <div className="divide-y divide-border md:hidden">{filtered.map((item) => { const linked = expenseFor(item); return <div key={item.id} className="p-4"><button type="button" onClick={() => setSelected(item)} className="flex min-h-16 w-full cursor-pointer items-start justify-between gap-3 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="min-w-0"><span className="block text-sm font-medium text-ink">{item.sellerName}</span><span className="mt-1 block break-all font-mono text-xs text-muted-foreground">{item.number}</span></span><span className="shrink-0 font-mono text-sm font-semibold text-ink">{money(item.amount)}</span></button><div className="mt-2 flex items-center justify-between"><span className="text-xs text-muted-foreground">{item.date} · {item.category}</span><StatusPill status={item.status} /></div>{!isAdmin && <button type="button" onClick={() => linked ? setReimbursementExpense(linked) : setExpenseInvoice(item)} disabled={Boolean(linked?.reimbursementId)} className="mt-2 min-h-11 w-full cursor-pointer rounded-lg text-left text-sm font-medium text-primary disabled:text-muted-foreground">{linked?.reimbursementId ? '已加入报销单' : linked ? '发起报销' : '记为费用'}</button>}</div>})}</div>
      </>}
    </section>

    <InvoiceUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />
    <ExpenseDialog open={Boolean(expenseInvoice)} onOpenChange={(open) => !open && setExpenseInvoice(null)} invoice={expenseInvoice} />
    <ReimbursementDialog open={Boolean(reimbursementExpense)} onOpenChange={(open) => !open && setReimbursementExpense(null)} expense={reimbursementExpense} />

    <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {selected && <><DialogHeader><DialogTitle className="pr-8 font-display text-xl">{selected.sellerName}</DialogTitle><DialogDescription>{selected.type} · {selected.source}</DialogDescription></DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f3f7f4] p-4"><div><div className="text-xs text-muted-foreground">价税合计</div><div className="mt-1 font-mono text-2xl font-semibold text-primary">{money(selected.amount)}</div></div><StatusPill status={selected.status} /></div>
          {duplicateIds.has(selected.id) && <div className="flex gap-2 rounded-lg bg-rose-50 p-3 text-sm leading-6 text-rose-800"><ShieldAlert className="mt-1 size-4 shrink-0" />系统中存在相同发票代码与号码，请核对是否重复上传或重复报销。</div>}
          {(selected.buyerTaxId !== settings.taxId || selected.buyerName !== settings.companyName) && <div className="rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-900">购买方信息与企业设置不完全一致，请对照原票复核。企业税号：{settings.taxId}</div>}
          <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
            {[['发票号码', selected.number], ['发票代码', selected.code || '数电票无代码'], ['开票日期', selected.date], ['费用类别', selected.category], ['购买方名称', selected.buyerName], ['购买方税号', selected.buyerTaxId || '未填写'], ['销售方名称', selected.sellerName], ['销售方税号', selected.sellerTaxId || '未识别'], ['税额', money(selected.taxAmount)], ['费用说明', selected.notes || '—'], ['来源文件', selected.fileName || '手工录入'], ['记录来源', selected.source]].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1.5 break-words leading-6 text-ink">{value}</dd></div>)}
          </dl>
          <AttachmentPreviewCard attachments={selected.attachments} />
          {selected.rawText && <details className="rounded-lg border border-border p-3 text-sm"><summary className="min-h-11 cursor-pointer leading-10 text-primary">查看识别原文</summary><pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words pt-3 font-sans text-xs leading-5 text-muted-foreground">{selected.rawText}</pre></details>}
          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-between">{isAdmin ? <span className="text-xs text-muted-foreground">admin 只读核查模式（不直接改动业务台账）</span> : <Button type="button" variant="outline" onClick={() => { setDeleting(selected); setSelected(null) }} className="h-11 border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800">删除记录</Button>}<div className="flex gap-2"><Button type="button" variant="outline" onClick={() => setSelected(null)} className="h-11">关闭</Button>{!isAdmin && <Button type="button" onClick={() => { const linked = expenseFor(selected); setSelected(null); if (linked) setReimbursementExpense(linked); else setExpenseInvoice(selected) }} disabled={Boolean(expenseFor(selected)?.reimbursementId)} className="h-11"><Plus />{expenseFor(selected) ? '发起报销' : '记为费用'}</Button>}</div></div>
        </>}
      </DialogContent>
    </Dialog>


    <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
      <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除这张发票记录？</AlertDialogTitle><AlertDialogDescription>只会删除票面记录，已关联的费用会保留但不再关联发票。此操作无法撤销。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel className="h-11">取消</AlertDialogCancel><AlertDialogAction onClick={() => { void (async () => { if (!deleting) return; try { await deleteInvoice(deleting.id); toast.success('发票记录已删除'); setDeleting(null); setSelected(null) } catch (err) { toast.error(err instanceof Error ? err.message : '删除失败'); setDeleting(null) } })() }} className="h-11 bg-rose-700 hover:bg-rose-800">确认删除</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
    </AlertDialog>
  </>
}
