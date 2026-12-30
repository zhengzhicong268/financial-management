import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDownRight, ArrowUpRight, Download, FileWarning, Lightbulb, Printer, ReceiptText } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useFinance } from '@/hooks/useFinanceData'
import { useAuth } from '@/hooks/useAuth'
import { categories, currentMonth, downloadCsv, money, monthLabel, reimbursementAmount } from '@/lib/finance'

const colors = ['#176344', '#d0835e', '#6a8d9c', '#9c8b62', '#65746c', '#a1b6a9', '#b77676', '#8794a1']

function previousMonth(month: string) {
  const [year, mon] = month.split('-').map(Number)
  const date = new Date(year, mon - 2, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export default function Reports() {
  const { invoices, expenses, reimbursements, settings } = useFinance()
  const { user } = useAuth()
  const canViewBudget = Boolean(user && ['finance', 'boss'].includes(user.role))
  const monthlyBudget = settings.monthlyBudget ?? 0
  const [month, setMonth] = useState(currentMonth())
  const previous = previousMonth(month)
  const monthly = expenses.filter((item) => item.date.startsWith(month))
  const monthlyReimbursements = reimbursements.filter((item) => item.submitDate.startsWith(month))
  const total = monthly.reduce((sum, item) => sum + item.amount, 0)
  const previousTotal = expenses.filter((item) => item.date.startsWith(previous)).reduce((sum, item) => sum + item.amount, 0)
  const change = previousTotal ? (total - previousTotal) / previousTotal * 100 : 0
  const submitted = monthlyReimbursements.reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0)
  const paid = monthlyReimbursements.filter((item) => item.status === '已报销').reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0)
  const invoiceCoverage = monthly.length ? monthly.filter((item) => item.invoiceId).length / monthly.length * 100 : 0

  const categoryData = categories.map((name) => ({ name, amount: monthly.filter((item) => item.category === name).reduce((sum, item) => sum + item.amount, 0) })).filter((item) => item.amount > 0).sort((a, b) => b.amount - a.amount)
  const vendorData = Object.values(monthly.reduce<Record<string, { name: string; amount: number; count: number }>>((result, item) => {
    const name = item.vendor || '未填写收款方'
    if (!result[name]) result[name] = { name, amount: 0, count: 0 }
    result[name].amount += item.amount
    result[name].count += 1
    return result
  }, {})).sort((a, b) => b.amount - a.amount)

  const trend = useMemo(() => {
    const [year, mon] = month.split('-').map(Number)
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date(year, mon - 6 + index, 1)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      return { name: `${date.getMonth() + 1}月`, 费用: expenses.filter((item) => item.date.startsWith(key)).reduce((sum, item) => sum + item.amount, 0), 报销: reimbursements.filter((item) => item.submitDate.startsWith(key)).reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0) }
    })
  }, [month, expenses, reimbursements])

  const exportReport = () => {
    downloadCsv(`月度财务报表_${month}.csv`, ['费用日期', '费用用途', '类别', '商家/收款方', '金额', '支付方式', '发票号码', '报销状态'], monthly.map((item) => [item.date, item.title, item.category, item.vendor, item.amount.toFixed(2), item.paymentMethod, invoices.find((invoice) => invoice.id === item.invoiceId)?.number || '', reimbursements.find((reimbursement) => reimbursement.id === item.reimbursementId)?.status || '未报销']))
    toast.success('月度费用报表已导出')
  }

  return <>
    <PageHeader title="报表分析" description="从支出趋势、费用类别和供应商三个角度复盘每月花费，为预算和审批提供依据。">
      <input aria-label="选择报表月份" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <Button type="button" variant="outline" onClick={() => window.print()} className="h-11 bg-white"><Printer />打印 / 存为 PDF</Button>
      <Button type="button" onClick={exportReport} disabled={!monthly.length} className="h-11"><Download />导出报表</Button>
    </PageHeader>

    <section className="grid overflow-hidden rounded-2xl border border-border bg-[#fcfdfc] sm:grid-cols-2 xl:grid-cols-4">
      <div className="border-b border-border p-5 sm:border-r xl:border-b-0"><div className="text-xs text-muted-foreground">{monthLabel(month)}支出</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(total)}</div><div className={`mt-2 flex items-center gap-1 text-xs ${change > 0 ? 'text-rose-700' : 'text-primary'}`}>{change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}较上月 {Math.abs(change).toFixed(1)}%</div></div>
      <div className="border-b border-border p-5 xl:border-b-0 xl:border-r"><div className="text-xs text-muted-foreground">本月报销申请</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(submitted)}</div><div className="mt-2 text-xs text-muted-foreground">{monthlyReimbursements.length} 张报销单</div></div>
      <div className="border-b border-border p-5 sm:border-b-0 sm:border-r"><div className="text-xs text-muted-foreground">本月已登记打款</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(paid)}</div><div className="mt-2 text-xs text-muted-foreground">申请金额付款登记率 {submitted ? Math.round(paid / submitted * 100) : 0}%</div></div>
      <div className="p-5"><div className="text-xs text-muted-foreground">费用发票关联率</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{invoiceCoverage.toFixed(0)}%</div><div className="mt-2 text-xs text-muted-foreground">{canViewBudget ? `月度预算使用 ${monthlyBudget ? Math.round(total / monthlyBudget * 100) : 0}%` : `本月共 ${monthly.length} 笔费用记录`}</div></div>
    </section>

    <div className="mt-6 grid gap-6 xl:grid-cols-[1.45fr_1fr]">
      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6"><h2 className="font-display text-lg font-semibold text-ink">费用与报销金额对照</h2><p className="mt-1 text-xs text-muted-foreground">费用按发生日期，报销按申请日期统计</p><div className="mt-5 h-72"><ResponsiveContainer width="100%" height="100%"><BarChart data={trend} margin={{ top: 8, right: 0, left: -12, bottom: 0 }}><CartesianGrid vertical={false} stroke="#e5ebe7" strokeDasharray="3 3" /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68766e', fontSize: 12 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#68766e', fontSize: 11 }} tickFormatter={(value) => value >= 10000 ? `${value / 10000}万` : String(value)} /><Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 10, border: '1px solid #dfe6e1', fontSize: 12 }} /><Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} /><Bar isAnimationActive={false} dataKey="费用" fill="#176344" radius={[5, 5, 0, 0]} maxBarSize={28} /><Bar isAnimationActive={false} dataKey="报销" fill="#c8dacf" radius={[5, 5, 0, 0]} maxBarSize={28} /></BarChart></ResponsiveContainer></div></section>
      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6"><h2 className="font-display text-lg font-semibold text-ink">本月类别排行</h2><p className="mt-1 text-xs text-muted-foreground">找出本月主要支出方向</p>{categoryData.length ? <div className="mt-5 h-72"><ResponsiveContainer width="100%" height="100%"><BarChart data={categoryData} layout="vertical" margin={{ top: 0, right: 12, left: 8, bottom: 0 }}><XAxis type="number" hide /><YAxis type="category" dataKey="name" axisLine={false} tickLine={false} width={64} tick={{ fill: '#43534a', fontSize: 12 }} /><Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 10, border: '1px solid #dfe6e1', fontSize: 12 }} /><Bar isAnimationActive={false} dataKey="amount" radius={[0, 5, 5, 0]} maxBarSize={18}>{categoryData.map((item, index) => <Cell key={item.name} fill={colors[index % colors.length]} />)}</Bar></BarChart></ResponsiveContainer></div> : <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">本月暂无可分析的费用</div>}</section>
    </div>

    <div className="mt-6 grid gap-6 xl:grid-cols-[1.45fr_1fr]">
      <section className="overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]"><div className="border-b border-border px-5 py-4 md:px-6"><h2 className="font-display text-lg font-semibold text-ink">供应商支出排行</h2><p className="mt-1 text-xs text-muted-foreground">按本月费用金额从高到低排列</p></div>{vendorData.length ? <div className="divide-y divide-border">{vendorData.slice(0, 6).map((item, index) => <div key={item.name} className="flex items-center gap-3 px-5 py-4 md:px-6"><span className="w-5 font-mono text-xs text-muted-foreground">{String(index + 1).padStart(2, '0')}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{item.name}</span><span className="mt-1 block text-xs text-muted-foreground">{item.count} 笔费用</span></span><span className="font-mono text-sm font-semibold text-ink">{money(item.amount)}</span></div>)}</div> : <div className="p-10 text-center text-sm text-muted-foreground">暂无供应商费用数据</div>}</section>
      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6"><div className="flex items-center gap-2"><Lightbulb className="size-5 text-[#b87550]" /><h2 className="font-display text-lg font-semibold text-ink">本月财务提示</h2></div><div className="mt-5 space-y-4 text-sm leading-6">
        <div className="flex gap-3"><ReceiptText className="mt-1 size-4 shrink-0 text-primary" /><p className="text-muted-foreground">{categoryData[0] ? <><strong className="font-medium text-ink">{categoryData[0].name}</strong>是本月最大支出类别，共 {money(categoryData[0].amount)}，占 {Math.round(categoryData[0].amount / total * 100)}%。</> : '本月还没有足够数据生成类别建议。'}</p></div>
        <div className="flex gap-3"><FileWarning className="mt-1 size-4 shrink-0 text-[#b87550]" /><p className="text-muted-foreground">{monthly.filter((item) => !item.invoiceId).length ? <>有 <strong className="font-medium text-ink">{monthly.filter((item) => !item.invoiceId).length} 笔</strong>费用尚未关联发票，建议报销前补齐或备注原因。</> : '本月费用均已关联发票，票据完整度良好。'}</p></div>
        <div className="flex gap-3"><ArrowUpRight className="mt-1 size-4 shrink-0 text-primary" /><p className="text-muted-foreground">{canViewBudget ? (total > monthlyBudget ? <>本月已超预算 {money(total - monthlyBudget)}，建议复核非固定支出。</> : <>本月预算剩余 {money(Math.max(monthlyBudget - total, 0))}，可在设置中调整预算。</>) : <>本月共记录 {monthly.length} 笔费用，其中 {monthly.filter((item) => !item.invoiceId).length} 笔尚未关联发票。</>}</p></div>
      </div></section>
    </div>
  </>
}
