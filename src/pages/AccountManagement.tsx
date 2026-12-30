import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, ShieldCheck, UserCheck, UserCog, UsersRound } from 'lucide-react'
import { PasswordInput } from '@/components/PasswordInput'
import AccountRequestsPanel from '@/components/AccountRequestsPanel'
import DepartmentPanel from '@/components/DepartmentPanel'
import CompanyInviteCard from '@/components/CompanyInviteCard'
import { toast } from 'sonner'
import { Field, PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { canManageAccountTarget, canViewAccountInManagement, roleLabels, useAuth, type AccountInput, type AccountUpdates } from '@/hooks/useAuth'
import { apiRequest } from '@/lib/api'
import type { Department, PublicAccount, UserRole } from '@/types'

type Result = { success: boolean; message?: string }

function formatAccountDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value))
}

function CreateAccountDialog({ roles, departments, canAssignManager, onClose, onCreate }: { roles: UserRole[]; departments: Department[]; canAssignManager: boolean; onClose: () => void; onCreate: (input: AccountInput) => Promise<Result> }) {
  const [form, setForm] = useState({ username: '', name: '', password: 'Mingxi123456', role: roles[0] || 'employee', departmentId: '', isDepartmentManager: false })
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setSubmitting(true)
    const result = await onCreate({ ...form, username: form.username.trim(), name: form.name.trim(), departmentId: form.departmentId || null, isDepartmentManager: canAssignManager ? form.isDepartmentManager : undefined })
    setSubmitting(false)
    if (!result.success) return setError(result.message || '创建失败')
    toast.success(`账号 ${form.name.trim()} 已创建`)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle className="font-display text-xl">新增账号</DialogTitle><DialogDescription>账号创建后即可用姓名和登录身份进入对应工作空间。</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="真实姓名"><Input autoFocus required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="例如：王小明" className="h-11" /></Field>
            <Field label="登录账号"><Input required value={form.username} onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))} placeholder="例如：wangxiaoming" className="h-11 font-mono" /></Field>
          </div>
          <Field label="账号角色" hint={roles.length === 1 ? '当前身份只能创建员工账号。' : '可选择的角色由你的当前管理权限决定。'}>
            <select aria-label="账号角色" value={form.role} onChange={(event) => setForm((current) => ({ ...current, role: event.target.value as UserRole, isDepartmentManager: event.target.value === 'admin' ? false : current.isDepartmentManager }))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {roles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="所属部门"><select aria-label="所属部门" value={form.departmentId} onChange={(event) => setForm((current) => ({ ...current, departmentId: event.target.value, isDepartmentManager: event.target.value ? current.isDepartmentManager : false }))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">暂不分配部门</option>{departments.filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
            {canAssignManager && <Field label="部门管理层授权" hint="标记用于后续本部门预算与审批授权，当前不改变基础角色。"><label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 text-sm"><input aria-label="部门管理层" type="checkbox" disabled={!form.departmentId || form.role === 'admin'} checked={form.isDepartmentManager} onChange={(event) => setForm((current) => ({ ...current, isDepartmentManager: event.target.checked }))} className="size-4 accent-[#176344]" />设为部门管理层</label></Field>}
          </div>
          <Field label="初始密码" hint="最少 6 位，需同时包含大写和小写字母。成员后续可在右上角菜单自行改密，也可由有权限的管理者重置。"><PasswordInput required minLength={6} maxLength={128} autoComplete="new-password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} placeholder="至少 6 位，含大小写字母" className="font-mono" /></Field>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose} className="h-11">取消</Button><Button type="submit" disabled={submitting} className="h-11"><Plus />{submitting ? '创建中…' : '创建账号'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditAccountDialog({ account, roles, departments, canAssignManager, onClose, onUpdate }: { account: PublicAccount; roles: UserRole[]; departments: Department[]; canAssignManager: boolean; onClose: () => void; onUpdate: (id: string, updates: AccountUpdates) => Promise<Result> }) {
  const availableRoles = roles.includes(account.role) ? roles : [account.role, ...roles]
  const [form, setForm] = useState({ name: account.name, role: account.role, active: account.active, password: '', departmentId: account.departmentId || '', isDepartmentManager: Boolean(account.isDepartmentManager) })
  const departmentLocked = !canAssignManager && Boolean(account.isDepartmentManager)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setSubmitting(true)
    const result = await onUpdate(account.id, { name: form.name, role: form.role, active: form.active, ...(departmentLocked ? {} : { departmentId: form.departmentId || null }), isDepartmentManager: canAssignManager ? form.isDepartmentManager : undefined, ...(form.password ? { password: form.password } : {}) })
    setSubmitting(false)
    if (!result.success) return setError(result.message || '保存失败')
    toast.success('账号资料已更新')
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle className="font-display text-xl">编辑账号</DialogTitle><DialogDescription>登录账号 @{account.username} · 停用后不能继续登录，历史报销记录不受影响。</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="真实姓名"><Input autoFocus required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className="h-11" /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="账号角色"><select aria-label="编辑账号角色" value={form.role} onChange={(event) => setForm((current) => ({ ...current, role: event.target.value as UserRole, isDepartmentManager: event.target.value === 'admin' ? false : current.isDepartmentManager }))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">{availableRoles.map((role) => <option key={role} value={role} disabled={!roles.includes(role) && role !== account.role}>{roleLabels[role]}</option>)}</select></Field>
            <Field label="账号状态"><select aria-label="账号状态" value={form.active ? 'active' : 'inactive'} onChange={(event) => setForm((current) => ({ ...current, active: event.target.value === 'active' }))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="active">启用</option><option value="inactive">停用</option></select></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="所属部门" hint={departmentLocked ? '部门管理层调部门需由 BOSS 或 admin 操作' : undefined}><select aria-label="所属部门" disabled={departmentLocked} value={form.departmentId} onChange={(event) => setForm((current) => ({ ...current, departmentId: event.target.value, isDepartmentManager: event.target.value ? current.isDepartmentManager : false }))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">未分配部门</option>{departments.map((item) => <option key={item.id} value={item.id} disabled={!item.active && item.id !== form.departmentId}>{item.name}{item.active ? '' : '（已停用）'}</option>)}</select></Field>
            {canAssignManager && <Field label="部门管理层授权" hint="仅用于后续本部门授权；admin 不使用该标记。"><label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 text-sm"><input aria-label="部门管理层" type="checkbox" disabled={!form.departmentId || form.role === 'admin'} checked={form.isDepartmentManager} onChange={(event) => setForm((current) => ({ ...current, isDepartmentManager: event.target.checked }))} className="size-4 accent-[#176344]" />设为部门管理层</label></Field>}
          </div>
          <Field label="重置密码（选填）" hint="留空表示保留原密码；修改后立即生效。新密码最少 6 位且含大小写字母。"><PasswordInput minLength={form.password ? 6 : undefined} maxLength={128} autoComplete="new-password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} placeholder="输入新密码（至少 6 位，含大小写）" className="font-mono" /></Field>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose} className="h-11">取消</Button><Button type="submit" disabled={submitting} className="h-11">{submitting ? '保存中…' : '保存修改'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function AccountManagement() {
  const { user, accounts, createAccount, updateAccount, manageableRoles, roleLabel, refreshAccounts } = useAuth()
  const [createOpen, setCreateOpen] = useState(false)
  const [editing, setEditing] = useState<PublicAccount | null>(null)
  const [departments, setDepartments] = useState<Department[]>([])
  const loadDepartments = useCallback(async () => {
    try { setDepartments(await apiRequest<Department[]>('/departments')) } catch { setDepartments([]) }
  }, [])
  const refreshOrganization = useCallback(async () => {
    await Promise.all([loadDepartments(), refreshAccounts()])
  }, [loadDepartments, refreshAccounts])
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadDepartments() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadDepartments])

  const createDepartment = async (name: string) => {
    await apiRequest('/departments', { method: 'POST', body: { name } })
    await refreshOrganization()
    toast.success(`部门「${name}」已创建`)
  }
  const updateDepartment = async (id: string, input: { name?: string; active?: boolean }) => {
    await apiRequest(`/departments/${id}`, { method: 'PATCH', body: input })
    await refreshOrganization()
    toast.success('部门设置已更新')
  }
  const deactivateDepartment = async (id: string) => {
    await apiRequest(`/departments/${id}`, { method: 'DELETE' })
    await refreshOrganization()
    toast.success('部门已停用，成员仍保留原部门归属')
  }
  const handleCreateAccount = async (input: AccountInput): Promise<Result> => {
    const result = await createAccount(input)
    if (result.success) await loadDepartments()
    return result
  }
  const handleUpdateAccount = async (id: string, updates: AccountUpdates): Promise<Result> => {
    const result = await updateAccount(id, updates)
    if (result.success) await loadDepartments()
    return result
  }
  const visibleAccounts = useMemo(() => accounts.filter((account) => user ? canViewAccountInManagement(user, account) : false).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [accounts, user])

  if (!user) return null
  const manageableCount = visibleAccounts.filter((account) => canManageAccountTarget(user, account)).length

  return <>
    <PageHeader title="账号管理" description={`当前由 ${user.name}（${roleLabel}）管理。账号范围与可授予角色均按当前身份限制。`}>
      <Button type="button" onClick={() => setCreateOpen(true)} className="h-11" disabled={!manageableRoles.length}><Plus />新增账号</Button>
    </PageHeader>

    <div className="mb-6 flex gap-3 rounded-xl border border-[#dfd7c8] bg-[#faf7f1] px-4 py-3 text-sm leading-6 text-[#665845]"><ShieldCheck className="mt-1 size-4 shrink-0 text-[#9a7546]" /><p><strong className="font-medium text-[#514534]">数据库账号体系：</strong>账号保存在 PostgreSQL 中，密码以 Argon2id 哈希存储（最少 6 位且含大小写字母），创建、改角色、停用和重置密码均由后端校验权限并写入审计日志；修改角色或停用会立即注销对方已登录会话。</p></div>

    <section className="mb-6 grid overflow-hidden rounded-2xl border border-border bg-[#fcfdfc] sm:grid-cols-3">
      <div className="border-b border-border p-5 sm:border-b-0 sm:border-r"><div className="flex items-center gap-2 text-xs text-muted-foreground"><UsersRound className="size-4 text-primary" />我可见的账号</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{visibleAccounts.length}</div></div>
      <div className="border-b border-border p-5 sm:border-b-0 sm:border-r"><div className="flex items-center gap-2 text-xs text-muted-foreground"><UserCog className="size-4 text-primary" />我可直接管理的账号</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{manageableCount}</div></div>
      <div className="p-5"><div className="flex items-center gap-2 text-xs text-muted-foreground"><UserCheck className="size-4 text-primary" />可创建的角色</div><div className="mt-2 text-base font-semibold text-ink">{manageableRoles.map((role) => roleLabels[role]).join('、')}</div></div>
    </section>

    <DepartmentPanel departments={departments} canManageStructure={user.role === 'boss' || user.role === 'admin'} onCreate={createDepartment} onUpdate={updateDepartment} onDeactivate={deactivateDepartment} />
    <CompanyInviteCard />
    {(user.role === 'hr' || user.role === 'admin') && <AccountRequestsPanel manageableRoles={manageableRoles} onAccountsChanged={refreshAccounts} />}

    <section className="hidden overflow-hidden rounded-2xl border border-border bg-[#fcfdfc] md:block">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] text-left text-sm">
          <thead className="bg-[#f5f7f6] text-xs text-muted-foreground"><tr><th className="px-6 py-3 font-medium">姓名</th><th className="px-6 py-3 font-medium">登录账号</th><th className="px-6 py-3 font-medium">身份角色</th><th className="px-6 py-3 font-medium">部门 / 管理授权</th><th className="px-6 py-3 font-medium">状态</th><th className="px-6 py-3 font-medium">创建日期</th><th className="px-6 py-3 text-right font-medium">操作</th></tr></thead>
          <tbody className="divide-y divide-border">
            {visibleAccounts.map((account) => {
              const canEdit = canManageAccountTarget(user, account)
              return (
                <tr key={account.id} className="hover:bg-[#f8faf8]">
                  <td className="px-6 py-4"><div className="flex items-center gap-3"><span className="flex size-9 items-center justify-center rounded-full bg-[#e7f0ea] font-medium text-primary">{account.name.slice(0, 1)}</span><span className="font-medium text-ink">{account.name}{account.id === user.id && <span className="ml-2 text-xs font-normal text-muted-foreground">（我）</span>}</span></div></td>
                  <td className="px-6 py-4 font-mono text-muted-foreground">{account.username}</td>
                  <td className="px-6 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${account.role === 'admin' ? 'bg-[#153c2e] text-white' : account.role === 'boss' ? 'bg-[#f5ebe5] text-[#8d4f33]' : 'bg-[#edf3ef] text-primary'}`}>{roleLabels[account.role]}</span></td>
                  <td className="px-6 py-4"><div className="text-xs font-medium text-ink">{account.departmentName || '未分配部门'}</div>{account.isDepartmentManager && <span className="mt-1 inline-flex rounded-full bg-[#e8f2ec] px-2 py-0.5 text-xs text-primary">部门管理层</span>}</td>
                  <td className="px-6 py-4"><span className={`inline-flex items-center gap-1.5 text-xs ${account.active ? 'text-primary' : 'text-rose-700'}`}><span className={`size-1.5 rounded-full ${account.active ? 'bg-primary' : 'bg-rose-600'}`} />{account.active ? '启用中' : '已停用'}</span></td>
                  <td className="px-6 py-4 text-xs text-muted-foreground">{formatAccountDate(account.createdAt)}</td>
                  <td className="px-6 py-4 text-right">{canEdit ? <Button type="button" variant="outline" size="sm" onClick={() => setEditing(account)} className="h-10"><Pencil />编辑</Button> : <span className="text-xs text-muted-foreground">{account.id === user.id ? '当前账号' : '只读'}</span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>

    <section className="space-y-3 md:hidden" aria-label="账号卡片列表">
      {visibleAccounts.map((account) => {
        const canEdit = canManageAccountTarget(user, account)
        return (
          <article key={account.id} className="rounded-2xl border border-border bg-[#fcfdfc] p-4">
            <div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#e7f0ea] font-medium text-primary">{account.name.slice(0, 1)}</span><div className="min-w-0"><h2 className="truncate font-sans text-sm font-semibold text-ink">{account.name}{account.id === user.id && <span className="ml-1 text-xs font-normal text-muted-foreground">（我）</span>}</h2><p className="mt-0.5 break-all font-mono text-xs text-muted-foreground">@{account.username}</p></div></div><span className={`shrink-0 text-xs ${account.active ? 'text-primary' : 'text-rose-700'}`}>{account.active ? '启用中' : '已停用'}</span></div>
            <div className="mt-4 flex items-start justify-between gap-3 border-t border-border pt-3"><div><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${account.role === 'admin' ? 'bg-[#153c2e] text-white' : account.role === 'boss' ? 'bg-[#f5ebe5] text-[#8d4f33]' : 'bg-[#edf3ef] text-primary'}`}>{roleLabels[account.role]}</span><span className="ml-2 text-xs text-muted-foreground">{formatAccountDate(account.createdAt)}</span>{account.departmentName && <div className="mt-2 text-xs text-muted-foreground">{account.departmentName}{account.isDepartmentManager ? ' · 部门管理层' : ''}</div>}</div>{canEdit ? <Button type="button" variant="outline" onClick={() => setEditing(account)} className="h-11"><Pencil />编辑</Button> : <span className="text-xs text-muted-foreground">{account.id === user.id ? '当前账号' : '只读'}</span>}</div>
          </article>
        )
      })}
    </section>

    <section className="mt-6 grid gap-4 lg:grid-cols-3">
      <div className={`rounded-2xl border p-5 ${user.role === 'hr' ? 'border-[#9fc4ac] bg-[#f3f8f4]' : 'border-border bg-[#fcfdfc]'}`}><div className="text-sm font-semibold text-ink">人事的管理范围</div><p className="mt-2 text-sm leading-6 text-muted-foreground">查看并维护员工账号，可修改员工姓名、部门、密码和启停状态；不能授予部门管理层身份或修改其他基础角色账号。</p></div>
      <div className={`rounded-2xl border p-5 ${user.role === 'boss' ? 'border-[#9fc4ac] bg-[#f3f8f4]' : 'border-border bg-[#fcfdfc]'}`}><div className="text-sm font-semibold text-ink">BOSS 的管理范围</div><p className="mt-2 text-sm leading-6 text-muted-foreground">维护部门结构及员工、财务和人事账号的部门与管理层授权；不能修改其他 BOSS 或 admin。报销审批与账号管理相互独立。</p></div>
      <div className={`rounded-2xl border p-5 ${user.role === 'admin' ? 'border-[#9fc4ac] bg-[#f3f8f4]' : 'border-border bg-[#fcfdfc]'}`}><div className="text-sm font-semibold text-ink">admin 最高管理员</div><p className="mt-2 text-sm leading-6 text-muted-foreground">维护与开发测试专用账号：管理全部角色与系统维护、提交并配合数据修正工单，可只读核查发票/费用/报销台账；不纳入薪资档案与项目预算，不直接录入票据、审批或打款。系统始终保留至少一个启用中的 admin。</p></div>
    </section>

    {createOpen && <CreateAccountDialog roles={manageableRoles} departments={departments} canAssignManager={user.role === 'boss' || user.role === 'admin'} onClose={() => setCreateOpen(false)} onCreate={handleCreateAccount} />}
    {editing && <EditAccountDialog account={editing} roles={manageableRoles} departments={departments} canAssignManager={user.role === 'boss' || user.role === 'admin'} onClose={() => setEditing(null)} onUpdate={handleUpdateAccount} />}
  </>
}
