import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { Building2, Pencil, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field, PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { apiRequest } from '@/lib/api'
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
}

interface BudgetOverview {
  scope: 'company' | 'department'
  canEdit: boolean
  period: { year: number; month: number; label: string }
  company?: BudgetUsage & { monthlyBudget: number; annualBudget: number }
  departments: DepartmentBudgetRow[]
}

const defaultYear = new Date().getFullYear()

function ProgressBar({ value, danger }: { value: number; danger: boolean }) {
  return <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e7ede9]"><div className={`h-full rounded-full ${danger ? 'bg-rose-500' : 'bg-primary'}`} style={{ width: `${Math.min(100, value)}%` }} /></div>
}

export default function Budgets() {
  const [year, setYear] = useState(String(defaultYear))
  const [month, setMonth] = useState(String(new Date().getMonth() + 1))
  const [data, setData] = useState<BudgetOverview | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<DepartmentBudgetRow | null>(null)
  const [budgetInput, setBudgetInput] = useState('0')
  const [saving, setSaving] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const navigate = useNavigate()

  const load = useCallback(async () => {
    const selectedYear = Number(year) || defaultYear
    const selectedMonth = Number(month)
    setData(await apiRequest<BudgetOverview>(`/budgets?year=${selectedYear}&month=${selectedMonth}`))
    setError('')
  }, [year, month])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch((reason) => setError(reason instanceof Error ? reason.message : '预算加载失败')) }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const openEdit = (row: DepartmentBudgetRow) => {
    setEditing(row)
    setBudgetInput(String(row.budget || 0))
    setDialogError('')
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!editing) return
    const value = Number(budgetInput)
    if (!Number.isFinite(value) || value < 0) return setDialogError('预算金额不能小于 0')
    setSaving(true)
    setDialogError('')
    try {
      await apiRequest(`/budgets/departments/${editing.departmentId}`, { method: 'PUT', body: { year: Number(year), month: Number(month), budget: value } })
      setEditing(null)
      await load()
      toast.success(`部门预算已保存，${data?.period.label || '当前周期'}立即生效`)
    } catch (reason) {
      setDialogError(reason instanceof Error ? reason.message : '保存部门预算失败')
    } finally {
      setSaving(false)
    }
  }

  const isGlobal = data?.scope === 'company'

  return <div>
    <PageHeader title={isGlobal ? '预算管理' : `${data?.departments[0]?.departmentName || ''}预算`} description={isGlobal ? '查看公司年度与月度预算，并按部门配置预算和查看执行进度。' : '仅显示你作为部门管理层被授权查看的本部门预算，不包含公司总额或其他部门。'}>
      <Input aria-label="预算年份" type="number" min="2000" max="2100" value={year} onChange={(event) => setYear(event.target.value)} className="h-11 w-28 bg-white font-mono" />
      <select aria-label="预算周期" value={month} onChange={(event) => setMonth(event.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <option value="0">年度预算</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={String(index + 1)}>{index + 1} 月预算</option>)}
      </select>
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
            {row.hasBudget && <ProgressBar value={row.usagePct} danger={row.overBudget} />}
            <div className="mt-3 text-xs">{row.overBudget ? <span className="font-medium text-rose-700">已超出预算 {money(row.spent - row.budget)}</span> : row.hasBudget ? <span className="text-muted-foreground">剩余额度 {money(row.remaining)} · 已用 {row.usagePct}%</span> : <span className="text-muted-foreground">只统计已归属本部门的费用，不参与预算比例判断</span>}</div>
          </section>)}
        </div>
      )}
    </section>}

    <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{editing?.departmentName}预算设置</DialogTitle><DialogDescription>{data?.period.label}；设置为 0 表示只统计部门费用，不设额度。</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <Field label="部门预算（元）"><Input autoFocus type="number" min="0" step="100" required value={budgetInput} onChange={(event) => setBudgetInput(event.target.value)} className="h-11 font-mono" /></Field>
          {dialogError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{dialogError}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setEditing(null)}>取消</Button><Button type="submit" disabled={saving}>{saving ? '保存中…' : '保存预算'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
}
