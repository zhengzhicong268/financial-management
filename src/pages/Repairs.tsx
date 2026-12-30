import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Eye, FileCheck2, Play, Plus, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field, PageHeader } from '@/components/shared'
import { useAuth } from '@/hooks/useAuth'
import { useFinance } from '@/hooks/useFinanceData'
import { apiRequest } from '@/lib/api'
import { money, reimbursementAmount } from '@/lib/finance'

type RepairTypeKey = 'DUPLICATE_INVOICE' | 'DUPLICATE_EXPENSE' | 'EXPENSE_OWNERSHIP' | 'PAYMENT_REGISTRATION_ERROR' | 'OTHER_LEDGER_ERROR'
type StatusKey = 'PENDING_REVIEW' | 'APPROVED' | 'EXECUTED' | 'REJECTED' | 'CANCELLED'

interface RepairTicket {
  id: string
  type: RepairTypeKey
  status: StatusKey
  targetEntityId: string
  reason: string
  proposedChanges: Record<string, unknown>
  beforeSnapshot?: Record<string, unknown> | null
  afterSnapshot?: Record<string, unknown> | null
  reviewNote?: string | null
  reviewedAt?: string | null
  executedAt?: string | null
  createdAt: string
}

interface RepairPreview {
  id: string
  status: string
  action: string
  summary: string
  executable: boolean
  blockers: string[]
  beforeSnapshot: Record<string, unknown>
  afterPreview: Record<string, unknown>
}

const typeMeta: Record<RepairTypeKey, { label: string; desc: string; targetHint: string }> = {
  DUPLICATE_INVOICE: { label: '重复发票处理', desc: '软删除目标重复发票，默认连同其自动产生的未入有效报销单的关联费用一起软删；已入有效报销单的费用会被拦截。', targetHint: '选择要清除的重复发票' },
  DUPLICATE_EXPENSE: { label: '重复费用清理', desc: '只软删除目标重复费用记录，不动原发票；若费用仍在有效报销单中会被拦截。', targetHint: '选择要清理的重复费用' },
  EXPENSE_OWNERSHIP: { label: '费用归属人修正', desc: '把费用归属人改为本公司另一名启用成员（不能转给 admin）；已入有效报销单的费用会被拦截。', targetHint: '选择归属错误的费用' },
  OTHER_LEDGER_ERROR: { label: '修改费用账务字段', desc: '修正费用的金额、用途、日期、类别、商家、支付方式或备注（与正常编辑规则一致：已入报销单不可改）。', targetHint: '选择要修正字段的费用' },
  PAYMENT_REGISTRATION_ERROR: { label: '撤销错误打款登记', desc: '把已报销（已打款）的报销单作废其有效打款登记并回退为「待打款」，关联发票状态自动回落为「报销中」，便于更正后重新登记。', targetHint: '选择打款登记有误的已报销单' },
}

const statusMeta: Record<StatusKey, { label: string; cls: string }> = {
  PENDING_REVIEW: { label: '待复核', cls: 'bg-amber-100 text-amber-900' },
  APPROVED: { label: '已批准待执行', cls: 'bg-blue-100 text-blue-900' },
  EXECUTED: { label: '已执行', cls: 'bg-[#e2f1e7] text-primary' },
  REJECTED: { label: '复核已驳回', cls: 'bg-rose-100 text-rose-800' },
  CANCELLED: { label: '已取消', cls: 'bg-gray-100 text-gray-600' },
}

function formatDate(value?: string | null) {
  return value ? new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : ''
}

export default function Repairs() {
  const { user, accounts } = useAuth()
  const { invoices, expenses, reimbursements, refresh: refreshFinance } = useFinance()
  const [tickets, setTickets] = useState<RepairTicket[]>([])
  const [filter, setFilter] = useState<'ALL' | StatusKey>('ALL')
  const [createOpen, setCreateOpen] = useState(false)
  const [reviewing, setReviewing] = useState<RepairTicket | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const [previewData, setPreviewData] = useState<RepairPreview | null>(null)
  const [previewTicketTitle, setPreviewTicketTitle] = useState('')
  const [busy, setBusy] = useState(false)

  // 新建工单表单
  const [type, setType] = useState<RepairTypeKey>('DUPLICATE_INVOICE')
  const [targetEntityId, setTargetEntityId] = useState('')
  const [newOwnerUserId, setNewOwnerUserId] = useState('')
  const [softDeleteExpenses, setSoftDeleteExpenses] = useState(true)
  const [reason, setReason] = useState('')
  const [fields, setFields] = useState({ title: '', amount: '', date: '', category: '', vendor: '', paymentMethod: '', notes: '' })
  const [formError, setFormError] = useState('')

  const isReviewer = Boolean(user && ['finance', 'boss'].includes(user.role))

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<RepairTicket[]>('/data-repairs')
      setTickets(data)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '读取工单失败')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const targetOptions = useMemo(() => {
    if (type === 'DUPLICATE_INVOICE') return invoices.map((item) => ({ id: item.id, label: `${item.number} · ${item.sellerName} · ${money(item.amount)}（${item.status}）` }))
    if (type === 'DUPLICATE_EXPENSE' || type === 'EXPENSE_OWNERSHIP' || type === 'OTHER_LEDGER_ERROR') return expenses.map((item) => ({ id: item.id, label: `${item.title} · ${money(item.amount)} · ${item.date} · 归属 ${item.ownerName || '未知'}` }))
    return [...reimbursements].sort((a, b) => (a.status === '已报销' ? -1 : 0) - (b.status === '已报销' ? -1 : 0)).map((item) => ({ id: item.id, label: `${item.code || item.title} · ${item.claimant} · ${money(reimbursementAmount(item, expenses))}（${item.status}）` }))
  }, [type, invoices, expenses, reimbursements])

  const effectiveTargetId = targetOptions.some((option) => option.id === targetEntityId) ? targetEntityId : (targetOptions[0]?.id || '')
  const effectiveOwnerId = accounts.some((a) => a.id === newOwnerUserId && a.active && a.role !== 'admin') ? newOwnerUserId : (accounts.find((a) => a.active && a.role !== 'admin')?.id || '')

  const proposedChanges: Record<string, unknown> = (() => {
    if (type === 'DUPLICATE_INVOICE') return { softDeleteLinkedExpenses: softDeleteExpenses }
    if (type === 'EXPENSE_OWNERSHIP') return { newOwnerUserId: effectiveOwnerId }
    if (type === 'OTHER_LEDGER_ERROR') {
      const payload: Record<string, unknown> = { title: fields.title, category: fields.category, vendor: fields.vendor, paymentMethod: fields.paymentMethod, notes: fields.notes }
      if (fields.amount) payload.amount = Number(fields.amount)
      if (fields.date) payload.date = fields.date
      return { fields: payload }
    }
    if (type === 'PAYMENT_REGISTRATION_ERROR') return reason.trim() ? { reason: reason.trim() } : {}
    return {}
  })()

  const targetLabel = (ticket: RepairTicket) => {
    const inv = invoices.find((i) => i.id === ticket.targetEntityId)
    if (inv) return `发票 ${inv.number}（${inv.sellerName} ${money(inv.amount)}）`
    const exp = expenses.find((e) => e.id === ticket.targetEntityId)
    if (exp) return `费用「${exp.title}」（${money(exp.amount)}）`
    const r = reimbursements.find((item) => item.id === ticket.targetEntityId)
    if (r) return `报销单 ${r.code || ''}（${r.title}）`
    return `目标 ID：${ticket.targetEntityId.slice(0, 8)}…（可能已被软删除或不在当前列表）`
  }

  const pickExpenseFields = (expenseId: string) => {
    setTargetEntityId(expenseId)
    const exp = expenses.find((item) => item.id === expenseId)
    if (exp) setFields({ title: exp.title, amount: String(exp.amount), date: exp.date, category: exp.category, vendor: exp.vendor || '', paymentMethod: exp.paymentMethod, notes: exp.notes || '' })
  }

  const submitCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (reason.trim().length < 8) return setFormError('请填写至少 8 个字的修正原因，便于复核人判断')
    if (!effectiveTargetId) return setFormError('当前没有可选择的目标记录，请先在对应页面录入或检查目标是否已删除')
    if (type === 'EXPENSE_OWNERSHIP' && !effectiveOwnerId) return setFormError('请选择新的归属人')
    setBusy(true)
    try {
      await apiRequest('/data-repairs', { method: 'POST', body: { type, targetEntityId: effectiveTargetId, reason: reason.trim(), proposedChanges } })
      toast.success('修正工单已提交，等待财务或 BOSS 复核')
      setReason('')
      setCreateOpen(false)
      await load()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '提交工单失败')
    } finally {
      setBusy(false)
    }
  }

  const submitReview = async (approved: boolean) => {
    if (!reviewing) return
    if (!approved && !reviewNote.trim()) return toast.error('驳回工单必须填写复核意见')
    setBusy(true)
    try {
      await apiRequest(`/data-repairs/${reviewing.id}/review`, { method: 'POST', body: { approved, note: reviewNote.trim() || undefined } })
      toast.success(approved ? '工单已复核通过（APPROVED），现在可以预览并执行事务改账' : '工单已驳回')
      setReviewing(null)
      setReviewNote('')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '复核操作失败')
    } finally {
      setBusy(false)
    }
  }

  const openPreview = async (ticket: RepairTicket) => {
    setBusy(true)
    try {
      const data = await apiRequest<RepairPreview>(`/data-repairs/${ticket.id}/preview`)
      setPreviewData(data)
      setPreviewTicketTitle(`${typeMeta[ticket.type]?.label || ticket.type} · ${targetLabel(ticket)}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '读取预览失败')
    } finally {
      setBusy(false)
    }
  }

  const executePreview = async () => {
    if (!previewData) return
    setBusy(true)
    try {
      await apiRequest(`/data-repairs/${previewData.id}/execute`, { method: 'POST' })
      toast.success('事务执行器已完成改账并保存前后快照与审计日志')
      setPreviewData(null)
      await Promise.all([load(), refreshFinance()])
    } catch (err) {
      const message = err instanceof Error ? err.message : '事务执行失败已回滚'
      toast.error(message)
      setPreviewData((old) => old ? { ...old, executable: false, blockers: [...old.blockers, message] } : old)
    } finally {
      setBusy(false)
    }
  }

  const cancelTicket = async (ticket: RepairTicket) => {
    setBusy(true)
    try {
      await apiRequest(`/data-repairs/${ticket.id}/cancel`, { method: 'POST', body: { reason: '人工取消工单' } })
      toast.success('工单已取消（未修改任何账务数据）')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '取消失败')
    } finally {
      setBusy(false)
    }
  }

  const filtered = filter === 'ALL' ? tickets : tickets.filter((t) => t.status === filter)
  const ownerOptions = accounts.filter((a) => a.active && a.role !== 'admin')

  return <>
    <PageHeader title="数据修正工单" description="admin 提交修正申请，财务或 BOSS 独立复核后触发专用事务执行器改账；全程留痕并保存前后快照。">
      <Button type="button" variant="outline" onClick={() => void load()} className="h-11 bg-white"><RefreshCw />刷新列表</Button>
      {user?.role === 'admin' && <Button type="button" onClick={() => { setFormError(''); setCreateOpen(true) }} className="h-11"><Plus />新建修正工单</Button>}
    </PageHeader>

    <div className="mb-6 flex gap-3 rounded-xl border border-[#c9dfd0] bg-[#f2f8f4] px-4 py-3 text-sm leading-6 text-[#28523d]">
      <ShieldCheck className="mt-1 size-4 shrink-0 text-primary" />
      <p>安全闭环：<strong>admin 提工单</strong>（不直接改业务台账）→ <strong>财务/BOSS 复核</strong> → <strong>安全预览 → 事务执行</strong>（先锁行校验，失败整体回滚并显示原因）。所有改账动作均带版本号递增、审计日志和工单前后快照，已执行工单受幂等保护不可重复执行。当前你的角色：<strong>{user?.role === 'admin' ? 'admin（可提单与取消，不可复核/执行）' : isReviewer ? '财务/BOSS（可复核与预览执行）' : user?.role}</strong>。</p>
    </div>

    <div className="mb-5 flex gap-1 overflow-x-auto rounded-xl bg-[#e9eeeb] p-1">
      {([['ALL', '全部'], ...Object.entries(statusMeta).map(([k, v]) => [k, v.label])] as Array<[string, string]>).map(([key, label]) => (
        <button type="button" key={key} onClick={() => setFilter(key as 'ALL' | StatusKey)} className={`min-h-11 flex-1 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-medium ${filter === key ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>
          {label} <span className="ml-1 font-mono">{key === 'ALL' ? tickets.length : tickets.filter((t) => t.status === key).length}</span>
        </button>
      ))}
    </div>

    {filtered.length === 0 ? (
      <div className="rounded-2xl border border-border bg-[#fcfdfc] p-10 text-center text-sm text-muted-foreground">当前筛选下没有数据修正工单。</div>
    ) : (
      <div className="space-y-4">
        {filtered.map((ticket) => {
          const meta = statusMeta[ticket.status] || statusMeta.PENDING_REVIEW
          return (
            <article key={ticket.id} className="rounded-2xl border border-border bg-[#fcfdfc] p-5" data-ticket-status={ticket.status}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#edf3ef] px-2.5 py-1 text-xs font-semibold text-primary">{typeMeta[ticket.type]?.label || ticket.type}</span>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${meta.cls}`}>{meta.label}</span>
                    <span className="text-xs text-muted-foreground">提交于 {formatDate(ticket.createdAt)}{ticket.executedAt ? ` · 执行于 ${formatDate(ticket.executedAt)}` : ''}</span>
                  </div>
                  <h2 className="mt-2.5 text-sm font-semibold text-ink">目标：{targetLabel(ticket)}</h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">修正原因：{ticket.reason}</p>
                  {ticket.reviewNote && <p className="mt-1 text-xs text-muted-foreground">复核/处理意见：{ticket.reviewNote}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {isReviewer && ticket.status === 'PENDING_REVIEW' && <Button type="button" size="sm" onClick={() => { setReviewNote(''); setReviewing(ticket) }} className="h-10"><FileCheck2 />复核处理</Button>}
                  {isReviewer && ticket.status === 'APPROVED' && <Button type="button" size="sm" disabled={busy} onClick={() => void openPreview(ticket)} className="h-10"><Eye />安全预览并执行</Button>}
                  {(ticket.status === 'PENDING_REVIEW' || ticket.status === 'APPROVED') && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void cancelTicket(ticket)} className="h-10 text-muted-foreground">取消工单</Button>}
                </div>
              </div>
              <details className="mt-3 rounded-lg border border-border bg-white p-3 text-xs">
                <summary className="cursor-pointer font-medium text-primary">查看参数与审计前后快照</summary>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  <div><div className="mb-1 font-semibold text-muted-foreground">提交参数 proposedChanges</div><pre className="max-h-56 overflow-auto rounded bg-[#f5f7f6] p-3 font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(ticket.proposedChanges, null, 2)}</pre></div>
                  {ticket.beforeSnapshot && <div><div className="mb-1 font-semibold text-primary">执行前快照 beforeSnapshot</div><pre className="max-h-56 overflow-auto rounded bg-[#f5f7f6] p-3 font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(ticket.beforeSnapshot, null, 2)}</pre></div>}
                  {ticket.afterSnapshot && <div className="lg:col-start-2"><div className="mb-1 font-semibold text-primary">执行后快照 afterSnapshot</div><pre className="max-h-56 overflow-auto rounded bg-[#f5f7f6] p-3 font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(ticket.afterSnapshot, null, 2)}</pre></div>}
                </div>
              </details>
            </article>
          )
        })}
      </div>
    )}

    <Dialog open={createOpen} onOpenChange={(nextOpen) => { if (!nextOpen && !busy) setCreateOpen(false) }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle className="font-display text-xl">新建数据修正工单</DialogTitle><DialogDescription>提交后不会立即改账，必须由本公司财务或 BOSS 复核通过后再经事务执行器执行。</DialogDescription></DialogHeader>
        <form onSubmit={submitCreate} className="space-y-4">
          <Field label="修正类型" hint={typeMeta[type].desc}>
            <select aria-label="修正类型" value={type} onChange={(event) => { const next = event.target.value as RepairTypeKey; setType(next); setTargetEntityId(''); if (next === 'OTHER_LEDGER_ERROR') { const first = expenses[0]; if (first) setFields({ title: first.title, amount: String(first.amount), date: first.date, category: first.category, vendor: first.vendor || '', paymentMethod: first.paymentMethod, notes: first.notes || '' }) } }} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {Object.entries(typeMeta).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
            </select>
          </Field>
          <Field label={typeMeta[type].targetHint}>
            <select aria-label="修正目标记录" value={effectiveTargetId} onChange={(event) => type === 'OTHER_LEDGER_ERROR' ? pickExpenseFields(event.target.value) : setTargetEntityId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {!targetOptions.length && <option value="">暂无可选记录</option>}
              {targetOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </Field>
          {type === 'DUPLICATE_INVOICE' && <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-sm text-ink"><input type="checkbox" checked={softDeleteExpenses} onChange={(event) => setSoftDeleteExpenses(event.target.checked)} className="size-4 accent-[#176344]" />连同该发票关联的重复费用一起软删除（已入有效报销单的会自动拦截并提示）</label>}
          {type === 'EXPENSE_OWNERSHIP' && <Field label="新的费用归属人"><select aria-label="新的费用归属人" value={effectiveOwnerId} onChange={(event) => setNewOwnerUserId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm">{ownerOptions.map((account) => <option key={account.id} value={account.id}>{account.name}（@{account.username}）</option>)}</select></Field>}
          {type === 'OTHER_LEDGER_ERROR' && (
            <div className="grid gap-3 rounded-xl border border-border bg-[#f8faf8] p-4 sm:grid-cols-2">
              <Field label="费用用途"><Input value={fields.title} onChange={(e) => setFields((f) => ({ ...f, title: e.target.value }))} className="h-10" /></Field>
              <Field label="金额（元）"><Input type="number" step="0.01" min="0.01" value={fields.amount} onChange={(e) => setFields((f) => ({ ...f, amount: e.target.value }))} className="h-10 font-mono" /></Field>
              <Field label="日期"><Input type="date" value={fields.date} onChange={(e) => setFields((f) => ({ ...f, date: e.target.value }))} className="h-10" /></Field>
              <Field label="类别"><Input value={fields.category} onChange={(e) => setFields((f) => ({ ...f, category: e.target.value }))} className="h-10" /></Field>
              <Field label="商家"><Input value={fields.vendor} onChange={(e) => setFields((f) => ({ ...f, vendor: e.target.value }))} className="h-10" /></Field>
              <Field label="支付方式"><Input value={fields.paymentMethod} onChange={(e) => setFields((f) => ({ ...f, paymentMethod: e.target.value }))} className="h-10" /></Field>
              <div className="sm:col-span-2"><Field label="备注"><Input value={fields.notes} onChange={(e) => setFields((f) => ({ ...f, notes: e.target.value }))} className="h-10" /></Field></div>
            </div>
          )}
          <Field label="修正原因（至少 8 个字）" hint="会展示给复核人并永久写入审计日志。"><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-lg border border-input bg-white p-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="例如：员工误把同一张打车发票重复上传两次，需清理较晚那笔重复记录" /></Field>
          <details className="rounded-lg bg-[#f5f7f6] p-3 text-xs"><summary className="cursor-pointer font-medium text-primary">预览将提交的 proposedChanges 参数</summary><pre className="mt-2 overflow-auto font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(proposedChanges, null, 2)}</pre></details>
          {formError && <div role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{formError}</div>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)} className="h-11">取消</Button><Button type="submit" disabled={busy} className="h-11"><Plus />提交修正工单</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={Boolean(reviewing)} onOpenChange={(open) => { if (!open && !busy) setReviewing(null) }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>复核数据修正工单</DialogTitle><DialogDescription>{reviewing ? `${typeMeta[reviewing.type]?.label}：${reviewing.reason}` : ''}</DialogDescription></DialogHeader>
        <label className="block text-sm font-medium text-ink">复核意见（通过可选填，驳回必填）<textarea autoFocus rows={3} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} className="mt-2 w-full rounded-lg border border-input p-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="例如：已核对原票号码一致，同意清理重复项" /></label>
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setReviewing(null)} className="h-11">取消</Button><Button type="button" variant="outline" disabled={busy} onClick={() => void submitReview(false)} className="h-11 text-rose-700"><XCircle />驳回工单</Button><Button type="button" disabled={busy} onClick={() => void submitReview(true)} className="h-11"><CheckCircle2 />复核通过</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={Boolean(previewData)} onOpenChange={(open) => { if (!open && !busy) setPreviewData(null) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>执行前安全预览（事务尚未改账）</DialogTitle><DialogDescription>{previewTicketTitle}</DialogDescription></DialogHeader>
        {previewData && <>
          <div className={`rounded-xl p-4 text-sm leading-6 ${previewData.executable ? 'border border-[#b8d8c2] bg-[#eff8f2] text-[#1d563d]' : 'border border-amber-300 bg-amber-50 text-amber-950'}`}>
            <p className="font-semibold">执行计划：{previewData.summary}</p>
            <p className="mt-1 text-xs">动作标识：<code className="font-mono">{previewData.action}</code> · {previewData.executable ? '前置条件检查全部通过，可以执行。' : '当前存在阻断条件，不会执行任何写操作。'}</p>
          </div>
          {previewData.blockers.length > 0 && <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900"><p className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" />阻断原因（如强行执行事务会整体回滚）</p><ul className="mt-2 list-inside list-disc space-y-1 text-xs leading-5">{previewData.blockers.map((b, idx) => <li key={idx}>{b}</li>)}</ul></div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div><div className="mb-1 text-xs font-semibold text-muted-foreground">改账前数据</div><pre className="max-h-64 overflow-auto rounded-lg bg-[#f5f7f6] p-3 font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(previewData.beforeSnapshot, null, 2)}</pre></div>
            <div><div className="mb-1 text-xs font-semibold text-primary">预计改账后变化</div><pre className="max-h-64 overflow-auto rounded-lg bg-[#eff8f2] p-3 font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(previewData.afterPreview, null, 2)}</pre></div>
          </div>
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setPreviewData(null)} className="h-11">关闭（不改账）</Button><Button type="button" disabled={!previewData.executable || busy} onClick={() => void executePreview()} className="h-11"><Play />{busy ? '事务执行中…' : '确认在事务中执行改账'}</Button></DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  </>
}
