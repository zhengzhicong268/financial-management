import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/shared'
import { useFinance } from '@/hooks/useFinanceData'
import { apiRequest } from '@/lib/api'
import { categories, paymentMethods } from '@/lib/finance'
import type { Expense, Invoice } from '@/types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  invoice?: Invoice | null
  expense?: Expense | null
  onSaved?: (expenseId?: string) => void
}

export default function ExpenseDialog(props: Props) {
  return props.open ? <ExpenseDialogContent {...props} /> : null
}

function ExpenseDialogContent({ open, onOpenChange, invoice, expense, onSaved }: Props) {
  const { invoices, addExpense, updateExpense } = useFinance()
  const [form, setForm] = useState(() => expense ? {
    date: expense.date, title: expense.title, amount: String(expense.amount), category: expense.category,
    paymentMethod: expense.paymentMethod, vendor: expense.vendor, invoiceId: expense.invoiceId || '', projectId: expense.projectId || '', notes: expense.notes,
  } : {
    date: invoice?.date || new Date().toISOString().slice(0, 10), title: invoice?.notes || '', amount: invoice ? String(invoice.amount) : '',
    category: invoice?.category || '其他', paymentMethod: '员工垫付', vendor: invoice?.sellerName || '', invoiceId: invoice?.id || '', projectId: '', notes: '',
  })
  const [projects, setProjects] = useState<Array<{ id: string; name: string; spent: number; budget: number; hardBlock: boolean }>>([])
  useEffect(() => { apiRequest<Array<{ id: string; name: string; spent: number; budget: number; hardBlock: boolean }>>('/projects').then(setProjects).catch(() => {}) }, [])
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const set = (field: string, value: string) => setForm((current) => ({ ...current, [field]: value }))
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.title.trim()) return setError('请填写费用用途')
    if (!form.date) return setError('请选择费用日期')
    if (!form.amount || Number(form.amount) <= 0) return setError('费用金额必须大于 0')
    const input = { ...form, title: form.title.trim(), vendor: form.vendor.trim(), amount: Number(form.amount), invoiceId: form.invoiceId || undefined, projectId: form.projectId || undefined }
    setSubmitting(true)
    try {
      if (expense) {
        await updateExpense(expense.id, input)
        toast.success('费用记录已更新')
        onSaved?.(expense.id)
      } else {
        await addExpense(input)
        toast.success('费用已记录到数据库')
        onSaved?.()
      }
      onOpenChange(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存费用失败')
    } finally {
      setSubmitting(false)
    }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle className="font-display text-xl">{expense ? '编辑费用记录' : '记录一笔费用'}</DialogTitle><DialogDescription>费用用于月度支出口径，可关联一张发票，后续再加入报销单。</DialogDescription></DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="费用用途"><Input autoFocus required value={form.title} onChange={(event) => set('title', event.target.value)} className="h-11" placeholder="例如：12月办公室用品补货" /></Field></div>
          <Field label="费用日期"><Input required type="date" value={form.date} onChange={(event) => set('date', event.target.value)} className="h-11" /></Field>
          <Field label="金额（元）"><Input required type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => set('amount', event.target.value)} className="h-11 font-mono" /></Field>
          <Field label="费用类别"><select value={form.category} onChange={(event) => set('category', event.target.value)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">{categories.map((category) => <option key={category}>{category}</option>)}</select></Field>
          <Field label="支付方式"><select value={form.paymentMethod} onChange={(event) => set('paymentMethod', event.target.value)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">{paymentMethods.map((method) => <option key={method}>{method}</option>)}</select></Field>
          <Field label="商家 / 收款方"><Input value={form.vendor} onChange={(event) => set('vendor', event.target.value)} className="h-11" /></Field>
          <Field label="归属项目（选填）"><select aria-label="归属项目" value={form.projectId} onChange={(event) => set('projectId', event.target.value)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="">不归属项目</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}{item.budget > 0 ? '（预算 ¥' + item.budget.toFixed(0) + ' · 已用 ¥' + item.spent.toFixed(0) + '）' : ''}</option>)}</select></Field>
          <Field label="关联发票"><select value={form.invoiceId} onChange={(event) => { const selected = invoices.find((item) => item.id === event.target.value); setForm((current) => ({ ...current, invoiceId: event.target.value, vendor: selected?.sellerName || current.vendor, category: selected?.category || current.category })) }} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="">不关联发票</option>{invoices.map((item) => <option key={item.id} value={item.id}>{item.sellerName} · {item.number.slice(-6)}</option>)}</select></Field>
          <div className="sm:col-span-2"><Field label="备注"><textarea value={form.notes} onChange={(event) => set('notes', event.target.value)} rows={3} className="w-full rounded-md border border-input bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="补充项目、成本中心或其他说明" /></Field></div>
        </div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="h-11">取消</Button><Button type="submit" disabled={submitting} className="h-11">{submitting ? '保存中…' : expense ? '保存修改' : '保存费用'}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
