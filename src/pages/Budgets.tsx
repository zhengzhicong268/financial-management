import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Building2, Download, Pencil, Plus, Settings2, ShieldAlert } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { toast } from 'sonner'
import { Field, PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { apiBlob, apiRequest, saveBlobAsFile } from '@/lib/api'
import { money } from '@/lib/finance'

interface BudgetUsage {
  budget: number
  spent: number
  remaining: number
  usagePct: number
  overBudget: boolean
  hasBudget: boolean
}

interface DepartmentBudgetRow extends BudgetUsage {
  departmentId: string
  departmentName: string
  warnPct: number
  hardBlock: boolean
  warning: boolean
}

interface BudgetOverview {
  scope: 'company' | 'department'
  canEdit: boolean
  period: { year: number; month: number; label: string }
  company?: BudgetUsage & { monthlyBudget: number; annualBudget: number }
  departments: DepartmentBudgetRow[]
}

interface OverrunRow {
  id: string
  code: string
  departmentId: string
  departmentName: string
  year: number
  month: number
  periodLabel: string
  currentBudget: number
  proposedBudget: number
  appliedPreviousBudget: number | null
  appliedBudget: number | null
  reason: string
  status: string
  statusLabel: string
  applicantUserId: string
  applicantName: string
  managerReviewNote: string
  financeReviewNote: string
  appliedAt: string | null
  createdAt: string
  canManagerReview: boolean
  canFinanceReview: boolean
  canCancel: boolean
}

interface TrendMonthRow {
  month: number
  budget: number
  spent: number
  remaining: number
  usagePct: number
  hasBudget: boolean
  overBudget: boolean
}

interface TrendSeries {
  monthly: TrendMonthRow[]
  annual: { budget: number; spent: number; prevYearSpent: number; yoyPct: number | null }
  focus: TrendMonthRow & { prevMonthSpent: number; prevYearMonthSpent: number; momPct: number | null; yoyPct: number | null }
}

interface BudgetTrend {
  scope: 'company' | 'department'
  year: number
  month: number
  focusMonth: number
  focusLabel: string
  company?: TrendSeries
  departments: Array<{ departmentId: string; departmentName: string } & TrendSeries>
}

const defaultYear = new Date().getFullYear()
const defaultMonth = new Date().getMonth() + 1

const statusBadgeClass: Record<string, string> = {
  PENDING_MANAGER: 'bg-amber-50 text-amber-800 border-amber-200',
  PENDING_FINANCE: 'bg-sky-50 text-sky-800 border-sky-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  CANCELLED: 'bg-stone-100 text-stone-600 border-stone-200',
}

function ProgressBar({ value, danger, warning }: { value: number; danger: boolean; warning?: boolean }) {
  const color = danger ? 'bg-rose-500' : warning ? 'bg-amber-500' : 'bg-primary'
  return <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e7ede9]"><div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, value)}%` }} /></div>
}

export default function Budgets() {
  const [searchParams] = useSearchParams()
  const initialYear = Number(searchParams.get('year')) || defaultYear
  const initialMonthParam = Number(searchParams.get('month'))
  const initialMonth = searchParams.get('month') !== null && initialMonthParam >= 0 && initialMonthParam <= 12 ? initialMonthParam : defaultMonth

  const [year, setYear] = useState(String(initialYear))
  const [month, setMonth] = useState(String(initialMonth))
  const [data, setData] = useState<BudgetOverview | null>(null)
  const [overruns, setOverruns] = useState<OverrunRow[]>([])
  const [trend, setTrend] = useState<BudgetTrend | null>(null)
  const [trendScope, setTrendScope] = useState('company')
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')

  const [editing, setEditing] = useState<DepartmentBudgetRow | null>(null)
  const [budgetInput, setBudgetInput] = useState('0')
  const [warnPctInput, setWarnPctInput] = useState('80')
  const [hardBlockInput, setHardBlockInput] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dialogError, setDialogError] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState({ departmentId: '', month: String(initialMonth), proposedBudget: '', reason: '' })

  const [reviewTarget, setReviewTarget] = useState<{ row: OverrunRow; stage: 'manager' | 'finance'; approved: boolean } | null>(null)
  const [reviewNote, setReviewNote] = useState('')

  const navigate = useNavigate()
  const isGlobal = data?.scope === 'company'
  const canInitiate = Boolean(data && (data.scope === 'company' || data.departments.length > 0))

  const load = useCallback(async () => {
    const selectedYear = Number(year) || defaultYear
    const selectedMonth = Number(month)
    const [overview, overrunList, trendData] = await Promise.all([
      apiRequest<BudgetOverview>(`/budgets?year=${selectedYear}&month=${selectedMonth}`),
      apiRequest<OverrunRow[]>(`/budgets/overruns?year=${selectedYear}`),
      apiRequest<BudgetTrend>(`/budgets/trend?year=${selectedYear}&month=${selectedMonth}`),
    ])
    setData(overview)
    setOverruns(overrunList)
    setTrend(trendData)
    setError('')
  }, [year, month])

  const downloadReport = async () => {
    setExporting(true)
    try {
      const selectedYear = Number(year) || defaultYear
      const selectedMonth = Number(month)
      const blob = await apiBlob(`/budgets/export?year=${selectedYear}&month=${selectedMonth}`)
      const suffix = selectedMonth === 0 ? '年度' : `${selectedMonth}月`
      saveBlobAsFile(blob, `${isGlobal ? '预算执行报表' : '部门预算执行'}_${selectedYear}年${suffix}.xlsx`)
      toast.success('预算执行 Excel 已导出（仅包含当前身份可见的预算范围）')
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '导出预算报表失败')
    } finally {
      setExporting(false)
    }
  }

  const trendSeries: TrendSeries | undefined = trend
    ? isGlobal
      ? (trendScope === 'company' ? trend.company : trend.departments.find((d) => d.departmentId === trendScope) || trend.company)
      : trend.departments[0]
    : undefined
  const pctText = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${value > 0 ? '+' : ''}${value}%`)

  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch((reason) => setError(reason instanceof Error ? reason.message : '预算加载失败')) }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const openEdit = (row: DepartmentBudgetRow) => {
    setEditing(row)
    setBudgetInput(String(row.budget || 0))
    setWarnPctInput(String(row.warnPct || 80))
    setHardBlockInput(Boolean(row.hardBlock))
    setDialogError('')
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!editing) return
    const value = Number(budgetInput)
    const warnPct = Number(warnPctInput)
    if (!Number.isFinite(value) || value < 0) return setDialogError('预算金额不能小于 0')
    if (!Number.isInteger(warnPct) || warnPct < 10 || warnPct > 100) return setDialogError('预警比例需为 10 到 100 之间的整数')
    setSaving(true)
    setDialogError('')
    try {
      await apiRequest(`/budgets/departments/${editing.departmentId}`, {
        method: 'PUT',
        body: { year: Number(year), month: Number(month), budget: value, warnPct, hardBlock: hardBlockInput },
      })
      setEditing(null)
      await load()
      toast.success(`部门预算已保存，${data?.period.label || '当前周期'}立即生效`)
    } catch (reason) {
      setDialogError(reason instanceof Error ? reason.message : '保存部门预算失败')
    } finally {
      setSaving(false)
    }
  }

  const openCreateOverrun = (presetDepartmentId?: string) => {
    const defaultDeptId = presetDepartmentId || (data?.departments[0]?.departmentId ?? '')
    const currentRow = data?.departments.find((d) => d.departmentId === defaultDeptId)
    const suggested = currentRow && currentRow.budget > 0 ? String(Math.ceil(currentRow.budget * 1.2 * 100) / 100) : ''
    setCreateForm({ departmentId: defaultDeptId, month, proposedBudget: suggested, reason: '' })
    setDialogError('')
    setCreateOpen(true)
  }

  const submitOverrun = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setDialogError('')
    try {
      await apiRequest('/budgets/overruns', {
        method: 'POST',
        body: {
          departmentId: createForm.departmentId,
          year: Number(year) || defaultYear,
          month: Number(createForm.month),
          proposedBudget: Number(createForm.proposedBudget),
          reason: createForm.reason,
        },
      })
      setCreateOpen(false)
      await load()
      toast.success('超预算申请已提交，待部门管理层确认')
    } catch (reason) {
      setDialogError(reason instanceof Error ? reason.message : '提交超预算申请失败')
    } finally {
      setSaving(false)
    }
  }

  const submitReview = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!reviewTarget) return
    if (!reviewTarget.approved && !reviewNote.trim()) return setDialogError('驳回申请时必须填写审批意见')
    setSaving(true)
    setDialogError('')
    try {
      await apiRequest(`/budgets/overruns/${reviewTarget.row.id}/review`, {
        method: 'POST',
        body: { stage: reviewTarget.stage, approved: reviewTarget.approved, note: reviewNote },
      })
      setReviewTarget(null)
      await load()
      toast.success(reviewTarget.approved ? (reviewTarget.stage === 'finance' ? '复核通过，部门预算已生效' : '部门管理层已确认，转财务复核') : '申请已驳回')
    } catch (reason) {
      setDialogError(reason instanceof Error ? reason.message : '审批操作失败')
    } finally {
      setSaving(false)
    }
  }

  const cancelOverrun = async (row: OverrunRow) => {
    try {
      await apiRequest(`/budgets/overruns/${row.id}/cancel`, { method: 'POST', body: {} })
      await load()
      toast.success('超预算申请已撤回')
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '撤回失败')
    }
  }

  return <div>
    <PageHeader title={isGlobal ? '预算管理' : `${data?.departments[0]?.departmentName || ''}预算`} description={isGlobal ? '查看公司年度与月度预算，配置部门预算、预警线与硬拦截，并处理超预算申请。' : '仅显示你作为部门管理层被授权查看的本部门预算，可发起本部门超预算申请。'}>
      <Input aria-label="预算年份" type="number" min="2000" max="2100" value={year} onChange={(event) => setYear(event.target.value)} className="h-11 w-28 bg-white font-mono" />
      <select aria-label="预算周期" value={month} onChange={(event) => setMonth(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <option value="0">年度预算</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={String(index + 1)}>{index + 1} 月预算</option>)}
      </select>
      {canInitiate && <Button type="button" onClick={() => openCreateOverrun()} className="h-11"><Plus />发起超预算申请</Button>}
      {isGlobal && <Button type="button" variant="outline" onClick={() => navigate('/settings')} className="h-11 bg-white"><Settings2 />设置公司预算</Button>}
    </PageHeader>

    {error && <div role="alert" className="mb-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
    {!data && !error && <div className="rounded-2xl border border-border bg-[#fcfdfc] p-10 text-center text-sm text-muted-foreground">正在加载预算数据…</div>}

    {data?.company && (
      <section className="mb-6 grid gap-4 md:grid-cols-2" data-testid="company-budget-section" aria-label="公司预算摘要">
        <div className="rounded-2xl bg-[#173f31] p-6 text-white">
          <div className="text-xs text-[#b8d1c2]">{data.period.label}公司预算</div>
          <div className="mt-3 font-mono text-3xl font-semibold">{money(data.company.budget)}</div>
          <ProgressBar value={data.company.usagePct} danger={data.company.overBudget} />
          <p className="mt-3 text-xs text-[#c4d8cb]">同期费用 {money(data.company.spent)}{data.company.hasBudget ? ` · 使用 ${data.company.usagePct}%` : ' · 未设置预算额度'}</p>
        </div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-6">
          <div className="text-xs text-muted-foreground">公司预算配置</div>
          <div className="mt-3 grid grid-cols-2 gap-4"><div><div className="text-xs text-muted-foreground">年度预算</div><div className="mt-1 font-mono text-xl font-semibold text-ink">{money(data.company.annualBudget)}</div></div><div><div className="text-xs text-muted-foreground">月度预算</div><div className="mt-1 font-mono text-xl font-semibold text-ink">{money(data.company.monthlyBudget)}</div></div></div>
          <p className="mt-4 text-xs leading-5 text-muted-foreground">公司年度和月度预算仅财务与 BOSS 可见、可修改；部门管理层不会收到公司预算汇总字段。</p>
        </div>
      </section>
    )}

    {data && <section aria-label="部门预算列表">
      <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-lg font-semibold text-ink">{isGlobal ? '各部门预算执行' : '本部门预算执行'}</h2><span className="text-xs text-muted-foreground">{data.period.label}</span></div>
      {data.departments.length === 0 ? <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center text-sm text-muted-foreground">当前没有可查看的部门预算。</div> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.departments.map((row) => <section key={row.departmentId} data-testid={`department-budget-${row.departmentId}`} className="rounded-2xl border border-border bg-[#fcfdfc] p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Building2 className="size-5" /></span><div><h3 className="font-display text-base font-semibold text-ink">{row.departmentName}</h3><p className="mt-0.5 text-xs text-muted-foreground">{data.period.label}</p></div></div>
              {data.canEdit && <Button type="button" variant="outline" size="sm" aria-label={`编辑预算 ${row.departmentName}`} onClick={() => openEdit(row)} className="h-10"><Pencil />编辑预算</Button>}
            </div>
            <div className="mt-5 flex items-end justify-between gap-3"><div><div className="text-xs text-muted-foreground">预算额度</div><div className="mt-1 font-mono text-xl font-semibold text-ink">{row.hasBudget ? money(row.budget) : '未设置'}</div></div><div className="text-right"><div className="text-xs text-muted-foreground">部门费用</div><div className="mt-1 font-mono text-lg font-semibold text-ink">{money(row.spent)}</div></div></div>
            {row.hasBudget && <ProgressBar value={row.usagePct} danger={row.overBudget} warning={row.warning && !row.overBudget} />}
            <div className="mt-3 text-xs">{row.overBudget ? <span className="font-medium text-rose-700">已超出预算 {money(row.spent - row.budget)}</span> : row.hasBudget ? <span className="text-muted-foreground">剩余额度 {money(row.remaining)} · 已用 {row.usagePct}%</span> : <span className="text-muted-foreground">只统计已归属本部门的费用，不参与预算比例判断</span>}</div>
            {row.hasBudget && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-md px-2 py-0.5 ${row.warning ? 'bg-amber-50 text-amber-800' : 'bg-stone-100 text-stone-600'}`}>预警线 {row.warnPct}%</span>
              <span className={`rounded-md px-2 py-0.5 ${row.hardBlock ? 'bg-rose-50 text-rose-700' : 'bg-stone-100 text-stone-600'}`}>{row.hardBlock ? '超预算硬拦截已开启' : '仅预警不拦截'}</span>
            </div>}
          </section>)}
        </div>
      )}
    </section>}

    {trend && trendSeries && <section aria-label="预算执行趋势" data-testid="budget-trend-section" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-ink">预算执行趋势与同比环比</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{trend.scope === 'company' ? '月度口径按自然月汇总；部门费用按发生部门快照归属，未分配部门费用计入公司整体。' : '仅展示本部门预算与支出趋势，不包含公司汇总或其他部门数据。'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isGlobal && <select aria-label="趋势查看范围" value={trendScope === 'company' || trend.departments.some((d) => d.departmentId === trendScope) ? trendScope : 'company'} onChange={(e) => setTrendScope(e.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm">
            <option value="company">公司整体</option>{trend.departments.map((d) => <option key={d.departmentId} value={d.departmentId}>{d.departmentName}</option>)}
          </select>}
          {!isGlobal && <span className="rounded-lg bg-[#e5efe8] px-3 py-2 text-xs font-medium text-primary">{trend.departments[0]?.departmentName}</span>}
          <Button type="button" variant="outline" onClick={() => { void downloadReport() }} disabled={exporting} className="h-11 bg-white"><Download />{exporting ? '导出中…' : '导出预算 Excel'}</Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="trend-summary-cards">
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-4">
          <div className="text-xs text-muted-foreground">{trend.year} 年累计费用</div>
          <div className="mt-2 font-mono text-xl font-semibold text-ink">{money(trendSeries.annual.spent)}</div>
          <div className="mt-1 text-xs text-muted-foreground">年度预算 {trendSeries.annual.budget > 0 ? money(trendSeries.annual.budget) : '未设置'}</div>
        </div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-4">
          <div className="text-xs text-muted-foreground">{trend.focusMonth} 月费用与执行率</div>
          <div className="mt-2 font-mono text-xl font-semibold text-ink">{money(trendSeries.focus.spent)}</div>
          <div className="mt-1 text-xs text-muted-foreground">预算 {trendSeries.focus.hasBudget ? money(trendSeries.focus.budget) : '未设置'} · 使用率 {trendSeries.focus.hasBudget ? `${trendSeries.focus.usagePct}%` : '—'}</div>
        </div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-4" data-testid="trend-mom-card">
          <div className="text-xs text-muted-foreground">{trend.focusMonth} 月环比上月</div>
          <div className="mt-2 font-mono text-xl font-semibold text-ink">{pctText(trendSeries.focus.momPct)}</div>
          <div className="mt-1 text-xs text-muted-foreground">上月费用 {money(trendSeries.focus.prevMonthSpent)}</div>
        </div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-4" data-testid="trend-yoy-card">
          <div className="text-xs text-muted-foreground">{trend.focusMonth} 月同比去年同月</div>
          <div className="mt-2 font-mono text-xl font-semibold text-ink">{pctText(trendSeries.focus.yoyPct)}</div>
          <div className="mt-1 text-xs text-muted-foreground">去年同期 {money(trendSeries.focus.prevYearMonthSpent)}</div>
        </div>
      </div>

      <div className="mt-4 rounded-2xl border border-border bg-[#fcfdfc] p-4" data-testid="budget-trend-chart">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={trendSeries.monthly.map((m) => ({ name: `${m.month}月`, 预算: m.budget, 实际费用: m.spent }))}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" fontSize={12} />
            <YAxis fontSize={12} />
            <Tooltip formatter={(value) => money(Number(value))} />
            <Legend />
            <Bar dataKey="预算" fill="#b7cbbf" radius={[4, 4, 0, 0]} />
            <Bar dataKey="实际费用" fill="#176344" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>}

    {data && <section aria-label="超预算申请列表" data-testid="overrun-section" className="mt-8">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2"><ShieldAlert className="size-5 text-primary" /><h2 className="font-display text-lg font-semibold text-ink">{isGlobal ? '超预算申请与复核' : '本部门超预算申请'}</h2></div>
        <span className="text-xs text-muted-foreground">{Number(year)} 年 · 共 {overruns.length} 条</span>
      </div>
      {overruns.length === 0 ? <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-8 text-center text-sm text-muted-foreground">本年度暂无超预算申请。部门预算不足或超支时，可由部门管理层或财务发起申请。</div> : (
        <div className="space-y-3">
          {overruns.map((row) => (
            <article key={row.id} data-testid={`overrun-card-${row.id}`} className="rounded-2xl border border-border bg-[#fcfdfc] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{row.departmentName}</span>
                    <span className="text-xs text-muted-foreground">{row.periodLabel}</span>
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass[row.status] || ''}`}>{row.statusLabel}</span>
                  </div>
                  <div className="mt-2 font-mono text-sm text-ink">预算调整：{money(row.appliedPreviousBudget ?? row.currentBudget)} → {money(row.appliedBudget ?? row.proposedBudget)}</div>
                  <p className="mt-1.5 text-xs text-muted-foreground">申请人：{row.applicantName} · 原因：{row.reason}</p>
                  {(row.managerReviewNote || row.financeReviewNote) && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {row.managerReviewNote ? `管理层意见：${row.managerReviewNote}` : ''}{row.managerReviewNote && row.financeReviewNote ? '；' : ''}{row.financeReviewNote ? `财务复核意见：${row.financeReviewNote}` : ''}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {row.canManagerReview && <>
                    <Button type="button" size="sm" onClick={() => { setReviewTarget({ row, stage: 'manager', approved: true }); setReviewNote(''); setDialogError('') }}>确认通过</Button>
                    <Button type="button" size="sm" variant="outline" className="text-rose-700" onClick={() => { setReviewTarget({ row, stage: 'manager', approved: false }); setReviewNote(''); setDialogError('') }}>驳回</Button>
                  </>}
                  {row.canFinanceReview && <>
                    <Button type="button" size="sm" onClick={() => { setReviewTarget({ row, stage: 'finance', approved: true }); setReviewNote(''); setDialogError('') }}>复核通过并生效</Button>
                    <Button type="button" size="sm" variant="outline" className="text-rose-700" onClick={() => { setReviewTarget({ row, stage: 'finance', approved: false }); setReviewNote(''); setDialogError('') }}>复核驳回</Button>
                  </>}
                  {row.canCancel && <Button type="button" size="sm" variant="outline" onClick={() => { void cancelOverrun(row) }}>撤回申请</Button>}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>}

    <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{editing?.departmentName}预算设置</DialogTitle><DialogDescription>{data?.period.label}；设置为 0 表示只统计部门费用，不设额度。</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <Field label="部门预算（元）"><Input autoFocus type="number" min="0" step="0.01" required value={budgetInput} onChange={(event) => setBudgetInput(event.target.value)} className="h-11 font-mono" /></Field>
          <Field label="预算预警比例（%）" hint="达到该比例时向财务、BOSS 和本部门管理层推送站内预警通知"><Input type="number" min="10" max="100" step="1" value={warnPctInput} onChange={(event) => setWarnPctInput(event.target.value)} className="h-11 font-mono" /></Field>
          <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={hardBlockInput} onChange={(event) => setHardBlockInput(event.target.checked)} className="size-4 accent-[#176344]" />开启超预算硬拦截（超过部门预算时不允许继续保存该部门费用）</label>
          {dialogError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{dialogError}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setEditing(null)}>取消</Button><Button type="submit" disabled={saving}>{saving ? '保存中…' : '保存预算'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={createOpen} onOpenChange={(open) => !open && setCreateOpen(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>发起超预算申请</DialogTitle><DialogDescription>流程：部门管理层确认 → 财务复核通过后自动调整部门预算。仅本部门管理层、财务与 BOSS 可见。</DialogDescription></DialogHeader>
        <form onSubmit={submitOverrun} className="space-y-4">
          {isGlobal ? (
            <Field label="申请部门">
              <select aria-label="申请部门" required value={createForm.departmentId} onChange={(e) => setCreateForm({ ...createForm, departmentId: e.target.value })} className="h-11 w-full rounded-lg border border-input bg-white px-3 text-sm">
                {(data?.departments || []).map((d) => <option key={d.departmentId} value={d.departmentId}>{d.departmentName}</option>)}
              </select>
            </Field>
          ) : (
            <div className="rounded-lg bg-stone-50 px-3 py-2 text-sm text-muted-foreground">申请部门：<span className="font-medium text-ink">{data?.departments[0]?.departmentName}</span></div>
          )}
          <Field label="申请预算周期">
            <select aria-label="申请预算周期" value={createForm.month} onChange={(e) => setCreateForm({ ...createForm, month: e.target.value })} className="h-11 w-full rounded-lg border border-input bg-white px-3 text-sm">
              <option value="0">{year} 年度预算</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={String(index + 1)}>{year} 年 {index + 1} 月预算</option>)}
            </select>
          </Field>
          <Field label="调整后预算（元）"><Input required type="number" min="0.01" step="0.01" value={createForm.proposedBudget} onChange={(e) => setCreateForm({ ...createForm, proposedBudget: e.target.value })} className="h-11 font-mono" placeholder="需高于当前预算额度" /></Field>
          <Field label="申请原因"><textarea required minLength={2} maxLength={500} rows={3} value={createForm.reason} onChange={(e) => setCreateForm({ ...createForm, reason: e.target.value })} className="w-full rounded-lg border border-input bg-white p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="请说明超预算原因与业务用途" /></Field>
          {dialogError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{dialogError}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>取消</Button><Button type="submit" disabled={saving}>{saving ? '提交中…' : '提交申请'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={Boolean(reviewTarget)} onOpenChange={(open) => !open && setReviewTarget(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{reviewTarget?.approved ? (reviewTarget.stage === 'finance' ? '财务复核通过确认' : '部门管理层确认') : '驳回超预算申请'}</DialogTitle>
          <DialogDescription>{reviewTarget?.row.departmentName} {reviewTarget?.row.periodLabel}，申请预算调整为 {money(reviewTarget?.row.proposedBudget || 0)}。{reviewTarget?.approved && reviewTarget.stage === 'finance' ? '点击确认后将立即把该额度写入部门预算并记录审计日志。' : ''}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submitReview} className="space-y-4">
          <Field label={reviewTarget?.approved ? '审批意见（可选）' : '驳回原因（必填）'}><textarea rows={3} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} className="w-full rounded-lg border border-input bg-white p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" /></Field>
          {dialogError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{dialogError}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setReviewTarget(null)}>取消</Button><Button type="submit" variant={reviewTarget?.approved ? 'default' : 'destructive'} disabled={saving}>{saving ? '处理中…' : '确认提交'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
}
