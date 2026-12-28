import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/shared'
import { useFinance } from '@/hooks/useFinanceData'
import { useAuth } from '@/hooks/useAuth'
import { money } from '@/lib/finance'
import type { Expense } from '@/types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  expense?: Expense | null
}

export default function ReimbursementDialog(props: Props) {
  return props.open ? <ReimbursementDialogContent {...props} /> : null
}

function ReimbursementDialogContent({ open, onOpenChange, expense }: Props) {
  const { expenses, addReimbursement } = useFinance()
  const { user } = useAuth()
  const [selected, setSelected] = useState<string[]>(() => expense && !expense.reimbursementId ? [expense.id] : [])
  const [form, setForm] = useState(() => ({ title: expense ? `${expense.date.slice(5, 7)}月${expense.category}报销` : `${new Date().getMonth() + 1}月费用报销`, claimant: user?.name || '', submitDate: new Date().toISOString().slice(0, 10), note: '' }))
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const eligible = useMemo(() => expenses.filter((item) => !item.reimbursementId && (!item.ownerUserId || item.ownerUserId === user?.id)), [expenses, user?.id])
  const total = eligible.filter((item) => selected.includes(item.id)).reduce((sum, item) => sum + item.amount, 0)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.title.trim()) return setError('请填写报销单名称')
    if (!form.claimant.trim()) return setError('请填写报销人')
    if (!selected.length) return setError('请至少选择一笔未报销费用')
    const invoiceIds = eligible.filter((item) => selected.includes(item.id)).map((item) => item.invoiceId).filter((id): id is string => Boolean(id))
    setSubmitting(true)
    try {
      await addReimbursement({ ...form, title: form.title.trim(), claimant: form.claimant.trim(), expenseIds: selected, invoiceIds })
      toast.success('报销单已创建并保存到数据库，可提交审批')
      onOpenChange(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '创建报销单失败')
    } finally {
      setSubmitting(false)
    }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle className="font-display text-xl">新建报销单</DialogTitle><DialogDescription>合并尚未报销的费用，金额由所选费用自动汇总。</DialogDescription></DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="报销单名称"><Input autoFocus required value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} className="h-11" /></Field></div>
          <Field label="报销人" hint="由当前登录账号自动带入"><Input required readOnly value={form.claimant} className="h-11 bg-[#f5f7f6] text-muted-foreground" /></Field>
          <Field label="申请日期"><Input required type="date" value={form.submitDate} onChange={(event) => setForm((current) => ({ ...current, submitDate: event.target.value }))} className="h-11" /></Field>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><span className="text-sm font-medium text-ink">选择费用</span><span className="font-mono text-sm font-semibold text-primary">合计 {money(total)}</span></div>
          <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border border-border p-2">
            {eligible.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">当前没有可报销的本人费用（或所选费用不在名下），请先添加费用记录。</p>}
            {eligible.map((item) => <label key={item.id} className="flex min-h-16 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-accent focus-within:ring-2 focus-within:ring-ring"><input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} className="size-4 shrink-0 accent-[#176344]" /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{item.title}</span><span className="mt-1 block text-xs text-muted-foreground">{item.date} · {item.category}{item.invoiceId ? ' · 已附发票' : ' · 无关联发票'}</span></span><span className="font-mono text-sm font-medium text-ink">{money(item.amount)}</span></label>)}
          </div>
        </div>
        <Field label="报销说明"><textarea value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} rows={3} className="w-full rounded-md border border-input bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="可填写项目归属或需要财务注意的事项" /></Field>
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="h-11">取消</Button><Button type="submit" disabled={!eligible.length || submitting} className="h-11">{submitting ? '创建中…' : '创建报销单'}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
