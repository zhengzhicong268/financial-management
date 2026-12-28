import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight, CheckCircle2, Clock3, Download, Landmark, ReceiptText, WalletCards } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, StatusPill } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { useFinance } from '@/hooks/useFinanceData'
import { currentMonth, downloadCsv, money, monthLabel, reimbursementAmount, shortDate } from '@/lib/finance'

export default function ReimbursementStats() {
  const { user } = useAuth()
  const { expenses, reimbursements } = useFinance()
  const [month, setMonth] = useState(currentMonth())
  const navigate = useNavigate()

  const monthlyReimbursements = useMemo(() => reimbursements.filter((item) => item.submitDate.startsWith(month)), [reimbursements, month])
  const monthlyExpenses = useMemo(() => expenses.filter((item) => item.date.startsWith(month)), [expenses, month])
  const pending = monthlyReimbursements.filter((item) => ['审批中', '待打款'].includes(item.status))
  const awaitingPayment = monthlyReimbursements.filter((item) => item.status === '待打款')
  const paid = monthlyReimbursements.filter((item) => item.status === '已报销')
  const unreimbursed = monthlyExpenses.filter((item) => !item.reimbursementId)
  const sumReimbursements = (items: typeof reimbursements) => items.reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0)
  const pendingAmount = sumReimbursements(pending)
  const unreimbursedAmount = unreimbursed.reduce((sum, item) => sum + item.amount, 0)
  const paidAmount = sumReimbursements(paid)
  const awaitingPaymentAmount = sumReimbursements(awaitingPayment)
  const totalAmount = sumReimbursements(monthlyReimbursements)

  const claimantData = Object.values(monthlyReimbursements.reduce<Record<string, { name: string; count: number; total: number; pending: number; paid: number }>>((result, item) => {
    if (!result[item.claimant]) result[item.claimant] = { name: item.claimant, count: 0, total: 0, pending: 0, paid: 0 }
    const amount = reimbursementAmount(item, expenses)
    result[item.claimant].count += 1
    result[item.claimant].total += amount
    if (['审批中', '待打款'].includes(item.status)) result[item.claimant].pending += amount
    if (item.status === '已报销') result[item.claimant].paid += amount
    return result
  }, {})).sort((a, b) => b.total - a.total)

  const exportStats = () => {
    const reimbursementRows = monthlyReimbursements.map((item) => ['报销单', item.submitDate, item.title, item.claimant, reimbursementAmount(item, expenses).toFixed(2), item.status])
    const expenseRows = unreimbursed.map((item) => ['未报销费用', item.date, item.title, '尚未关联报销人', item.amount.toFixed(2), '未报销'])
    downloadCsv(`报销统计_${month}.csv`, ['记录类型', '日期', '名称', '报销人', '金额', '状态'], [...reimbursementRows, ...expenseRows])
    toast.success('报销统计已导出')
  }

  return <>
    <PageHeader title="报销统计" description={`${user?.role === 'admin' ? '最高管理员' : user?.role === 'finance' ? '财务' : 'BOSS'}专属视图 · ${user?.name || ''}，集中核对待报销流程、未报销费用和已完成的付款登记。`}>
      <input aria-label="选择报销统计月份" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <Button type="button" variant="outline" onClick={exportStats} disabled={!monthlyReimbursements.length && !unreimbursed.length} className="h-11 bg-white"><Download />导出统计</Button>
    </PageHeader>

    <section className="grid overflow-hidden rounded-2xl border border-border bg-[#fcfdfc] sm:grid-cols-2 xl:grid-cols-5">
      <div className="border-b border-border p-5 sm:border-r xl:border-b-0"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="size-4 text-[#b87550]" />待报销</div><div data-testid="stat-pending-amount" className="mt-3 font-mono text-2xl font-semibold text-ink">{money(pendingAmount)}</div><div className="mt-2 text-xs text-muted-foreground">{pending.length} 张单据 · 审批中与待打款</div></div>
      <div className="border-b border-border p-5 xl:border-b-0 xl:border-r"><div className="flex items-center gap-2 text-xs text-muted-foreground"><WalletCards className="size-4 text-[#6a8d9c]" />未报销</div><div data-testid="stat-unreimbursed-amount" className="mt-3 font-mono text-2xl font-semibold text-ink">{money(unreimbursedAmount)}</div><div className="mt-2 text-xs text-muted-foreground">{unreimbursed.length} 笔费用 · 尚未关联报销单</div></div>
      <div className="border-b border-border p-5 sm:border-b-0 sm:border-r"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Landmark className="size-4 text-[#6a8d9c]" />其中：待打款</div><div className="mt-3 font-mono text-2xl font-semibold text-ink">{money(awaitingPaymentAmount)}</div><div className="mt-2 text-xs text-muted-foreground">{awaitingPayment.length} 张单据 · 已审批未登记付款</div></div>
      <div className="p-5"><div className="flex items-center gap-2 text-xs text-muted-foreground"><CheckCircle2 className="size-4 text-primary" />已报销</div><div data-testid="stat-paid-amount" className="mt-3 font-mono text-2xl font-semibold text-ink">{money(paidAmount)}</div><div className="mt-2 text-xs text-muted-foreground">{paid.length} 张单据 · 已登记线下打款</div></div>
      <div className="border-t border-border p-5 sm:col-span-2 sm:border-t-0 xl:col-span-1 xl:border-l"><div className="flex items-center gap-2 text-xs text-muted-foreground"><ReceiptText className="size-4 text-primary" />合计</div><div data-testid="stat-total-amount" className="mt-3 font-mono text-2xl font-semibold text-primary">{money(totalAmount)}</div><div className="mt-2 text-xs text-muted-foreground">{monthlyReimbursements.length} 张单据 · 全部报销申请</div></div>
    </section>

    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      <section className="overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]">
        <div className="flex items-center justify-between border-b border-border px-5 py-4 md:px-6"><div><h2 className="font-display text-lg font-semibold text-ink">待报销单据</h2><p className="mt-1 text-xs text-muted-foreground">审批中与已审批待打款的报销单</p></div><ReceiptText className="size-5 text-primary" /></div>
        <div className="divide-y divide-border">{pending.map((item) => <button type="button" key={item.id} onClick={() => navigate(`/reimbursements?q=${encodeURIComponent(item.title)}`)} className="flex min-h-[88px] w-full cursor-pointer items-center gap-3 px-5 py-4 text-left hover:bg-[#f5f8f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-6"><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{item.title}</span><span className="mt-1.5 block text-xs text-muted-foreground">{item.claimant} · {item.submitDate}</span><span className="mt-2 inline-block"><StatusPill status={item.status} /></span></span><span className="flex shrink-0 items-center gap-2 font-mono text-sm font-semibold text-ink">{money(reimbursementAmount(item, expenses))}<ArrowRight className="size-4 text-muted-foreground" /></span></button>)}{pending.length === 0 && <div className="flex min-h-56 flex-col items-center justify-center p-8 text-center"><CheckCircle2 className="size-8 text-primary/45" /><p className="mt-3 text-sm text-muted-foreground">{monthLabel(month)}没有待报销单据</p></div>}</div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]">
        <div className="flex items-center justify-between border-b border-border px-5 py-4 md:px-6"><div><h2 className="font-display text-lg font-semibold text-ink">未报销费用</h2><p className="mt-1 text-xs text-muted-foreground">尚未进入任何报销单的费用</p></div><Button type="button" variant="ghost" onClick={() => navigate('/reimbursements')} className="h-11 text-primary">去报销<ArrowRight /></Button></div>
        <div className="divide-y divide-border">{unreimbursed.slice(0, 6).map((item) => <button type="button" key={item.id} onClick={() => navigate(`/expenses?q=${encodeURIComponent(item.title)}`)} className="flex min-h-[76px] w-full cursor-pointer items-center gap-3 px-5 py-4 text-left hover:bg-[#f5f8f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-6"><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{item.title}</span><span className="mt-1.5 block text-xs text-muted-foreground">{shortDate(item.date)} · {item.category} · {item.invoiceId ? '已关联发票' : '未关联发票'}</span></span><span className="font-mono text-sm font-semibold text-ink">{money(item.amount)}</span></button>)}{unreimbursed.length === 0 && <div className="flex min-h-56 flex-col items-center justify-center p-8 text-center"><CheckCircle2 className="size-8 text-primary/45" /><p className="mt-3 text-sm text-muted-foreground">{monthLabel(month)}费用均已关联报销单</p></div>}</div>
      </section>
    </div>

    <section className="mt-6 overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]">
      <div className="border-b border-border px-5 py-4 md:px-6"><h2 className="font-display text-lg font-semibold text-ink">报销人汇总</h2><p className="mt-1 text-xs text-muted-foreground">按申请日期归属月份，金额由报销单关联费用汇总</p></div>
      {claimantData.length ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-6 py-3 font-medium">报销人</th><th className="px-6 py-3 font-medium">报销单数</th><th className="px-6 py-3 font-medium">申请总额</th><th className="px-6 py-3 font-medium">待报销</th><th className="px-6 py-3 font-medium">已报销</th></tr></thead><tbody className="divide-y divide-border">{claimantData.map((item) => <tr key={item.name}><td className="px-6 py-4 font-medium text-ink">{item.name}</td><td className="px-6 py-4 font-mono text-muted-foreground">{item.count}</td><td className="px-6 py-4 font-mono text-ink">{money(item.total)}</td><td className="px-6 py-4 font-mono text-[#9a5e3d]">{money(item.pending)}</td><td className="px-6 py-4 font-mono text-primary">{money(item.paid)}</td></tr>)}</tbody></table></div> : <div className="p-10 text-center text-sm text-muted-foreground">本月暂无报销单数据</div>}
    </section>
  </>
}
