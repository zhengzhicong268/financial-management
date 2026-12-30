import { useCallback, useEffect, useState } from 'react'
import { Ban, CheckCircle2, Pencil, Plus, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { useFinance } from '@/hooks/useFinanceData'
import { apiRequest } from '@/lib/api'
import { money } from '@/lib/finance'
import { cn } from '@/lib/utils'

interface PaymentPlanItem {
  id: string
  code: string
  partnerId: string | null
  partnerName: string
  invoiceId: string | null
  invoiceNumber: string
  title: string
  amount: number
  plannedDate: string
  status: 'PENDING' | 'PAID' | 'CANCELLED'
  overdue: boolean
  paymentMethod: string
  paymentReference: string
  paidByName: string
  cancelReason: string
  notes: string
}

interface PlanListResponse {
  items: PaymentPlanItem[]
  summary: { pendingCount: number; pendingAmount: number; overdueCount: number; overdueAmount: number; paidMonthAmount: number }
}

interface PartnerOption { id: string; name: string; category: string; bankName: string; bankAccount: string }

export default function PaymentPlansPanel() {
  const { user } = useAuth()
  const { invoices, refresh } = useFinance()
  const isFinance = user?.role === 'finance'
  const [status, setStatus] = useState<'ALL' | 'PENDING' | 'OVERDUE' | 'PAID' | 'CANCELLED'>('ALL')
  const [data, setData] = useState<PlanListResponse>({ items: [], summary: { pendingCount: 0, pendingAmount: 0, overdueCount: 0, overdueAmount: 0, paidMonthAmount: 0 } })
  const [partners, setPartners] = useState<PartnerOption[]>([])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<PaymentPlanItem | null>(null)
  const [form, setForm] = useState({ partnerId: '', partnerName: '', invoiceId: '', title: '', amount: '', plannedDate: new Date().toISOString().slice(0, 10), notes: '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [payingPlan, setPayingPlan] = useState<PaymentPlanItem | null>(null)
  const [payForm, setPayForm] = useState({ paymentDate: new Date().toISOString().slice(0, 10), paymentMethod: '银行转账', paymentReference: '' })
  const [paying, setPaying] = useState(false)
  const [cancellingPlan, setCancellingPlan] = useState<PaymentPlanItem | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [undoingPlan, setUndoingPlan] = useState<PaymentPlanItem | null>(null)

  const load = useCallback(async () => {
    setData(await apiRequest<PlanListResponse>(`/payment-plans${status !== 'ALL' ? `?status=${status}` : ''}`))
  }, [status])

  useEffect(() => { const t = window.setTimeout(() => { void load().catch(() => {}) }, 0); return () => window.clearTimeout(t) }, [load])
  useEffect(() => {
    apiRequest<{ items: PartnerOption[] }>('/business-partners?type=SUPPLIER').then((res) => setPartners(res.items)).catch(() => {})
  }, [])

  const openForm = (plan: PaymentPlanItem | null) => {
    setEditing(plan)
    setForm(plan
      ? { partnerId: plan.partnerId || '', partnerName: plan.partnerName, invoiceId: plan.invoiceId || '', title: plan.title, amount: String(plan.amount), plannedDate: plan.plannedDate, notes: plan.notes }
      : { partnerId: '', partnerName: '', invoiceId: '', title: '', amount: '', plannedDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), notes: '' })
    setError('')
    setFormOpen(true)
  }

  const inboundInvoices = invoices.filter((inv) => inv.direction !== 'OUTBOUND').slice(0, 150)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const body = {
      partnerId: form.partnerId || null, partnerName: form.partnerName.trim(), invoiceId: form.invoiceId || null,
      title: form.title.trim(), amount: Number(form.amount), plannedDate: form.plannedDate, notes: form.notes.trim(),
    }
    if (!body.partnerName && !body.partnerId && !body.invoiceId) return setError('请选择往来单位、关联发票或填写收款单位名称')
    if (!body.amount || body.amount <= 0) return setError('请填写正确的付款金额')
    setSaving(true)
    try {
      if (editing) await apiRequest(`/payment-plans/${editing.id}`, { method: 'PATCH', body })
      else await apiRequest('/payment-plans', { method: 'POST', body })
      setFormOpen(false)
      await load()
      toast.success(editing ? '付款计划已更新' : '付款计划已创建')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const openPay = (plan: PaymentPlanItem) => {
    setPayingPlan(plan)
    setPayForm({ paymentDate: new Date().toISOString().slice(0, 10), paymentMethod: '银行转账', paymentReference: '' })
    setError('')
  }

  const submitPay = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!payingPlan) return
    setPaying(true)
    setError('')
    try {
      await apiRequest(`/payment-plans/${payingPlan.id}/confirm-payment`, { method: 'POST', body: payForm })
      setPayingPlan(null)
      await load()
      await refresh()
      toast.success('已登记线下付款，并自动生成对应支出台账流水')
    } catch (err) {
      setError(err instanceof Error ? err.message : '登记付款失败')
    } finally {
      setPaying(false)
    }
  }

  return (
    <div>
      <section className="mb-5 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">待付款合计（{data.summary.pendingCount} 笔）</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(data.summary.pendingAmount)}</div></div>
        <div className={cn('rounded-2xl border p-5', data.summary.overdueCount ? 'border-rose-300 bg-rose-50' : 'border-border bg-[#fcfdfc]')}><div className="text-xs text-rose-700">已逾期未付款（{data.summary.overdueCount} 笔）</div><div className="mt-2 font-mono text-2xl font-semibold text-rose-700">{money(data.summary.overdueAmount)}</div></div>
        <div className="rounded-2xl bg-primary p-5 text-white"><div className="text-xs text-white/80">本月计划已付金额</div><div className="mt-2 font-mono text-2xl font-semibold">{money(data.summary.paidMonthAmount)}</div></div>
      </section>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap rounded-xl bg-[#e9eeeb] p-1">{([['ALL', '全部'], ['PENDING', '待付款'], ['OVERDUE', '已逾期'], ['PAID', '已付款'], ['CANCELLED', '已取消']] as const).map(([key, label]) => <button type="button" key={key} onClick={() => setStatus(key)} className={cn('rounded-lg px-3 py-1.5 text-xs font-medium', status === key ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground')}>{label}</button>)}</div>
        <Button type="button" onClick={() => openForm(null)} className="h-10"><Plus />新建付款计划</Button>
      </div>
      <p className="mb-4 rounded-xl bg-[#f5f7f6] px-4 py-3 text-xs leading-5 text-muted-foreground">付款计划用于安排非员工报销类的对公付款（如供应商月结款、房租、软件年费）。计划本身仍是线下付款后登记：仅财务角色可「确认打款」写入实际支付结果并自动生成锁定防重的现金流；撤销付款会自动移除对应现金流。</p>

      {data.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center"><div className="font-medium text-ink">当前筛选下没有付款计划</div><p className="mt-2 text-xs text-muted-foreground">点击右上角「新建付款计划」，可从已有进项发票直接带出金额与收款方。</p></div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-[#fcfdfc]">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-4 py-3">编号 / 付款事项</th><th className="px-3 py-3">收款单位</th><th className="px-3 py-3 text-right">金额</th><th className="px-3 py-3">计划付款日</th><th className="px-3 py-3">状态 / 支付信息</th><th className="px-4 py-3 text-right">操作</th></tr></thead>
            <tbody className="divide-y divide-border">{data.items.map((plan) => (
              <tr key={plan.id}>
                <td className="px-4 py-3.5"><div className="font-mono text-xs text-muted-foreground">{plan.code}</div><div className="mt-0.5 font-medium text-ink">{plan.title}</div>{plan.invoiceNumber && <div className="mt-0.5 font-mono text-xs text-primary">关联发票：{plan.invoiceNumber}</div>}</td>
                <td className="px-3 py-3.5 text-xs font-medium text-ink">{plan.partnerName}</td>
                <td className="px-3 py-3.5 text-right font-mono font-semibold">{money(plan.amount)}</td>
                <td className="px-3 py-3.5 text-xs"><div className={cn('font-mono', plan.overdue && 'font-semibold text-rose-700')}>{plan.plannedDate}</div>{plan.overdue && <div className="mt-0.5 text-rose-600">已逾期</div>}</td>
                <td className="px-3 py-3.5 text-xs">
                  {plan.status === 'PENDING' ? <span className={cn('rounded px-2 py-0.5 font-medium', plan.overdue ? 'bg-rose-100 text-rose-700' : 'bg-amber-50 text-amber-800')}>{plan.overdue ? '逾期未付' : '待付款'}</span>
                    : plan.status === 'PAID' ? <span className="rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">已付款</span>
                    : <span className="rounded bg-gray-100 px-2 py-0.5 text-gray-600">已取消</span>}
                  {plan.status === 'PAID' && <div className="mt-1 text-muted-foreground">{plan.paymentMethod} · {plan.paidByName}{plan.paymentReference ? ` · 回单 ${plan.paymentReference}` : ''}</div>}
                  {plan.status === 'CANCELLED' && plan.cancelReason && <div className="mt-1 text-muted-foreground">原因：{plan.cancelReason}</div>}
                </td>
                <td className="px-4 py-3.5 text-right"><div className="flex flex-wrap justify-end gap-1.5">
                  {plan.status === 'PENDING' && <>
                    {isFinance && <Button type="button" size="sm" onClick={() => openPay(plan)} className="h-9"><CheckCircle2 />确认打款</Button>}
                    <button type="button" aria-label={`编辑付款计划 ${plan.code}`} onClick={() => openForm(plan)} className="rounded p-2 text-muted-foreground hover:text-primary"><Pencil className="size-4" /></button>
                    <button type="button" onClick={() => { setCancellingPlan(plan); setCancelReason('') }} className="rounded px-2 py-1.5 text-xs text-muted-foreground hover:text-rose-700"><Ban className="mr-1 inline size-3.5" />取消</button>
                  </>}
                  {plan.status === 'PAID' && isFinance && <button type="button" onClick={() => setUndoingPlan(plan)} className="rounded-lg px-2 py-1.5 text-xs text-amber-700 hover:bg-amber-50"><Undo2 className="mr-1 inline size-3.5" />撤销付款</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>{editing ? '编辑付款计划' : '新建对公付款计划'}</DialogTitle><DialogDescription>选择往来单位或关联进项发票可自动带出名称与金额；计划付款日早于今天且仍未付款会自动标为逾期。</DialogDescription></DialogHeader>
          <form onSubmit={save} className="space-y-4">
            <Field label="关联进项发票（可选，选择后自动带出）">
              <select aria-label="关联进项发票" value={form.invoiceId} disabled={Boolean(editing)} onChange={(e) => {
                const inv = inboundInvoices.find((item) => item.id === e.target.value)
                setForm((prev) => ({ ...prev, invoiceId: e.target.value, ...(inv ? { partnerName: inv.sellerName, amount: String(inv.amount), title: prev.title || `${inv.sellerName} 发票付款` } : {}) }))
              }} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">不关联具体发票（纯付款计划）</option>
                {inboundInvoices.map((inv) => <option key={inv.id} value={inv.id}>{inv.number} · {inv.sellerName} · ¥{Number(inv.amount).toFixed(2)}</option>)}
              </select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="选择往来单位档案（可选）">
                <select aria-label="选择往来单位档案" value={form.partnerId} disabled={Boolean(editing)} onChange={(e) => {
                  const p = partners.find((x) => x.id === e.target.value)
                  setForm((prev) => ({ ...prev, partnerId: e.target.value, ...(p ? { partnerName: p.name } : {}) }))
                }} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm">
                  <option value="">手工填写收款单位</option>
                  {partners.filter((p) => p.name).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
              <Field label="收款单位名称"><Input required={!form.partnerId && !form.invoiceId} value={form.partnerName} disabled={Boolean(editing)} onChange={(e) => setForm({ ...form, partnerName: e.target.value })} className="h-11" /></Field>
            </div>
            <Field label="付款事项 / 摘要"><Input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="h-11" placeholder="例如：12月办公场地房租 / 外包开发尾款" /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="付款金额（元）"><Input required type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="h-11 font-mono" /></Field>
              <Field label="计划付款日期"><Input required type="date" value={form.plannedDate} onChange={(e) => setForm({ ...form, plannedDate: e.target.value })} className="h-11" /></Field>
            </div>
            <Field label="备注（选填）"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="h-11" /></Field>
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setFormOpen(false)}>取消</Button><Button type="submit" disabled={saving}>{saving ? '保存中…' : '保存计划'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(payingPlan)} onOpenChange={(openFlag) => { if (!openFlag && !paying) setPayingPlan(null) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>确认线下付款已到账（登记打款）</DialogTitle><DialogDescription>此操作<strong>不会连接银行 App 自动转账</strong>，而是记录你已在线下网银/银行 App 完成的实际付款：保存后计划变为已付款，并自动写入一笔支出流水。</DialogDescription></DialogHeader>
          <div className="rounded-xl bg-[#f5f7f6] p-4 text-sm"><div className="font-medium text-ink">{payingPlan?.partnerName} · {payingPlan?.title}</div><div className="mt-1 font-mono text-lg font-semibold text-primary">{money(payingPlan?.amount || 0)}</div></div>
          <form onSubmit={submitPay} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="实际付款日期"><Input required type="date" value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} className="h-11" /></Field>
              <Field label="付款方式"><select aria-label="付款方式" value={payForm.paymentMethod} onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm"><option>银行转账</option><option>企业网银</option><option>支付宝企业账户</option><option>微信支付</option><option>现金</option></select></Field>
            </div>
            <Field label="银行交易回单号 / 流水号（建议填写便于对账）"><Input value={payForm.paymentReference} onChange={(e) => setPayForm({ ...payForm, paymentReference: e.target.value })} className="h-11 font-mono" placeholder="填入网银付款回单号或交易流水号" /></Field>
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setPayingPlan(null)}>取消</Button><Button type="submit" disabled={paying}>{paying ? '登记中…' : '确认已付款并写入台账'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(cancellingPlan)} onOpenChange={(openFlag) => { if (!openFlag) setCancellingPlan(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>取消这笔付款计划？</DialogTitle><DialogDescription>取消后状态变为已取消，不会生成任何支出台账流水。已付款计划需先撤销付款才能取消。</DialogDescription></DialogHeader>
          <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="取消原因（选填）" className="h-11" />
          <DialogFooter><Button type="button" variant="outline" onClick={() => setCancellingPlan(null)}>返回</Button><Button type="button" className="bg-rose-700" onClick={() => { if (!cancellingPlan) return; void apiRequest(`/payment-plans/${cancellingPlan.id}/cancel`, { method: 'POST', body: { reason: cancelReason } }).then(() => { setCancellingPlan(null); return load() }).then(() => toast.success('付款计划已取消')).catch((e: Error) => toast.error(e.message)) }}>确认取消计划</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(undoingPlan)} onOpenChange={(openFlag) => { if (!openFlag) setUndoingPlan(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>撤销这笔已登记的付款？</DialogTitle><DialogDescription>仅当这笔付款实际未成功/银行退回时使用：撤销后计划回到待付款状态，并自动移除之前生成的支出台账流水（若已据此导入银行对账，请同步核对银行流水关联）。</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setUndoingPlan(null)}>取消</Button><Button type="button" className="bg-amber-600 hover:bg-amber-700" onClick={() => { if (!undoingPlan) return; void apiRequest(`/payment-plans/${undoingPlan.id}/undo-payment`, { method: 'POST' }).then(() => { setUndoingPlan(null); return Promise.all([load(), refresh()]) }).then(() => toast.success('已撤销付款登记并移除自动流水')).catch((e: Error) => toast.error(e.message)) }}>确认撤销付款</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
