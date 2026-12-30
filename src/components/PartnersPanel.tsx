import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Copy, FileDown, Pencil, Plus, Trash2, Building2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useImeInput } from '@/hooks/useImeInput'
import { apiRequest } from '@/lib/api'
import { categories, money } from '@/lib/finance'
import { checkTaxIdDetailed } from '@/lib/tax-id'
import { cn } from '@/lib/utils'

interface PartnerItem {
  id: string
  type: 'SUPPLIER' | 'CUSTOMER'
  name: string
  taxId: string
  contactName: string
  contactPhone: string
  bankName: string
  bankAccount: string
  category: string
  notes: string
  enabled: boolean
  stats: { invoiceCount: number; invoiceAmount: number; pendingPlanCount: number }
}

interface InvoiceCandidate {
  name: string
  taxId: string
  category: string
  invoiceCount: number
  totalAmount: number
}

interface PartnerForm {
  type: 'SUPPLIER' | 'CUSTOMER'
  name: string
  taxId: string
  contactName: string
  contactPhone: string
  bankName: string
  bankAccount: string
  category: string
  notes: string
  enabled: boolean
}

const emptyForm = (): PartnerForm => ({ type: 'SUPPLIER', name: '', taxId: '', contactName: '', contactPhone: '', bankName: '', bankAccount: '', category: '其他', notes: '', enabled: true })

export default function PartnersPanel() {
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'SUPPLIER' | 'CUSTOMER'>('ALL')
  const [keyword, setKeyword] = useState('')
  const imeSearch = useImeInput(keyword, setKeyword)
  const [items, setItems] = useState<PartnerItem[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<PartnerItem | null>(null)
  const [form, setForm] = useState<PartnerForm>(emptyForm)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [candidates, setCandidates] = useState<InvoiceCandidate[]>([])
  const [checkedNames, setCheckedNames] = useState<string[]>([])
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [deleting, setDeleting] = useState<PartnerItem | null>(null)

  const load = useCallback(async () => {
    const params = new URLSearchParams()
    if (typeFilter !== 'ALL') params.set('type', typeFilter)
    if (keyword.trim()) params.set('keyword', keyword.trim())
    const data = await apiRequest<{ items: PartnerItem[] }>(`/business-partners?${params.toString()}`)
    setItems(data.items)
  }, [typeFilter, keyword])

  useEffect(() => { const t = window.setTimeout(() => { void load().catch(() => {}) }, 0); return () => window.clearTimeout(t) }, [load])

  const openForm = (item: PartnerItem | null) => {
    setEditing(item)
    setForm(item ? { type: item.type, name: item.name, taxId: item.taxId, contactName: item.contactName, contactPhone: item.contactPhone, bankName: item.bankName, bankAccount: item.bankAccount, category: item.category, notes: item.notes, enabled: item.enabled } : emptyForm())
    setError('')
    setDialogOpen(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (form.taxId.trim()) {
      const check = checkTaxIdDetailed(form.taxId)
      if (!check.ok) return setError(check.message)
    }
    setSaving(true)
    try {
      if (editing) await apiRequest(`/business-partners/${editing.id}`, { method: 'PATCH', body: form })
      else await apiRequest('/business-partners', { method: 'POST', body: form })
      setDialogOpen(false)
      await load()
      toast.success(editing ? '往来单位资料已更新' : '往来单位建档成功')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const openInvoiceImport = async () => {
    setImportOpen(true)
    setLoadingCandidates(true)
    try {
      const data = await apiRequest<{ items: InvoiceCandidate[] }>('/business-partners/invoice-candidates')
      setCandidates(data.items)
      setCheckedNames(data.items.map((c) => c.name))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '获取候选供应商失败')
    } finally {
      setLoadingCandidates(false)
    }
  }

  const confirmImport = async () => {
    const selected = candidates.filter((c) => checkedNames.includes(c.name)).map((c) => ({ name: c.name, taxId: c.taxId, category: c.category, type: 'SUPPLIER' as const }))
    if (!selected.length) return toast.warning('请至少勾选一个待导入单位')
    try {
      const res = await apiRequest<{ created: number; skipped: number }>('/business-partners/batch-import', { method: 'POST', body: { items: selected } })
      toast.success(`已从发票批量导入 ${res.created} 个单位${res.skipped ? `，跳过已存在 ${res.skipped} 个` : ''}`)
      setImportOpen(false)
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '批量导入失败')
    }
  }

  const toggleEnabled = async (item: PartnerItem) => {
    try {
      await apiRequest(`/business-partners/${item.id}`, { method: 'PATCH', body: { enabled: !item.enabled } })
      await load()
      toast.success(item.enabled ? '已停用该往来单位' : '已重新启用')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败')
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-[#e9eeeb] p-1">{([['ALL', '全部'], ['SUPPLIER', '供应商'], ['CUSTOMER', '客户']] as const).map(([key, label]) => <button type="button" key={key} onClick={() => setTypeFilter(key)} className={cn('rounded-lg px-3.5 py-1.5 text-xs font-medium', typeFilter === key ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground')}>{label}</button>)}</div>
          <Input {...imeSearch} placeholder="搜索单位名称、税号或联系人" aria-label="搜索往来单位" className="h-10 w-56 bg-white" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void openInvoiceImport()} className="h-10 bg-white"><FileDown />从发票导入供应商</Button>
          <Button type="button" onClick={() => openForm(null)} className="h-10"><Plus />新建往来单位</Button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center"><Building2 className="mx-auto size-8 text-primary/50" /><div className="mt-3 font-medium text-ink">暂无匹配的往来单位档案</div><p className="mt-2 text-xs text-muted-foreground">可手工新建，或点「从发票导入供应商」一键把已录入的进项发票销售方整理成档案。</p></div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-[#fcfdfc]">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-4 py-3">单位名称 / 类型</th><th className="px-3 py-3">税号</th><th className="px-3 py-3">联系人 / 类别</th><th className="px-3 py-3">开票与待付概况</th><th className="px-4 py-3 text-right">操作</th></tr></thead>
            <tbody className="divide-y divide-border">{items.map((item) => (
              <tr key={item.id} className={cn(!item.enabled && 'bg-gray-50 text-muted-foreground')}>
                <td className="px-4 py-3.5">
                  <div className="flex items-center gap-2"><span className="font-medium text-ink">{item.name}</span><span className={cn('rounded px-1.5 py-0.5 text-[11px]', item.type === 'SUPPLIER' ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700')}>{item.type === 'SUPPLIER' ? '供应商' : '客户'}</span>{!item.enabled && <span className="rounded bg-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600">已停用</span>}</div>
                  {item.bankAccount && <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground"><span>{item.bankName ? `${item.bankName} · ` : ''}<span className="font-mono">{item.bankAccount}</span></span><button type="button" aria-label={`复制银行账号 ${item.name}`} onClick={() => { void navigator.clipboard.writeText(item.bankAccount).then(() => toast.success('银行账号已复制')) }} className="rounded p-0.5 text-primary hover:bg-accent"><Copy className="size-3" /></button></div>}
                </td>
                <td className="px-3 py-3.5 font-mono text-xs">{item.taxId || '—'}</td>
                <td className="px-3 py-3.5 text-xs text-muted-foreground"><div>{item.contactName || '—'}{item.contactPhone ? ` · ${item.contactPhone}` : ''}</div><div className="mt-1">默认类别：{item.category}</div></td>
                <td className="px-3 py-3.5 text-xs text-muted-foreground"><div>进项发票 {item.stats.invoiceCount} 张 · {money(item.stats.invoiceAmount)}</div><div className="mt-1">待付付款计划：{item.stats.pendingPlanCount} 笔</div></td>
                <td className="px-4 py-3.5"><div className="flex items-center justify-end gap-1">
                  <button type="button" onClick={() => openForm(item)} aria-label={`编辑往来单位 ${item.name}`} className="rounded p-2 text-muted-foreground hover:text-primary"><Pencil className="size-4" /></button>
                  <button type="button" onClick={() => void toggleEnabled(item)} className="rounded px-2 py-2 text-xs text-muted-foreground hover:text-primary">{item.enabled ? '停用' : '启用'}</button>
                  <button type="button" onClick={() => setDeleting(item)} aria-label={`删除往来单位 ${item.name}`} className="rounded p-2 text-muted-foreground hover:text-rose-700"><Trash2 className="size-4" /></button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{editing ? '编辑往来单位' : '新建往来单位'}</DialogTitle><DialogDescription>维护开票抬头、税号与收款账户，后续新建付款计划或网银转账时可自动带出、一键复制。</DialogDescription></DialogHeader>
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="单位类型"><select aria-label="单位类型" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as 'SUPPLIER' | 'CUSTOMER' })} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="SUPPLIER">供应商（收款方）</option><option value="CUSTOMER">客户（往来方）</option></select></Field>
              <Field label="默认费用类别"><select aria-label="默认费用类别" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm">{categories.map((c) => <option key={c}>{c}</option>)}</select></Field>
            </div>
            <Field label="单位法定名称"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-11" placeholder="与发票销售方/营业执照一致的名称" /></Field>
            <Field label="统一社会信用代码 / 税号" hint="填写后将自动校验国标末位校验码，防止抄错税号。">
              <Input value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value.toUpperCase() })} className="h-11 font-mono" placeholder="选填，支持 15 / 18 / 20 位" />
              {form.taxId.trim() && <span className={cn('mt-1 block text-xs font-normal', checkTaxIdDetailed(form.taxId).ok ? 'text-emerald-700' : 'text-rose-700')}>{checkTaxIdDetailed(form.taxId).message}</span>}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="联系人"><Input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} className="h-11" /></Field>
              <Field label="联系电话"><Input value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} className="h-11" /></Field>
              <Field label="开户银行"><Input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className="h-11" /></Field>
              <Field label="银行账号"><Input value={form.bankAccount} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} className="h-11 font-mono" /></Field>
            </div>
            <Field label="备注"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="h-11" placeholder="例如：月结 30 天、增值税专用发票" /></Field>
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>取消</Button><Button type="submit" disabled={saving}>{saving ? '保存中…' : '保存档案'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>从已有进项发票导入供应商</DialogTitle><DialogDescription>按销售方名称汇总尚未建档的供应商，自动带上常用税号与费用类别，无需手工逐个录入。</DialogDescription></DialogHeader>
          {loadingCandidates ? <p className="py-8 text-center text-sm text-muted-foreground">正在分析进项发票…</p> : candidates.length === 0 ? <div className="rounded-xl bg-[#f5f7f6] p-6 text-center text-sm text-muted-foreground">没有可导入的新供应商（所有发票销售方均已建档，或暂未录入进项发票）。</div> : <>
            <div className="max-h-[50vh] overflow-y-auto rounded-xl border border-border">
              {candidates.map((c) => {
                const checked = checkedNames.includes(c.name)
                return <label key={c.name} className="flex cursor-pointer items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-b-0 hover:bg-accent/50">
                  <span className="flex items-center gap-3"><input type="checkbox" checked={checked} onChange={() => setCheckedNames((prev) => checked ? prev.filter((n) => n !== c.name) : [...prev, c.name])} className="size-4 accent-[#176344]" /><span><span className="block text-sm font-medium text-ink">{c.name}</span><span className="block font-mono text-xs text-muted-foreground">{c.taxId || '票面未识别到税号'}</span></span></span>
                  <span className="text-right text-xs text-muted-foreground"><span className="block text-ink">{money(c.totalAmount)}</span><span className="mt-0.5 block">{c.category} · {c.invoiceCount} 张票</span></span>
                </label>
              })}
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setImportOpen(false)}>取消</Button><Button type="button" onClick={() => void confirmImport()}><CheckCircle2 />导入勾选的 {checkedNames.length} 个单位</Button></DialogFooter>
          </>}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(openFlag) => { if (!openFlag) setDeleting(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>删除往来单位「{deleting?.name}」？</DialogTitle><DialogDescription>档案将做软删除处理；已存在的发票、费用和付款计划不会删除，历史记录仍保留对方单位名称。</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setDeleting(null)}>取消</Button><Button type="button" className="bg-rose-700" onClick={() => { if (!deleting) return; void apiRequest(`/business-partners/${deleting.id}`, { method: 'DELETE' }).then(() => { setDeleting(null); return load() }).then(() => toast.success('往来单位已删除')).catch((e: Error) => toast.error(e.message)) }}>确认删除</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
