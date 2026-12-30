import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ArrowRight, CheckCircle2, Download, FileText, Landmark, Plus, ShieldCheck, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, EmptyState, Field, StatusPill } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import ReimbursementDialog from '@/components/ReimbursementDialog'
import ReimbursementBatchBar from '@/components/ReimbursementBatchBar'
import { SearchInput } from '@/components/SearchInput'
import { AttachmentPreviewCard } from '@/components/AttachmentPreviewCard'
import { useFinance } from '@/hooks/useFinanceData'
import { useAuth } from '@/hooks/useAuth'
import { downloadCsv, money, reimbursementAmount, statusAction } from '@/lib/finance'
import type { Reimbursement } from '@/types'

const tabs = ['全部', '待提交', '审批中', '待打款', '已报销', '已驳回'] as const

export default function Reimbursements() {
  const { reimbursements, expenses, invoices, advanceReimbursement, recordPayment, rejectReimbursement, deleteReimbursement } = useFinance()
  const { user, roleLabel } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [searchParams, setSearchParams] = useSearchParams()
  const [tab, setTab] = useState<(typeof tabs)[number]>('全部')
  const [createOpen, setCreateOpen] = useState(false)
  const [selected, setSelected] = useState<Reimbursement | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [rejecting, setRejecting] = useState<Reimbursement | null>(null)
  const [deleting, setDeleting] = useState<Reimbursement | null>(null)
  const [paying, setPaying] = useState<Reimbursement | null>(null)
  const [reason, setReason] = useState('')
  const [paymentForm, setPaymentForm] = useState({ paymentDate: new Date().toISOString().slice(0, 10), paymentMethod: '银行转账', transactionReference: '' })
  const [paymentConfirmed, setPaymentConfirmed] = useState(false)
  const query = searchParams.get('q') || ''
  const setQuery = (value: string) => setSearchParams(value ? { q: value } : {})
  const filtered = useMemo(() => reimbursements.filter((item) => (tab === '全部' || item.status === tab) && `${item.title}${item.claimant}${item.status}${item.invoiceIds.map((id) => invoices.find((inv) => inv.id === id)?.sellerName || '').join('')}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.submitDate.localeCompare(a.submitDate)), [reimbursements, tab, query, invoices])
  const total = filtered.reduce((sum, item) => sum + reimbursementAmount(item, expenses), 0)
  const selectedItems = useMemo(() => reimbursements.filter((item) => selectedIds.includes(item.id)), [reimbursements, selectedIds])
  const toggleSelect = (id: string) => setSelectedIds((cur) => cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id])
  const allFilteredSelected = filtered.length > 0 && filtered.every((item) => selectedIds.includes(item.id))
  const toggleAllFiltered = () => {
    if (allFilteredSelected) setSelectedIds((cur) => cur.filter((id) => !filtered.some((item) => item.id === id)))
    else setSelectedIds((cur) => [...new Set([...cur, ...filtered.map((item) => item.id)])])
  }

  const isApprover = Boolean(user && ['finance', 'boss'].includes(user.role))
  const isMultiLevel = (item: Reimbursement) => item.approvalStepsRequired === 2
  const stageBadge = (item: Reimbursement) => {
    if (item.status !== '审批中' || !isMultiLevel(item)) return null
    return item.approvalLevel === 2
      ? <span className="shrink-0 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700">待 BOSS 终审</span>
      : <span className="shrink-0 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700">财务初审中</span>
  }
  const canHandleCurrentStage = (item: Reimbursement) => {
    if (!user || item.status !== '审批中' || !isApprover) return false
    if (!isMultiLevel(item)) return true
    return item.approvalLevel === 2 ? user.role === 'boss' : user.role === 'finance'
  }
  const canAdvance = (item: Reimbursement) => {
    if (!user) return false
    const isOwner = item.applicantUserId ? item.applicantUserId === user.id : item.claimant === user.name
    if (['待提交', '已驳回'].includes(item.status)) return isApprover || isOwner
    if (item.status === '审批中') return canHandleCurrentStage(item)
    if (item.status === '待打款') return user.role === 'finance'
    return false
  }

  const canReject = (item: Reimbursement) => canHandleCurrentStage(item)
  const canDelete = (item: Reimbursement) => ['待提交', '已驳回'].includes(item.status) && Boolean(user && (isApprover || (item.applicantUserId ? item.applicantUserId === user.id : item.claimant === user.name)))
  const actionFor = (item: Reimbursement) => {
    if (!canAdvance(item)) return undefined
    if (item.status === '审批中' && isMultiLevel(item)) return item.approvalLevel === 2 ? '终审通过' : '初审通过'
    return statusAction(item.status)
  }

  const advance = (item: Reimbursement) => {
    if (!canAdvance(item)) return toast.error('当前身份没有执行此操作的权限')
    if (item.status === '待打款') {
      setPaymentForm({ paymentDate: new Date().toISOString().slice(0, 10), paymentMethod: '银行转账', transactionReference: '' })
      setPaymentConfirmed(false)
      setPaying(item)
      setSelected(null)
      return
    }
    void (async () => {
      try {
        await advanceReimbursement(item.id)
        const next = actionFor(item)
        toast.success(next === '初审通过' ? '财务初审已通过，已转交 BOSS 终审' : next === '终审通过' ? 'BOSS 终审已通过，等待财务线下打款' : next === '通过审批' ? '审批已通过，等待财务线下打款' : item.status === '已驳回' ? '已重新整理为待提交' : '报销单已提交审批')
        setSelected(null)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '操作失败')
      }
    })()
  }

  const confirmPayment = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!paying || !user || user.role !== 'finance') return toast.error('按当前权限规则，只有财务角色可以登记打款')
    if (!paymentForm.paymentDate || !paymentConfirmed) return
    try {
      await recordPayment(paying.id, {
        ...paymentForm,
        transactionReference: paymentForm.transactionReference.trim(),
        confirmedBy: user.name,
        confirmedAt: new Date().toISOString(),
      })
      toast.success('线下打款结果已登记到数据库，报销单已标记为已报销')
      setPaying(null)
      setPaymentConfirmed(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '打款登记失败')
    }
  }

  const exportItems = () => {
    downloadCsv(`报销台账_${new Date().toISOString().slice(0, 10)}.csv`, ['报销单号', '报销单名称', '报销人', '申请日期', '金额', '状态', '费用笔数', '发票张数', '打款日期', '银行流水号'], filtered.map((item) => [item.id, item.title, item.claimant, item.submitDate, reimbursementAmount(item, expenses).toFixed(2), item.status, item.expenseIds.length, item.invoiceIds.length, item.payment?.paymentDate || '', item.payment?.transactionReference || '']))
    toast.success(`已导出 ${filtered.length} 张报销单`)
  }

  return <>
    <PageHeader title="报销管理" description="从费用选择到审批、线下打款登记全程留痕，发票与费用状态随报销进度同步更新。">
      <Button type="button" variant="outline" onClick={exportItems} disabled={!filtered.length} className="h-11 bg-white"><Download />导出台账</Button>
      {!isAdmin && <Button type="button" onClick={() => setCreateOpen(true)} className="h-11"><Plus />新建报销单</Button>}
    </PageHeader>

    <div className="mb-5 flex gap-3 rounded-xl border border-[#dfd7c8] bg-[#faf7f1] px-4 py-3 text-sm leading-6 text-[#665845]"><Landmark className="mt-1 size-4 shrink-0 text-[#9a7546]" /><p><strong className="font-medium text-[#514534]">打款方式为线下登记：</strong>本系统不连接银行 App，也不会自动转账。财务需先在企业网银或银行 App 完成付款，再登记日期和流水号；当前身份为 {roleLabel}。</p></div>

    <section className="mb-5 flex flex-col gap-3 rounded-2xl border border-border bg-[#fcfdfc] p-4 md:flex-row md:items-center">
      <SearchInput ariaLabel="搜索报销单" value={query} onChange={setQuery} placeholder="搜索报销单、报销人、发票销售方或状态" className="flex-1" />
      <div className="shrink-0 text-sm text-muted-foreground">当前合计 <span className="ml-1 font-mono text-base font-semibold text-ink">{money(total)}</span></div>
    </section>
    <div className="mb-5 flex gap-1 overflow-x-auto rounded-xl bg-[#e9eeeb] p-1">{tabs.map((item) => <button type="button" key={item} onClick={() => setTab(item)} className={`min-h-11 flex-1 cursor-pointer whitespace-nowrap rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tab === item ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground hover:text-ink'}`}>{item}<span className="ml-1.5 font-mono text-xs">{item === '全部' ? reimbursements.length : reimbursements.filter((reimbursement) => reimbursement.status === item).length}</span></button>)}</div>

    {reimbursements.length > 0 && (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 hover:bg-white"><input type="checkbox" aria-label="全选当前筛选的报销单" checked={allFilteredSelected} onChange={toggleAllFiltered} className="size-4 accent-[#176344]" />全选当前筛选（{filtered.length} 张）</label>
        <span>勾选多张后可批量打款、导出签字表、打印 PDF 或打包下载发票原件</span>
      </div>
    )}
    <ReimbursementBatchBar selected={selectedItems} onClear={() => setSelectedIds([])} />
    <section className="overflow-hidden rounded-2xl border border-border bg-[#fcfdfc]">
      {filtered.length === 0 ? <EmptyState title="没有匹配的报销单" description="调整状态或搜索条件，或者将未报销费用合并成新报销单。" action={isAdmin ? undefined : '新建报销单'} onAction={() => setCreateOpen(true)} /> : <div className="divide-y divide-border">{filtered.map((item) => <div key={item.id} className="p-4 transition-colors hover:bg-[#f8faf8] md:px-6 md:py-5"><div className="flex flex-col gap-4 md:flex-row md:items-center"><div className="flex min-w-0 flex-1 items-center gap-2"><input type="checkbox" aria-label={`选择报销单 ${item.title}`} checked={selectedIds.includes(item.id)} onChange={() => toggleSelect(item.id)} className="size-4 shrink-0 cursor-pointer accent-[#176344]" /><button type="button" onClick={() => setSelected(item)} className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#edf3ef] text-primary"><FileText className="size-5" /></span><span className="min-w-0"><span className="block truncate text-sm font-semibold text-ink">{item.title}</span><span className="mt-1 block text-xs text-muted-foreground">{item.claimant} · {item.submitDate} · {item.expenseIds.length} 笔费用 / {item.invoiceIds.length} 张发票</span></span></button></div><div className="flex items-center justify-between gap-3 md:justify-end"><div className="flex flex-wrap items-center justify-end gap-1.5"><StatusPill status={item.status} />{stageBadge(item)}</div><span className="min-w-24 text-right font-mono text-base font-semibold text-ink">{money(reimbursementAmount(item, expenses))}</span>{actionFor(item) ? <Button type="button" variant="outline" onClick={() => advance(item)} className="h-11">{actionFor(item)}<ArrowRight /></Button> : <Button type="button" variant="ghost" onClick={() => setSelected(item)} className="h-11">查看详情</Button>}</div></div></div>)}</div>}
    </section>

    <ReimbursementDialog open={createOpen} onOpenChange={setCreateOpen} />

    <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {selected && <><DialogHeader><DialogTitle className="pr-8 font-display text-xl">{selected.title}</DialogTitle><DialogDescription>报销单号 {selected.code || selected.id}</DialogDescription></DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f3f7f4] p-4"><div><div className="text-xs text-muted-foreground">报销金额</div><div className="mt-1 font-mono text-2xl font-semibold text-primary">{money(reimbursementAmount(selected, expenses))}</div></div><div className="flex flex-wrap items-center gap-1.5"><StatusPill status={selected.status} />{stageBadge(selected)}</div></div>
          <div className="grid grid-cols-2 gap-4 text-sm"><div><div className="text-xs text-muted-foreground">报销人</div><div className="mt-1.5 text-ink">{selected.claimant}</div></div><div><div className="text-xs text-muted-foreground">申请日期</div><div className="mt-1.5 text-ink">{selected.submitDate}</div></div></div>
          <div><h3 className="text-sm font-semibold text-ink">费用与发票明细（审批无需切换页面）</h3><div className="mt-2 space-y-3">{selected.expenseIds.map((id) => {
            const expense = expenses.find((item) => item.id === id)
            if (!expense) return null
            const invoice = invoices.find((item) => item.id === expense.invoiceId)
            return <div key={id} className="rounded-xl border border-border p-4">
              <div className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 flex-1 font-medium text-ink">{expense.title}<span className="ml-2 text-xs font-normal text-muted-foreground">{expense.category}{expense.ownerName ? ` · ${expense.ownerName}` : ''}</span></span><span className="shrink-0 font-mono font-semibold text-ink">{money(expense.amount)}</span></div>
              {invoice ? <div className="mt-3 rounded-lg bg-[#f7faf8] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-primary">关联发票：{invoice.sellerName}</span><StatusPill status={invoice.status} /></div>
                <dl className="mt-2 grid gap-x-4 gap-y-2 text-muted-foreground sm:grid-cols-2">
                  {[['发票号码', invoice.number], ['开票日期', invoice.date], ['销售方名称', invoice.sellerName], ['销售方税号', invoice.sellerTaxId || '未填写'], ['购买方名称', invoice.buyerName], ['购买方税号', invoice.buyerTaxId || '未填写'], ['价税合计', money(invoice.amount)], ['税额', money(invoice.taxAmount)]].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-[11px] text-muted-foreground/80">{label}</dt><dd className={`mt-0.5 break-all text-ink ${label.includes('号') ? 'font-mono' : ''}`}>{value}</dd></div>)}
                </dl>
                {invoice.notes && <p className="mt-2 text-xs text-muted-foreground">发票说明：{invoice.notes}</p>}
                <AttachmentPreviewCard attachments={invoice.attachments} bare />
              </div> : <p className="mt-2 text-xs text-muted-foreground">该笔费用未关联发票（无票支出）</p>}
            </div>
          })}{selected.expenseIds.length === 0 && <p className="rounded-lg bg-[#f5f7f6] p-3 text-xs text-muted-foreground">当前报销单下没有关联费用明细。</p>}</div></div>
          {isMultiLevel(selected) && <div className="rounded-xl border border-border bg-white p-4 text-xs leading-6 text-muted-foreground" data-testid="approval-chain-info">
            <div className="text-sm font-semibold text-ink">多级审批链（提交时确定）</div>
            <div className="mt-1">第 1 步 财务初审：{selected.level1ApproverName ? `已由 ${selected.level1ApproverName} 通过` : selected.approvalLevel === 1 && selected.status === '审批中' ? '待财务处理' : '待进行'}</div>
            <div>第 2 步 BOSS 终审：{selected.status === '待打款' || selected.status === '已报销' ? '已通过' : selected.approvalLevel === 2 && selected.status === '审批中' ? '待 BOSS 处理' : '未开始'}</div>
            <div>第 3 步 财务线下打款：{selected.status === '已报销' ? '已登记' : '须由财务角色操作'}</div>
          </div>}
          {selected.status === '审批中' && isMultiLevel(selected) && isApprover && !canHandleCurrentStage(selected) && <p className="rounded-lg bg-[#f5f7f6] px-4 py-3 text-sm text-muted-foreground">当前环节须由{selected.approvalLevel === 2 ? ' BOSS 完成终审' : '财务完成初审'}，请由对应角色账号登录处理。</p>}
          {selected.note && <div className="rounded-lg bg-[#f5f7f6] p-3 text-sm leading-6 text-muted-foreground">{selected.note}</div>}
          {selected.payment && <div className="rounded-xl border border-[#c9dfd0] bg-[#f1f7f3] p-4"><div className="flex items-center gap-2 text-sm font-semibold text-primary"><ShieldCheck className="size-4" />线下打款登记</div><div className="mt-3 grid gap-3 text-sm sm:grid-cols-2"><div><div className="text-xs text-muted-foreground">实际转账日期</div><div className="mt-1 text-ink">{selected.payment.paymentDate}</div></div><div><div className="text-xs text-muted-foreground">付款方式</div><div className="mt-1 text-ink">{selected.payment.paymentMethod}</div></div><div><div className="text-xs text-muted-foreground">银行流水号</div><div className="mt-1 break-all font-mono text-xs text-ink">{selected.payment.transactionReference || '未填写'}</div></div><div><div className="text-xs text-muted-foreground">登记人</div><div className="mt-1 text-ink">{selected.payment.confirmedBy}</div></div></div></div>}
          <div><h3 className="text-sm font-semibold text-ink">处理记录</h3><ol className="mt-3 space-y-0">{selected.history.map((history, index) => <li key={`${history.status}-${index}`} className="relative flex gap-3 pb-5 last:pb-0"><span className={`mt-1 flex size-5 shrink-0 items-center justify-center rounded-full ${history.status === '已驳回' ? 'bg-rose-100 text-rose-700' : 'bg-[#e2efe6] text-primary'}`}>{history.status === '已驳回' ? <XCircle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}</span><div className="min-w-0 flex-1 border-b border-border pb-4 text-sm last:border-0"><div className="flex flex-wrap justify-between gap-2"><span className="font-medium text-ink">{history.note}</span><span className="text-xs text-muted-foreground">{history.date}</span></div><div className="mt-1 text-xs text-muted-foreground">{history.status}</div></div></li>)}</ol></div>
          {selected.status === '待打款' && user?.role !== 'finance' && <p className="rounded-lg bg-[#f5f7f6] px-4 py-3 text-sm text-muted-foreground">审批已完成，需由财务在线下银行付款后登记结果。</p>}
          <DialogFooter className="border-t border-border pt-4 sm:justify-between"><div>{canDelete(selected) && <Button type="button" variant="outline" onClick={() => { setDeleting(selected); setSelected(null) }} className="h-11 border-rose-200 text-rose-700">删除报销单</Button>}</div><div className="flex flex-col-reverse gap-2 sm:flex-row">{canReject(selected) && <Button type="button" variant="outline" onClick={() => { setReason(''); setRejecting(selected); setSelected(null) }} className="h-11 border-rose-200 text-rose-700">驳回补资料</Button>}{actionFor(selected) && <Button type="button" onClick={() => advance(selected)} className="h-11">{actionFor(selected)}</Button>}</div></DialogFooter>
        </>}
      </DialogContent>
    </Dialog>

    <Dialog open={Boolean(paying)} onOpenChange={(open) => { if (!open) setPaying(null); setPaymentConfirmed(false) }}>
      <DialogContent className="sm:max-w-lg">
        {paying && <><DialogHeader><DialogTitle className="font-display text-xl">登记线下打款结果</DialogTitle><DialogDescription>只在实际银行转账完成后登记，本操作不会连接银行或发起资金划转。</DialogDescription></DialogHeader>
          <form onSubmit={confirmPayment} className="space-y-4">
            <div className="rounded-xl bg-[#f3f7f4] p-4"><div className="text-sm font-medium text-ink">{paying.title}</div><div className="mt-1 text-xs text-muted-foreground">收款报销人：{paying.claimant}</div><div className="mt-3 font-mono text-2xl font-semibold text-primary">{money(reimbursementAmount(paying, expenses))}</div></div>
            <div className="grid gap-4 sm:grid-cols-2"><Field label="实际转账日期"><Input required type="date" value={paymentForm.paymentDate} onChange={(event) => setPaymentForm((current) => ({ ...current, paymentDate: event.target.value }))} className="h-11" /></Field><Field label="付款方式"><select value={paymentForm.paymentMethod} onChange={(event) => setPaymentForm((current) => ({ ...current, paymentMethod: event.target.value }))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option>银行转账</option><option>现金</option><option>其他</option></select></Field></div>
            <Field label="银行流水号（选填）" hint="建议填写，便于后续与银行流水核对。"><Input value={paymentForm.transactionReference} onChange={(event) => setPaymentForm((current) => ({ ...current, transactionReference: event.target.value }))} className="h-11 font-mono" placeholder="请输入实际转账流水号" /></Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#dfd7c8] bg-[#faf7f1] p-4 text-sm leading-6 text-[#665845] focus-within:ring-2 focus-within:ring-ring"><input type="checkbox" checked={paymentConfirmed} onChange={(event) => setPaymentConfirmed(event.target.checked)} className="mt-1.5 size-4 shrink-0 accent-[#176344]" /><span>我确认已在企业网银或银行 App 完成这笔付款，并已核对收款人、金额和转账结果。</span></label>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setPaying(null)} className="h-11">取消</Button><Button type="submit" disabled={!paymentConfirmed || !paymentForm.paymentDate} className="h-11"><CheckCircle2 />确认线下已打款</Button></DialogFooter>
          </form>
        </>}
      </DialogContent>
    </Dialog>

    <Dialog open={Boolean(rejecting)} onOpenChange={(open) => !open && setRejecting(null)}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle className="font-display">驳回报销单</DialogTitle><DialogDescription>请说明需要补充或修正的内容，原因会写入处理记录。</DialogDescription></DialogHeader><form onSubmit={(event) => { event.preventDefault(); if (!reason.trim()) return; if (rejecting) { void (async () => { try { await rejectReimbursement(rejecting.id, reason.trim()); setRejecting(null); setSelected(null); toast.success('已驳回，关联费用已释放可重新整理') } catch (err) { toast.error(err instanceof Error ? err.message : '驳回失败') } })() } }}><label className="text-sm font-medium text-ink">驳回原因<textarea autoFocus required value={reason} onChange={(event) => setReason(event.target.value)} rows={4} className="mt-2 w-full rounded-lg border border-input bg-background p-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="例如：缺少住宿发票，请补充后重新提交" /></label><DialogFooter className="mt-4"><Button type="button" variant="outline" onClick={() => setRejecting(null)} className="h-11">取消</Button><Button type="submit" disabled={!reason.trim()} className="h-11 bg-rose-700 hover:bg-rose-800">确认驳回</Button></DialogFooter></form></DialogContent></Dialog>

    <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除这张报销单？</AlertDialogTitle><AlertDialogDescription>关联费用和发票会恢复为未报销状态，可以重新选择并创建报销单。此操作无法撤销。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel className="h-11">取消</AlertDialogCancel><AlertDialogAction onClick={() => { void (async () => { if (!deleting) return; try { await deleteReimbursement(deleting.id); setDeleting(null); setSelected(null); toast.success('报销单已删除，关联费用已恢复未报销') } catch (err) { toast.error(err instanceof Error ? err.message : '删除失败'); setDeleting(null) } })() }} className="h-11 bg-rose-700 hover:bg-rose-800">确认删除</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>
}
