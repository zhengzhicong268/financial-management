import { useCallback, useEffect, useState } from 'react'
import { Link2, Plus, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { useFinance } from '@/hooks/useFinanceData'
import { apiRequest } from '@/lib/api'
import { money } from '@/lib/finance'

interface RequestItem {
  id: string; code: string; type: string; typeLabel: string; title: string; reason: string; amount: number
  plannedDate: string; status: string; statusLabel: string; applicantUserId: string; applicantName: string
  reviewNote: string; linkedAmount: number; reimbursedAmount: number; progressPct: number; reimbursedPct: number; expenseIds: string[]
}

export default function Requests() {
  const { user } = useAuth()
  const { expenses } = useFinance()
  const [items, setItems] = useState<RequestItem[]>([])
  const [createOpen, setCreateOpen] = useState(false)
  const [cForm, setCForm] = useState({ type: 'LOAN', title: '', amount: '', reason: '', plannedDate: new Date().toISOString().slice(0, 10) })
  const [reviewing, setReviewing] = useState<{ item: RequestItem; approved: boolean } | null>(null)
  const [note, setNote] = useState('')
  const [linking, setLinking] = useState<RequestItem | null>(null)
  const [linkIds, setLinkIds] = useState<string[]>([])
  const [confirmSimple, setConfirmSimple] = useState<{ item: RequestItem; action: 'settle' | 'cancel' } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => { setItems(await apiRequest<RequestItem[]>('/requests')) }, [])
  useEffect(() => { const t = window.setTimeout(() => { void load().catch(() => {}) }, 0); return () => window.clearTimeout(t) }, [load])

  const isReviewer = Boolean(user && ['finance', 'boss'].includes(user.role))
  const canManage = (item: RequestItem) => Boolean(user && (isReviewer || item.applicantUserId === user.id))

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await apiRequest('/requests', { method: 'POST', body: { type: cForm.type, title: cForm.title.trim(), amount: Number(cForm.amount), reason: cForm.reason.trim(), plannedDate: cForm.plannedDate || undefined } })
      setCreateOpen(false)
      setCForm((c) => ({ ...c, title: '', amount: '', reason: '' }))
      await load()
      toast.success('申请已提交，等待财务或 BOSS 审批')
    } catch (err) { toast.error(err instanceof Error ? err.message : '提交失败') } finally { setBusy(false) }
  }

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reviewing) return
    try {
      await apiRequest(`/requests/${reviewing.item.id}/review`, { method: 'POST', body: { approved: reviewing.approved, note } })
      setReviewing(null); setNote('')
      await load()
      toast.success(reviewing.approved ? '已批准申请' : '已驳回申请，已通知申请人')
    } catch (err) { toast.error(err instanceof Error ? err.message : '审批失败') }
  }

  const submitLink = async () => {
    if (!linking) return
    try {
      await apiRequest(`/requests/${linking.id}/expenses`, { method: 'PATCH', body: { expenseIds: linkIds } })
      setLinking(null)
      await load()
      toast.success('核销关联费用已更新')
    } catch (err) { toast.error(err instanceof Error ? err.message : '关联失败') }
  }

  return (
    <div>
      <PageHeader title="申请与备用金" description="事前申请采购/付款或备用金借款，审批通过后关联费用与发票进行核销，跟踪冲抵进度。">
        {user?.role !== 'admin' && <Button type="button" onClick={() => setCreateOpen(true)} className="h-11"><Plus />发起申请</Button>}
      </PageHeader>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center"><div className="font-medium text-ink">还没有申请单</div><p className="mt-2 text-xs text-muted-foreground">出差借款、采购付款都可以先发起事前申请，费用发生后关联核销。</p></div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const badgeCls = item.status === 'APPROVED' ? 'bg-blue-50 text-blue-800' : item.status === 'SETTLED' ? 'bg-emerald-50 text-emerald-800' : item.status === 'REJECTED' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-800'
            return (
              <article key={item.id} className="rounded-2xl border border-border bg-[#fcfdfc] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Wallet className="size-5" /></span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-medium text-primary">{item.typeLabel}</span><span className="text-xs font-mono text-muted-foreground">{item.code}</span><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badgeCls}`}>{item.statusLabel}</span></div>
                      <h3 className="mt-1 font-semibold text-ink">{item.title}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">申请人：{item.applicantName}{item.plannedDate ? ` · 计划日期：${item.plannedDate}` : ''}{item.reason ? ` · ${item.reason}` : ''}</p>
                    </div>
                  </div>
                  <div className="text-right"><div className="text-xs text-muted-foreground">申请金额</div><div className="font-mono text-xl font-bold text-ink">{money(item.amount)}</div></div>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl bg-[#f6f8f7] p-3 text-xs">
                    <div className="flex justify-between text-muted-foreground"><span>已关联费用金额</span><span className="font-mono text-ink">{money(item.linkedAmount)}（{item.progressPct}%）</span></div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-amber-500" style={{ width: `${item.progressPct}%` }} /></div>
                  </div>
                  <div className="rounded-xl bg-[#f6f8f7] p-3 text-xs">
                    <div className="flex justify-between text-muted-foreground"><span>已完成报销冲抵（已报销部分）</span><span className="font-mono text-primary">{money(item.reimbursedAmount)}（{item.reimbursedPct}%）</span></div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-primary" style={{ width: `${item.reimbursedPct}%` }} /></div>
                  </div>
                </div>
                {item.reviewNote && <p className="mt-2 text-xs text-muted-foreground">审批意见：{item.reviewNote}</p>}

                <div className="mt-4 flex flex-wrap gap-2">
                  {item.status === 'PENDING' && isReviewer && <><Button type="button" size="sm" onClick={() => { setNote(''); setReviewing({ item, approved: true }) }}>通过申请</Button><Button type="button" size="sm" variant="outline" className="text-rose-700" onClick={() => { setNote(''); setReviewing({ item, approved: false }) }}>驳回</Button></>}
                  {item.status === 'APPROVED' && canManage(item) && <>
                    <Button type="button" size="sm" variant="outline" onClick={() => { setLinking(item); setLinkIds(item.expenseIds) }}><Link2 />关联费用核销</Button>
                    <Button type="button" size="sm" onClick={() => setConfirmSimple({ item, action: 'settle' })}>核销结清</Button>
                  </>}
                  {['PENDING', 'APPROVED'].includes(item.status) && canManage(item) && <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmSimple({ item, action: 'cancel' })} className="text-muted-foreground">撤回申请</Button>}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>发起事前申请</DialogTitle><DialogDescription>审批通过后可在「申请与借款」卡片上关联你名下的费用进行冲抵核销。</DialogDescription></DialogHeader>
          <form onSubmit={submitCreate} className="space-y-3">
            <Field label="申请类型"><select aria-label="申请类型" value={cForm.type} onChange={(e) => setCForm({ ...cForm, type: e.target.value })} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="LOAN">备用金借款</option><option value="PURCHASE">采购申请</option><option value="PAYMENT">付款申请</option></select></Field>
            <Field label="申请事项"><Input required value={cForm.title} onChange={(e) => setCForm({ ...cForm, title: e.target.value })} placeholder="例如：上海出差备用金借款" className="h-11" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="申请金额（元）"><Input required type="number" min="0.01" step="0.01" value={cForm.amount} onChange={(e) => setCForm({ ...cForm, amount: e.target.value })} className="h-11 font-mono" /></Field>
              <Field label="计划使用日期"><Input type="date" value={cForm.plannedDate} onChange={(e) => setCForm({ ...cForm, plannedDate: e.target.value })} className="h-11" /></Field>
            </div>
            <Field label="事由说明"><textarea rows={3} value={cForm.reason} onChange={(e) => setCForm({ ...cForm, reason: e.target.value })} className="w-full rounded-md border border-input bg-background p-3 text-sm" placeholder="简要说明用途与预计花销" /></Field>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>取消</Button><Button type="submit" disabled={busy}>{busy ? '提交中…' : '提交审批'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(reviewing)} onOpenChange={(open) => !open && setReviewing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{reviewing?.approved ? '通过申请' : '驳回申请'} · {reviewing?.item.title}</DialogTitle><DialogDescription>审批结果会立即推送站内通知给申请人。</DialogDescription></DialogHeader>
          <form onSubmit={submitReview}>
            <Field label={reviewing?.approved ? '审批意见（选填）' : '驳回原因（必填）'}><textarea required={!reviewing?.approved} rows={3} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-md border border-input bg-background p-3 text-sm" /></Field>
            <DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setReviewing(null)}>取消</Button><Button type="submit" className={reviewing?.approved ? '' : 'bg-rose-700 hover:bg-rose-800'}>确认{reviewing?.approved ? '通过' : '驳回'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(linking)} onOpenChange={(open) => !open && setLinking(null)}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>关联费用进行核销</DialogTitle><DialogDescription>勾选 {linking?.applicantName} 名下的费用（含已报销和未报销），系统实时计算冲抵进度。</DialogDescription></DialogHeader>
          <div className="max-h-72 space-y-2 overflow-y-auto rounded-xl border border-border p-2">
            {expenses.filter((e) => !linking || e.ownerUserId === linking.applicantUserId || e.ownerName === linking.applicantName).map((exp) => (
              <label key={exp.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg p-2.5 hover:bg-accent text-sm">
                <span className="flex items-center gap-2.5"><input type="checkbox" checked={linkIds.includes(exp.id)} onChange={() => setLinkIds((cur) => cur.includes(exp.id) ? cur.filter((x) => x !== exp.id) : [...cur, exp.id])} className="size-4 accent-[#176344]" /><span><span className="block text-ink">{exp.title}</span><span className="text-xs text-muted-foreground">{exp.date} · {exp.category}{exp.reimbursementId ? ' · 已入报销单' : ' · 未报销'}</span></span></span>
                <span className="font-mono font-semibold">{money(exp.amount)}</span>
              </label>
            ))}
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setLinking(null)}>取消</Button><Button type="button" onClick={() => void submitLink()}>保存关联（{linkIds.length} 笔）</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(confirmSimple)} onOpenChange={(open) => !open && setConfirmSimple(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{confirmSimple?.action === 'settle' ? '确认核销结清这张申请单？' : '确认撤回这张申请单？'}</DialogTitle><DialogDescription>{confirmSimple?.action === 'settle' ? `当前已关联费用 ${money(confirmSimple.item.linkedAmount)} / 申请金额 ${money(confirmSimple.item.amount)}。结清后状态变为「已核销结清」。` : '撤回后申请单不再显示，关联费用解除占用。'}</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setConfirmSimple(null)}>取消</Button><Button type="button" onClick={() => { if (!confirmSimple) return; void apiRequest(`/requests/${confirmSimple.item.id}/${confirmSimple.action === 'settle' ? 'settle' : 'cancel'}`, { method: 'POST' }).then(async () => { setConfirmSimple(null); await load(); toast.success(confirmSimple.action === 'settle' ? '已核销结清' : '已撤回申请') }).catch((e) => toast.error(e.message)) }}>确认</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
