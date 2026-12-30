import { useCallback, useEffect, useState } from 'react'
import { FolderKanban, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { apiRequest } from '@/lib/api'
import { money } from '@/lib/finance'

interface ProjectRow {
  id: string; name: string; department: string; budget: number; warnPct: number; hardBlock: boolean
  spent: number; expenseCount: number; usagePct: number; warning: boolean; overBudget: boolean
}

export default function Projects() {
  const { user } = useAuth()
  const canEdit = Boolean(user && ['finance', 'boss', 'admin'].includes(user.role))
  const [items, setItems] = useState<ProjectRow[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ProjectRow | null>(null)
  const [deleting, setDeleting] = useState<ProjectRow | null>(null)
  const [form, setForm] = useState({ name: '', department: '', budget: '0', warnPct: '80', hardBlock: false })
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setItems(await apiRequest<ProjectRow[]>('/projects'))
  }, [])
  useEffect(() => { const t = window.setTimeout(() => { void load().catch(() => {}) }, 0); return () => window.clearTimeout(t) }, [load])

  const openEdit = (p: ProjectRow | null) => {
    setEditing(p)
    setError('')
    setForm(p ? { name: p.name, department: p.department, budget: String(p.budget), warnPct: String(p.warnPct), hardBlock: p.hardBlock } : { name: '', department: '', budget: '0', warnPct: '80', hardBlock: false })
    setDialogOpen(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) return setError('请填写项目名称')
    try {
      const body = { name: form.name.trim(), department: form.department.trim(), budget: Number(form.budget) || 0, warnPct: Number(form.warnPct) || 80, hardBlock: form.hardBlock }
      if (editing) await apiRequest(`/projects/${editing.id}`, { method: 'PATCH', body })
      else await apiRequest('/projects', { method: 'POST', body })
      setDialogOpen(false)
      await load()
      toast.success(editing ? '项目设置已更新' : '项目已创建，可在费用记录中选择归属')
    } catch (err) { setError(err instanceof Error ? err.message : '保存失败') }
  }

  return (
    <div>
      <PageHeader title="项目与预算" description="给费用打上项目标签，按项目归集已花成本；支持到达预警比例提醒或超预算硬拦截。">
        {canEdit && <Button type="button" onClick={() => openEdit(null)} className="h-11"><Plus />新建项目</Button>}
      </PageHeader>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center"><div className="font-medium text-ink">还没有项目档案</div><p className="mt-2 text-xs text-muted-foreground">创建项目后，员工在记录费用时可以勾选归属项目，这里会自动统计成本占用。</p>{canEdit && <Button type="button" onClick={() => openEdit(null)} className="mt-4" variant="outline">新建第一个项目</Button>}</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((p) => {
            const barColor = p.overBudget ? 'bg-rose-500' : p.warning ? 'bg-amber-500' : 'bg-primary'
            return (
              <section key={p.id} className="rounded-2xl border border-border bg-[#fcfdfc] p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5"><span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><FolderKanban className="size-5" /></span><div><h2 className="font-display text-base font-semibold text-ink">{p.name}</h2><p className="text-xs text-muted-foreground">{p.department ? `部门：${p.department}` : '未指定部门'} · {p.expenseCount} 笔费用</p></div></div>
                  {canEdit && <div className="flex"><button type="button" aria-label={`编辑项目 ${p.name}`} onClick={() => openEdit(p)} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-primary"><Pencil className="size-4" /></button><button type="button" aria-label={`删除项目 ${p.name}`} onClick={() => setDeleting(p)} className="rounded-lg p-2 text-muted-foreground hover:bg-rose-50 hover:text-rose-700"><Trash2 className="size-4" /></button></div>}
                </div>
                <div className="mt-5 flex items-end justify-between text-sm"><div><div className="text-xs text-muted-foreground">已归集成本</div><div className="mt-0.5 font-mono text-xl font-semibold text-ink">{money(p.spent)}</div></div><div className="text-right text-xs text-muted-foreground">{p.budget > 0 ? <>预算 {money(p.budget)}<div className="mt-0.5 font-mono font-semibold text-ink">占比 {p.usagePct}%</div></> : '未设预算'}</div></div>
                {p.budget > 0 && <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e7ede9]"><div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(100, p.usagePct)}%` }} /></div>}
                <div className="mt-3 text-xs">
                  {p.overBudget ? <span className="font-medium text-rose-700">已超出预算 {money(p.spent - p.budget)}{p.hardBlock ? '（超支已被硬拦截新增费用）' : ''}</span> : p.warning ? <span className="font-medium text-amber-700">已达到 {p.warnPct}% 预警线，请注意控制支出</span> : <span className="text-muted-foreground">{p.hardBlock ? '已开启超预算硬拦截' : '未开启超预算硬拦截'}</span>}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{editing ? '编辑项目' : '新建项目'}</DialogTitle><DialogDescription>预算填 0 表示只统计成本、不做额度控制。</DialogDescription></DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <Field label="项目名称"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-11" placeholder="例如：苏州展会项目" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="所属部门（选填）"><Input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className="h-10" /></Field>
              <Field label="项目总预算（元）"><Input type="number" min="0" step="100" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} className="h-10 font-mono" /></Field>
              <Field label="预算预警比例（%）"><Input type="number" min="10" max="100" value={form.warnPct} onChange={(e) => setForm({ ...form, warnPct: e.target.value })} className="h-10 font-mono" /></Field>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={form.hardBlock} onChange={(e) => setForm({ ...form, hardBlock: e.target.checked })} className="size-4 accent-[#176344]" />开启超预算硬拦截（超过预算时不允许继续保存该项目的费用）</label>
            {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>取消</Button><Button type="submit">保存</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>删除项目「{deleting?.name}」？</DialogTitle><DialogDescription>项目档案会被删除，已归属该项目的费用记录会保留并解除项目标签。</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setDeleting(null)}>取消</Button><Button type="button" className="bg-rose-700 hover:bg-rose-800" onClick={() => { if (!deleting) return; void apiRequest(`/projects/${deleting.id}`, { method: 'DELETE' }).then(() => { setDeleting(null); toast.success('项目已删除'); return load() }).catch((e) => toast.error(e.message)) }}>确认删除</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
