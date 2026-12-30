import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight, CheckCircle2, Clock3, FilePlus2, Plus, ReceiptText, WalletCards } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { PageHeader, StatusPill } from '@/components/shared'
import InvoiceUploadDialog from '@/components/InvoiceUploadDialog'
import ExpenseDialog from '@/components/ExpenseDialog'
import { useFinance } from '@/hooks/useFinanceData'
import { useAuth } from '@/hooks/useAuth'
import { categories, currentMonth, money, monthLabel, reimbursementAmount, shortDate } from '@/lib/finance'

const chartColors = ['#176344', '#d0835e', '#6a8d9c', '#9c8b62', '#65746c', '#a1b6a9', '#b77676', '#8794a1']

export default function Dashboard() {
  const { expenses, reimbursements, settings } = useFinance()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const canViewBudget = Boolean(user && ['finance', 'boss'].includes(user.role))
  const monthlyBudget = settings.monthlyBudget ?? 0
  const [month, setMonth] = useState(currentMonth())
  const [uploadOpen, setUploadOpen] = useState(false)
  const [expenseOpen, setExpenseOpen] = useState(false)
  const navigate = useNavigate()
  const monthlyExpenses = expenses.filter((item) => item.date.startsWith(month))
  const monthlyReimbursements = reimbursements.filter((item) => item.submitDate.startsWith(month))
  const spent = monthlyExpenses.reduce((sum, item) => sum + item.amount, 0)
  const submitted = monthlyReimbursements.reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0)
  const paid = monthlyReimbursements.filter((item) => item.status === '已报销').reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0)
  const pending = reimbursements.filter((item) => ['审批中', '待打款'].includes(item.status))
  const budgetRatio = monthlyBudget ? Math.min(spent / monthlyBudget * 100, 100) : 0

  const trend = useMemo(() => {
    const [year, mon] = month.split('-').map(Number)
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date(year, mon - 6 + index, 1)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      return { name: `${date.getMonth() + 1}月`, amount: expenses.filter((item) => item.date.startsWith(key)).reduce((sum, item) => sum + item.amount, 0) }
    })
  }, [month, expenses])

  const categoryData = categories.map((category) => ({ name: category, value: monthlyExpenses.filter((item) => item.category === category).reduce((sum, item) => sum + item.amount, 0) })).filter((item) => item.value > 0).sort((a, b) => b.value - a.value)

  return <>
    <PageHeader title={`${monthLabel(month)}财务总览`} description="汇总费用、发票与报销进度，让待办和异常尽早浮出来。">
      <input aria-label="选择统计月份" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      {!isAdmin && <Button type="button" variant="outline" onClick={() => setExpenseOpen(true)} className="h-11 bg-white"><Plus />记录费用</Button>}
      {!isAdmin && <Button type="button" onClick={() => setUploadOpen(true)} className="h-11"><FilePlus2 />上传发票</Button>}
    </PageHeader>

    <section className="overflow-hidden rounded-2xl bg-[#173f31] text-white shadow-[0_16px_50px_rgba(23,63,49,0.10)]">
      <div className="grid lg:grid-cols-[1.2fr_1.8fr]">
        <div className="border-b border-white/10 p-6 md:p-8 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2 text-sm text-[#b8d1c2]"><WalletCards className="size-4" />本月费用支出</div>
          <div className="mt-4 font-mono text-4xl font-semibold tracking-[-0.04em] md:text-[2.75rem]">{money(spent)}</div>
          {canViewBudget ? <>
            <div className="mt-7 flex items-center justify-between text-xs text-[#b8d1c2]"><span>月度预算 {money(monthlyBudget)}</span><span className="font-mono">{monthlyBudget ? Math.round(spent / monthlyBudget * 100) : 0}%</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-[#a8d5b9] transition-[width]" style={{ width: `${budgetRatio}%` }} /></div>
            <p className="mt-3 text-xs leading-5 text-[#b8d1c2]">{spent > monthlyBudget ? '本月支出已超出预算，请检查大额费用。' : `距离预算上限还可支出 ${money(Math.max(monthlyBudget - spent, 0))}`}</p>
          </> : <p className="mt-7 text-xs leading-5 text-[#b8d1c2]">仅展示你当前权限可见的费用记录，共 {monthlyExpenses.length} 笔。</p>}
        </div>
        <div className="grid sm:grid-cols-3">
          <div className="border-b border-white/10 p-6 sm:border-b-0 sm:border-r md:p-7"><div className="text-sm text-[#b8d1c2]">本月申请报销</div><div className="mt-4 font-mono text-2xl font-semibold">{money(submitted)}</div><div className="mt-3 flex items-center gap-1.5 text-xs text-[#b8d1c2]"><ReceiptText className="size-3.5" />{monthlyReimbursements.length} 张报销单</div></div>
          <div className="border-b border-white/10 p-6 sm:border-b-0 sm:border-r md:p-7"><div className="text-sm text-[#b8d1c2]">本月已登记打款</div><div className="mt-4 font-mono text-2xl font-semibold">{money(paid)}</div><div className="mt-3 flex items-center gap-1.5 text-xs text-[#b8d1c2]"><CheckCircle2 className="size-3.5" />线下付款已登记</div></div>
          <div className="p-6 md:p-7"><div className="text-sm text-[#b8d1c2]">待处理报销</div><div className="mt-4 font-mono text-2xl font-semibold">{pending.length}<span className="ml-1 font-sans text-base font-normal">笔</span></div><button type="button" onClick={() => navigate('/reimbursements')} className="mt-3 flex min-h-8 cursor-pointer items-center gap-1.5 rounded text-xs text-[#d8e9de] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">查看审批进度<ArrowRight className="size-3.5" /></button></div>
        </div>
      </div>
    </section>

    <div className="mt-6 grid gap-6 xl:grid-cols-[1.65fr_1fr]">
      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
        <div className="flex items-start justify-between"><div><h2 className="font-display text-lg font-semibold text-ink">近六个月支出趋势</h2><p className="mt-1 text-xs text-muted-foreground">按费用发生日期统计，单位：元</p></div><button type="button" onClick={() => navigate('/reports')} className="flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-2 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">完整报表<ArrowRight className="size-4" /></button></div>
        <div className="mt-5 h-64 w-full">
          <ResponsiveContainer width="100%" height="100%"><AreaChart data={trend} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}><defs><linearGradient id="expenseFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#397c5d" stopOpacity={0.28} /><stop offset="100%" stopColor="#397c5d" stopOpacity={0.02} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#e5ebe7" strokeDasharray="3 3" /><XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68766e', fontSize: 12 }} dy={8} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#68766e', fontSize: 11 }} tickFormatter={(value) => value >= 10000 ? `${value / 10000}万` : String(value)} /><Tooltip formatter={(value) => [money(Number(value)), '支出']} contentStyle={{ borderRadius: 10, border: '1px solid #dfe6e1', fontSize: 12 }} /><Area isAnimationActive={false} type="monotone" dataKey="amount" stroke="#176344" strokeWidth={2.5} fill="url(#expenseFill)" activeDot={{ r: 5, fill: '#176344', stroke: '#fcfdfc', strokeWidth: 2 }} /></AreaChart></ResponsiveContainer>
        </div>
      </section>
      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
        <h2 className="font-display text-lg font-semibold text-ink">本月费用构成</h2><p className="mt-1 text-xs text-muted-foreground">了解费用主要流向哪里</p>
        {categoryData.length ? <div className="mt-3 grid items-center sm:grid-cols-[0.9fr_1.1fr] xl:grid-cols-1 2xl:grid-cols-[0.9fr_1.1fr]"><div className="relative h-48"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie isAnimationActive={false} data={categoryData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={76} paddingAngle={3} stroke="none">{categoryData.map((entry, index) => <Cell key={entry.name} fill={chartColors[index % chartColors.length]} />)}</Pie><Tooltip formatter={(value) => money(Number(value))} contentStyle={{ borderRadius: 10, border: '1px solid #dfe6e1', fontSize: 12 }} /></PieChart></ResponsiveContainer><div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"><span className="text-xs text-muted-foreground">费用类别</span><span className="mt-1 font-mono text-lg font-semibold text-ink">{categoryData.length}</span></div></div><div className="space-y-2.5">{categoryData.slice(0, 5).map((item, index) => <div key={item.name} className="flex items-center gap-2 text-xs"><span className="size-2 rounded-full" style={{ background: chartColors[index % chartColors.length] }} /><span className="flex-1 text-muted-foreground">{item.name}</span><span className="font-mono font-medium text-ink">{spent ? Math.round(item.value / spent * 100) : 0}%</span></div>)}</div></div> : <div className="flex h-56 items-center justify-center text-sm text-muted-foreground">本月还没有费用记录</div>}
      </section>
    </div>

    <div className="mt-6 grid gap-6 xl:grid-cols-[1.65fr_1fr]">
      <section className="overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]">
        <div className="flex items-center justify-between border-b border-border px-5 py-4 md:px-6"><div><h2 className="font-display text-lg font-semibold text-ink">最近费用</h2><p className="mt-1 text-xs text-muted-foreground">{monthLabel(month)}新记录</p></div><button type="button" onClick={() => navigate('/expenses')} className="min-h-11 cursor-pointer rounded-lg px-3 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">全部费用</button></div>
        <div className="divide-y divide-border">{monthlyExpenses.slice(0, 5).map((item) => <button type="button" key={item.id} onClick={() => navigate(`/expenses?q=${encodeURIComponent(item.title)}`)} className="flex min-h-[72px] w-full cursor-pointer items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-[#f5f8f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-6"><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#edf3ef] text-primary"><WalletCards className="size-4" /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{item.title}</span><span className="mt-1 block text-xs text-muted-foreground">{shortDate(item.date)} · {item.category}{item.invoiceId ? ' · 已关联发票' : ' · 未关联发票'}</span></span><span className="font-mono text-sm font-semibold text-ink">{money(item.amount)}</span></button>)}{monthlyExpenses.length === 0 && <div className="p-10 text-center text-sm text-muted-foreground">本月还没有费用，点击“记录费用”开始。</div>}</div>
      </section>
      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
        <div className="flex items-center justify-between"><div><h2 className="font-display text-lg font-semibold text-ink">报销进度</h2><p className="mt-1 text-xs text-muted-foreground">需要继续推进的报销单</p></div><Clock3 className="size-5 text-[#d0835e]" /></div>
        <div className="mt-5 space-y-3">{pending.slice(0, 4).map((item) => <button type="button" key={item.id} onClick={() => navigate(`/reimbursements?q=${encodeURIComponent(item.title)}`)} className="block min-h-20 w-full cursor-pointer rounded-xl bg-[#f5f7f6] p-3.5 text-left hover:bg-[#edf3ef] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium text-ink">{item.title}</span><StatusPill status={item.status} /></div><div className="mt-2 flex items-center justify-between text-xs text-muted-foreground"><span>{item.claimant} · {item.submitDate}</span><span className="font-mono text-ink">{money(reimbursementAmount(item, expenses))}</span></div></button>)}{pending.length === 0 && <div className="flex h-44 flex-col items-center justify-center text-center"><CheckCircle2 className="size-8 text-primary/50" /><p className="mt-3 text-sm text-muted-foreground">报销都已处理完成</p></div>}</div>
      </section>
    </div>
    <InvoiceUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />
    <ExpenseDialog open={expenseOpen} onOpenChange={setExpenseOpen} />
  </>
}
