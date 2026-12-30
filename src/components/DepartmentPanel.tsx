import { useState } from 'react'
import { Building2, Pencil, Plus, RotateCcw, UserCog, UsersRound, XCircle } from 'lucide-react'
import { Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { Department } from '@/types'

interface DepartmentPanelProps {
  departments: Department[]
  canManageStructure: boolean
  onCreate: (name: string) => Promise<void>
  onUpdate: (id: string, input: { name?: string; active?: boolean }) => Promise<void>
  onDeactivate: (id: string) => Promise<void>
}

export default function DepartmentPanel({ departments, canManageStructure, onCreate, onUpdate, onDeactivate }: DepartmentPanelProps) {
  const [editing, setEditing] = useState<Department | null | undefined>(undefined)
  const [name, setName] = useState('')
  const [active, setActive] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const openCreate = () => {
    setEditing(null)
    setName('')
    setActive(true)
    setError('')
  }

  const openEdit = (department: Department) => {
    setEditing(department)
    setName(department.name)
    setActive(department.active)
    setError('')
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setError('请填写部门名称')
    setSaving(true)
    setError('')
    try {
      if (editing) await onUpdate(editing.id, { name: name.trim(), active })
      else await onCreate(name.trim())
      setEditing(undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存部门失败')
    } finally {
      setSaving(false)
    }
  }

  const toggleDepartment = async (department: Department) => {
    setBusyId(department.id)
    try {
      if (department.active) await onDeactivate(department.id)
      else await onUpdate(department.id, { active: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '更新部门状态失败')
    } finally {
      setBusyId(null)
    }
  }

  const activeCount = departments.filter((item) => item.active).length

  return <section className="mb-6 rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6" data-testid="department-panel" aria-label="部门与管理层">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Building2 className="size-5" /></span>
        <div><h2 className="font-display text-lg font-semibold text-ink">部门与管理层</h2><p className="mt-0.5 text-xs text-muted-foreground">基础角色与部门管理授权分离；启用 {activeCount} / {departments.length} 个部门</p></div>
      </div>
      {canManageStructure && <Button type="button" onClick={openCreate} className="h-11"><Plus />新建部门</Button>}
    </div>

    {!canManageStructure && <p className="mt-4 rounded-xl bg-[#f5f7f6] px-4 py-3 text-xs leading-5 text-muted-foreground">人事可在下方员工账号中分配所属部门；部门结构维护和“部门管理层”授权仅 BOSS 或 admin 可操作。</p>}
    {error && editing === undefined && <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}

    {departments.length === 0 ? (
      <div className="mt-5 rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">还没有部门档案，创建部门后即可为成员分配部门。</div>
    ) : (
      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {departments.map((department) => (
          <div key={department.id} data-testid={`department-card-${department.id}`} className={`rounded-xl border p-4 ${department.active ? 'border-border bg-white' : 'border-dashed border-border bg-[#f7f8f7] opacity-80'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><h3 className="break-words font-medium text-ink">{department.name}</h3><div className="mt-1 text-xs text-muted-foreground">{department.active ? '启用中' : '已停用（成员保留原部门归属）'}</div></div>
              {canManageStructure && <div className="flex shrink-0 items-center">
                <button type="button" aria-label={`编辑部门 ${department.name}`} onClick={() => openEdit(department)} className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Pencil className="size-4" /></button>
                <button type="button" disabled={busyId === department.id} aria-label={department.active ? `停用部门 ${department.name}` : `恢复部门 ${department.name}`} onClick={() => void toggleDepartment(department)} className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">{department.active ? <XCircle className="size-4" /> : <RotateCcw className="size-4" />}</button>
              </div>}
            </div>
            <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground"><span className="flex items-center gap-1.5"><UsersRound className="size-3.5" />成员 {department.memberCount}</span><span className="flex items-center gap-1.5"><UserCog className="size-3.5" />部门管理层 {department.managerCount}</span></div>
          </div>
        ))}
      </div>
    )}

    {editing !== undefined && (
      <Dialog open onOpenChange={(open) => !open && setEditing(undefined)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{editing ? '编辑部门' : '新建部门'}</DialogTitle><DialogDescription>部门名称在同一公司内唯一；停用部门不会删除成员归属或历史记录。</DialogDescription></DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <Field label="部门名称"><Input autoFocus required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：研发部、市场部" className="h-11" /></Field>
            {editing && <Field label="部门状态"><select aria-label="部门状态" value={active ? 'active' : 'inactive'} onChange={(event) => setActive(event.target.value === 'active')} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="active">启用</option><option value="inactive">停用</option></select></Field>}
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditing(undefined)}>取消</Button><Button type="submit" disabled={saving}><Plus />{saving ? '保存中…' : '保存部门'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    )}
  </section>
}
