import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Download, FileSpreadsheet, Pencil, Plus, ReceiptText, Trash2, WalletCards } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, EmptyState, StatusPill } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { SearchInput } from '@/components/SearchInput'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import ExpenseDialog from '@/components/ExpenseDialog'
import ExpenseImportDialog from '@/components/ExpenseImportDialog'
import ReimbursementDialog from '@/components/ReimbursementDialog'
import { useFinance } from '@/hooks/useFinanceData'
import { useAuth } from '@/hooks/useAuth'
import { categories, currentMonth, downloadCsv, money, monthLabel } from '@/lib/finance'
import type { Expense } from '@/types'

export default function Expenses() {
  const { expenses, invoices, reimbursements, deleteExpense } = useFinance()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [searchParams, setSearchParams] = useSearchParams()
  const [month, setMonth] = useState(currentMonth())
  const [category, setCategory] = useState('全部类别')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editing, setEditing] = useState<Expense | null>(null)
  const [deleting, setDeleting] = useState<Expense | null>(null)
  const [reimbursing, setReimbursing] = useState<Expense | null>(null)
  const query = searchParams.get('q') || ''
  const setQuery = (value: string) => setSearchParams(value ? { q: value } : {})

  const filtered = useMemo(() => expenses.filter((item) => item.date.startsWith(month) && (category === '全部类别' || item.category === category) && `${item.title}${item.vendor}${item.category}${item.ownerName || ''}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date)), [expenses, month, category, query])
  const total = filtered.reduce((sum, item) => sum + item.amount, 0)
  const linkedCount = filtered.filter((item) => item.invoiceId).length
  const statusFor = (expense: Expense) => reimbursements.find((item) => item.id === expense.reimbursementId)?.status

  const exportExpenses = () => {
    downloadCsv(`费用明细_${month}.csv`, ['费用日期', '费用用途', '类别', '商家/收款方', '金额', '支付方式', '关联发票号码', '报销单号', '备注'], filtered.map((item) => [item.date, item.title, item.category, item.vendor, item.amount.toFixed(2), item.paymentMethod, invoices.find((invoice) => invoice.id === item.invoiceId)?.number || '', item.reimbursementId || '', item.notes]))
    toast.success(`已导出 ${filtered.length} 笔费用`)
  }

  return <>
    <PageHeader title="费用记录" description="按费用发生日期记录真实支出，关联发票与报销单，月度金额自动汇总。">
      <input aria-label="选择费用月份" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      {!isAdmin && <Button type="button" variant="outline" onClick={() => setImportOpen(true)} className="h-11 bg-white"><FileSpreadsheet />Excel 批量导入</Button>}
      <Button type="button" variant="outline" onClick={exportExpenses} disabled={!filtered.length} className="h-11 bg-white"><Download />导出明细</Button>
      {!isAdmin && <Button type="button" onClick={() => { setEditing(null); setDialogOpen(true) }} className="h-11"><Plus />记录费用</Button>}
    </PageHeader>

    <section className="mb-6 grid overflow-hidden rounded-2xl border border-border bg-[#fcfdfc] sm:grid-cols-3">
      <div className="border-b border-border p-5 sm:border-b-0 sm:border-r"><div className="text-xs text-muted-foreground">{monthLabel(month)}费用合计</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(total)}</div></div>
      <div className="border-b border-border p-5 sm:border-b-0 sm:border-r"><div className="text-xs text-muted-foreground">费用笔数</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{filtered.length}<span className="ml-1 font-sans text-sm font-normal">笔</span></div></div>
      <div className="p-5"><div className="text-xs text-muted-foreground">发票关联率</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{filtered.length ? Math.round(linkedCount / filtered.length * 100) : 0}%</div><div className="mt-1 text-xs text-muted-foreground">{linkedCount} / {filtered.length} 笔已关联</div></div>
    </section>

    <section className="mb-5 grid gap-3 rounded-2xl border border-border bg-[#fcfdfc] p-4 md:grid-cols-[1fr_190px]">
      <SearchInput ariaLabel="搜索费用" value={query} onChange={setQuery} placeholder="搜索用途、商家、类别或姓名" />
      <select aria-label="按费用类别筛选" value={category} onChange={(event) => setCategory(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option>全部类别</option>{categories.map((item) => <option key={item}>{item}</option>)}</select>
    </section>

    <section className="overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]">
      {filtered.length === 0 ? <EmptyState title="本月没有匹配的费用" description={isAdmin ? 'admin 为只读核查视图，不直接录入费用。' : '可以调整月份或筛选条件，也可以立即记录一笔新费用。'} action={isAdmin ? undefined : '记录一笔费用'} onAction={() => { setEditing(null); setDialogOpen(true) }} /> : <>
        <div className="hidden overflow-x-auto md:block"><table className="w-full text-left text-sm"><thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-5 py-3.5 font-medium">费用用途</th><th className="px-4 py-3.5 font-medium">日期</th><th className="px-4 py-3.5 font-medium">类别</th><th className="px-4 py-3.5 font-medium">支付方式</th><th className="px-4 py-3.5 text-right font-medium">金额</th><th className="px-4 py-3.5 font-medium">票据 / 报销</th><th className="px-5 py-3.5 text-right font-medium">操作</th></tr></thead><tbody className="divide-y divide-border">{filtered.map((item) => { const status = statusFor(item); return <tr key={item.id} className="hover:bg-[#f8faf8]"><td className="max-w-80 px-5 py-4"><div className="truncate font-medium text-ink">{item.title}</div><div className="mt-1 truncate text-xs text-muted-foreground">{item.vendor || '未填写收款方'}{item.ownerName ? ` · ${item.ownerName}` : ''}</div></td><td className="whitespace-nowrap px-4 py-4 text-muted-foreground">{item.date}</td><td className="whitespace-nowrap px-4 py-4 text-muted-foreground">{item.category}</td><td className="whitespace-nowrap px-4 py-4 text-muted-foreground">{item.paymentMethod}</td><td className="whitespace-nowrap px-4 py-4 text-right font-mono font-semibold text-ink">{money(item.amount)}</td><td className="px-4 py-4"><div className="flex flex-col items-start gap-1.5 text-xs">{item.invoiceId ? <span className="text-primary">已附发票</span> : <span className="text-muted-foreground">无发票</span>}{status && <StatusPill status={status} />}</div></td><td className="whitespace-nowrap px-5 py-3 text-right">{isAdmin ? <span className="text-xs text-muted-foreground">只读</span> : <><button type="button" title="编辑费用" aria-label={`编辑 ${item.title}`} onClick={() => { setEditing(item); setDialogOpen(true) }} className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-primary"><Pencil className="size-4" /></button><button type="button" title={status ? '费用已在报销单中' : '加入报销单'} aria-label={`报销 ${item.title}`} disabled={Boolean(item.reimbursementId)} onClick={() => setReimbursing(item)} className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-primary disabled:opacity-30"><ReceiptText className="size-4" /></button><button type="button" title="删除费用" aria-label={`删除 ${item.title}`} onClick={() => setDeleting(item)} className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-rose-50 hover:text-rose-700"><Trash2 className="size-4" /></button></>}</td></tr>})}</tbody></table></div>
        <div className="divide-y divide-border md:hidden">{filtered.map((item) => { const status = statusFor(item); return <div key={item.id} className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="text-sm font-medium text-ink">{item.title}</div><div className="mt-1 text-xs text-muted-foreground">{item.date} · {item.category}</div></div><div className="shrink-0 font-mono text-sm font-semibold text-ink">{money(item.amount)}</div></div><div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><WalletCards className="size-3.5" />{item.paymentMethod}{item.invoiceId && <span className="text-primary">· 已附发票</span>}{status && <StatusPill status={status} />}</div>{!isAdmin && <div className="mt-2 flex gap-2"><Button type="button" variant="outline" onClick={() => { setEditing(item); setDialogOpen(true) }} className="h-11 flex-1">编辑</Button><Button type="button" variant="outline" disabled={Boolean(item.reimbursementId)} onClick={() => setReimbursing(item)} className="h-11 flex-1">报销</Button><Button type="button" variant="outline" onClick={() => setDeleting(item)} className="h-11 flex-1 text-rose-700">删除</Button></div>}</div>})}</div>
      </>}
    </section>

    <ExpenseImportDialog open={importOpen} onOpenChange={setImportOpen} />
    <ExpenseDialog open={dialogOpen} onOpenChange={setDialogOpen} expense={editing} />
    <ReimbursementDialog open={Boolean(reimbursing)} onOpenChange={(open) => !open && setReimbursing(null)} expense={reimbursing} />
    <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除这笔费用？</AlertDialogTitle><AlertDialogDescription>费用会从月度统计中移除（软删除并保留审计记录）。已加入报销单的费用需先驳回或删除对应报销单后才能删除。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel className="h-11">取消</AlertDialogCancel><AlertDialogAction onClick={() => { void (async () => { if (!deleting) return; try { await deleteExpense(deleting.id); toast.success('费用记录已删除'); setDeleting(null) } catch (err) { toast.error(err instanceof Error ? err.message : '删除失败'); setDeleting(null) } })() }} className="h-11 bg-rose-700 hover:bg-rose-800">确认删除</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>
}
