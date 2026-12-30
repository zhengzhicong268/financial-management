import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { apiRequest } from '@/lib/api'
import { money } from '@/lib/finance'
import BankReconciliationPanel from '@/components/BankReconciliationPanel'
import { cn } from '@/lib/utils'

interface FlowItem {
  id: string; direction: 'INCOME' | 'EXPENSE'; amount: number; entryDate: string; category: string; title: string
  counterparty: string; notes: string; sourceType: string; editable: boolean
}
interface FlowResponse {
  items: FlowItem[]
  summary: { income: number; expense: number; balance: number; autoExpense: number; manualExpense: number }
}

function LedgerPanel() {
  const { user } = useAuth()
  const canWrite = Boolean(user && ['finance', 'boss'].includes(user.role))
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const [data, setData] = useState<FlowResponse>({ items: [], summary: { income: 0, expense: 0, balance: 0, autoExpense: 0, manualExpense: 0 } })
  const [dirFilter, setDirFilter] = useState<'ALL' | 'INCOME' | 'EXPENSE'>('ALL')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<FlowItem | null>(null)
  const [deleting, setDeleting] = useState<FlowItem | null>(null)
  const [form, setForm] = useState({ direction: 'EXPENSE', amount: '', entryDate: new Date().toISOString().slice(0, 10), category: '办公用品', title: '', counterparty: '', notes: '' })

  const load = useCallback(async () => {
    setData(await apiRequest<FlowResponse>(`/cashflow${month ? `?month=${month}` : ''}`))
  }, [month])
  useEffect(() => { const t = window.setTimeout(() => { void load().catch(() => {}) }, 0); return () => window.clearTimeout(t) }, [load])

  const openForm = (item: FlowItem | null) => {
    setEditing(item)
    setForm(item ? { direction: item.direction, amount: String(item.amount), entryDate: item.entryDate, category: item.category, title: item.title, counterparty: item.counterparty, notes: item.notes } : { direction: 'EXPENSE', amount: '', entryDate: new Date().toISOString().slice(0, 10), category: '办公用品', title: '', counterparty: '', notes: '' })
    setOpen(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const body = { direction: form.direction, amount: Number(form.amount), entryDate: form.entryDate, category: form.category.trim(), title: form.title.trim(), counterparty: form.counterparty.trim(), notes: form.notes.trim() }
      if (editing) await apiRequest(`/cashflow/${editing.id}`, { method: 'PATCH', body })
      else await apiRequest('/cashflow', { method: 'POST', body })
      setOpen(false)
      await load()
      toast.success(editing ? '流水已更新' : '流水已入账')
    } catch (err) { toast.error(err instanceof Error ? err.message : '保存失败') }
  }

  const filtered = data.items.filter((i) => dirFilter === 'ALL' || i.direction === dirFilter)

  return (
    <div>
      <PageHeader title="收支台账（现金流）" description="汇总公司实际到账与支付流水：报销打款、已发工资自动计入支出，也可手工登记回款、房租等其他收支。">
        <input aria-label="现金流月份筛选" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm" />
        {canWrite && <Button type="button" onClick={() => openForm(null)} className="h-11"><Plus />手工记一笔</Button>}
      </PageHeader>

      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">本期收入合计</div><div className="mt-2 font-mono text-2xl font-semibold text-emerald-700">{money(data.summary.income)}</div></div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">本期支出合计（自动 {money(data.summary.autoExpense)}）</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(data.summary.expense)}</div></div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">手工录入支出</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(data.summary.manualExpense)}</div></div>
        <div className={`rounded-2xl p-5 ${data.summary.balance >= 0 ? 'bg-primary text-white' : 'bg-rose-600 text-white'}`}><div className="text-xs text-white/80">收入 − 支出 = 本期净结余</div><div className="mt-2 font-mono text-2xl font-semibold">{money(data.summary.balance)}</div></div>
      </section>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl bg-[#e9eeeb] p-1">{([['ALL', '全部收支'], ['INCOME', '仅收入'], ['EXPENSE', '仅支出']] as const).map(([k, label]) => <button type="button" key={k} onClick={() => setDirFilter(k)} className={`rounded-lg px-4 py-2 text-xs font-medium ${dirFilter === k ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>{label}</button>)}</div>
        <span className="text-xs text-muted-foreground">报销打款与工资发放自动写入；撤销打款/撤销发放会自动移除对应流水</span>
      </div>

      {filtered.length === 0 ? <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center"><div className="font-medium text-ink">本期没有匹配的收支流水</div><p className="mt-2 text-xs text-muted-foreground">完成一笔报销打款会自动生成支出流水，或点击右上角手工登记其他收入/支出。</p></div> : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-[#fcfdfc]">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-4 py-3">日期 / 摘要</th><th className="px-3 py-3">类别 / 对方</th><th className="px-3 py-3 text-right">金额</th><th className="px-3 py-3">来源</th>{canWrite && <th className="px-4 py-3 text-right">操作</th>}</tr></thead>
            <tbody className="divide-y divide-border">{filtered.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3.5"><div className="font-medium text-ink">{item.title}</div><div className="mt-0.5 text-xs text-muted-foreground">{item.entryDate}{item.notes ? ` · ${item.notes}` : ''}</div></td>
                <td className="px-3 py-3.5 text-xs text-muted-foreground"><div>{item.category}</div><div>{item.counterparty || '—'}</div></td>
                <td className={`px-3 py-3.5 text-right font-mono font-semibold ${item.direction === 'INCOME' ? 'text-emerald-700' : 'text-ink'}`}>{item.direction === 'INCOME' ? '+' : '− '}{money(item.amount)}</td>
                <td className="px-3 py-3.5 text-xs">{item.sourceType === 'REIMBURSEMENT' ? <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-700">报销自动入账</span> : item.sourceType === 'PAYROLL' ? <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-700">工资自动入账</span> : item.sourceType === 'PAYMENT_PLAN' ? <span className="rounded bg-purple-50 px-2 py-0.5 text-purple-700">付款计划入账</span> : <span className="text-muted-foreground">手工录入</span>}</td>
                {canWrite && <td className="px-4 py-3.5 text-right">{item.editable ? <><button type="button" aria-label={`编辑流水 ${item.title}`} onClick={() => openForm(item)} className="rounded p-2 text-muted-foreground hover:text-primary"><Pencil className="size-4" /></button><button type="button" aria-label={`删除流水 ${item.title}`} onClick={() => setDeleting(item)} className="rounded p-2 text-muted-foreground hover:text-rose-700"><Trash2 className="size-4" /></button></> : <span className="text-xs text-muted-foreground">随业务联动</span>}</td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{editing ? '编辑手工流水' : '手工登记收支流水'}</DialogTitle><DialogDescription>仅手工流水可编辑；报销与工资自动入账请走原业务修改。</DialogDescription></DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="收支方向"><select aria-label="收支方向" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="EXPENSE">支出</option><option value="INCOME">收入</option></select></Field>
              <Field label="金额（元）"><Input required type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="h-11 font-mono" /></Field>
              <Field label="发生日期"><Input required type="date" value={form.entryDate} onChange={(e) => setForm({ ...form, entryDate: e.target.value })} className="h-11" /></Field>
              <Field label="类别"><Input required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="h-11" /></Field>
            </div>
            <Field label="摘要"><Input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="h-11" placeholder="例如：12月房租支出 / 客户回款" /></Field>
            <Field label="对方单位 / 个人（选填）"><Input value={form.counterparty} onChange={(e) => setForm({ ...form, counterparty: e.target.value })} className="h-11" /></Field>
            <Field label="备注（选填）"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="h-11" /></Field>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>取消</Button><Button type="submit">保存入账</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(openFlag) => !openFlag && setDeleting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>删除这笔手工流水？</DialogTitle><DialogDescription>{deleting?.title}（{money(deleting?.amount || 0)}）将从台账中移除（软删除并留审计记录）。</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setDeleting(null)}>取消</Button><Button type="button" className="bg-rose-700" onClick={() => { if (!deleting) return; void apiRequest(`/cashflow/${deleting.id}`, { method: 'DELETE' }).then(async () => { setDeleting(null); await load(); toast.success('流水已删除') }).catch((e) => toast.error(e.message)) }}>确认删除</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default function Cashflow() {
  const [tab, setTab] = useState<'ledger' | 'bank'>('ledger')
  const { user } = useAuth()
  const canWrite = Boolean(user && ['finance', 'boss'].includes(user.role))
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-1 rounded-2xl border border-border bg-white p-1.5" role="tablist" aria-label="收支与银行流水切换">
        {([['ledger', '收支台账明细'], ['bank', '银行流水导入与对账']] as const).map(([key, label]) => (
          <button type="button" role="tab" aria-selected={tab === key} key={key} onClick={() => setTab(key)} className={cn('min-h-11 rounded-xl px-4 text-sm font-medium transition-colors', tab === key ? 'bg-primary text-white shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-ink')}>{label}</button>
        ))}
      </div>
      {tab === 'ledger' ? <LedgerPanel /> : <BankReconciliationPanel canWrite={canWrite} />}
    </div>
  )
}
