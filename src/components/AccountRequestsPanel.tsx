import { useCallback, useEffect, useState } from 'react'
import { Check, ClipboardCheck, RefreshCw, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { roleLabels } from '@/hooks/useAuth'
import { apiRequest } from '@/lib/api'
import type { AccountRequestItem, UserRole } from '@/types'

interface Props {
  manageableRoles: UserRole[]
  onAccountsChanged: () => Promise<void>
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

/** 人事（及 admin）处理登录页提交的注册申请：批准开通账号或驳回申请。 */
export default function AccountRequestsPanel({ manageableRoles, onAccountsChanged }: Props) {
  const [items, setItems] = useState<AccountRequestItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [roleMap, setRoleMap] = useState<Record<string, UserRole>>({})
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [rejecting, setRejecting] = useState<AccountRequestItem | null>(null)
  const [reason, setReason] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<AccountRequestItem[]>('/account-requests')
      setItems(data)
      setError('')
      setLoaded(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取注册申请失败')
      setLoaded(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const listener = () => { void load() }
    window.addEventListener('mingxi:refresh-account-requests', listener)
    return () => window.removeEventListener('mingxi:refresh-account-requests', listener)
  }, [load])

  const pending = items.filter((item) => item.status === 'PENDING')
  const visibleItems = showAll ? items : pending
  const defaultRole: UserRole = manageableRoles.includes('employee') ? 'employee' : (manageableRoles[0] || 'employee')

  const approve = async (item: AccountRequestItem) => {
    setBusyId(item.id)
    try {
      const role = roleMap[item.id] || defaultRole
      await apiRequest(`/account-requests/${item.id}/approve`, { method: 'POST', body: { role } })
      toast.success(`已批准开通账号 @${item.username}（${roleLabels[role]}）`)
      await Promise.all([load(), onAccountsChanged()])
      window.dispatchEvent(new CustomEvent('mingxi:refresh-account-requests'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '批准失败')
    } finally {
      setBusyId('')
    }
  }

  const reject = async () => {
    if (!rejecting) return
    setBusyId(rejecting.id)
    try {
      await apiRequest(`/account-requests/${rejecting.id}/reject`, { method: 'POST', body: { reason: reason.trim() } })
      toast.success(`已驳回 @${rejecting.username} 的账号申请`)
      setRejecting(null)
      setReason('')
      await load()
      window.dispatchEvent(new CustomEvent('mingxi:refresh-account-requests'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '驳回失败')
    } finally {
      setBusyId('')
    }
  }

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-[#c9dfd0] bg-[#fcfdfc]" aria-label="注册申请审核">
      <div className="flex flex-col gap-3 border-b border-border bg-[#f2f7f3] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-[#e0efe5] text-primary"><ClipboardCheck className="size-5" /></span>
          <div>
            <h2 className="text-sm font-semibold text-ink">注册申请审核（由人事处理）</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">员工在登录页提交「申请开通账号」后会出现在这里；批准后账号立即生效。</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-[#e4ece6] p-1 text-xs font-medium">
            <button type="button" onClick={() => setShowAll(false)} className={`min-h-9 cursor-pointer rounded-md px-3 ${!showAll ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>待审核 {pending.length}</button>
            <button type="button" onClick={() => setShowAll(true)} className={`min-h-9 cursor-pointer rounded-md px-3 ${showAll ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>全部 {items.length}</button>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => void load()} aria-label="刷新注册申请" className="size-10"><RefreshCw className="size-4" /></Button>
        </div>
      </div>

      <div className="p-5">
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
        {!error && loaded && visibleItems.length === 0 && (
          <p className="rounded-xl bg-[#f5f7f6] px-4 py-6 text-center text-sm text-muted-foreground">
            {showAll ? '还没有收到过账号注册申请。' : '当前没有待人事审核的注册申请。新员工可在登录页点击「申请开通账号」提交。'}
          </p>
        )}
        {!error && !loaded && <p className="py-4 text-center text-sm text-muted-foreground">正在读取注册申请…</p>}
        <div className="space-y-3">
          {visibleItems.map((item) => (
            <div key={item.id} className="flex flex-col gap-4 rounded-xl border border-border bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">{item.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">@{item.username}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${item.status === 'PENDING' ? 'bg-amber-100 text-amber-900' : item.status === 'APPROVED' ? 'bg-[#e2f1e7] text-primary' : 'bg-rose-100 text-rose-700'}`}>
                    {item.status === 'PENDING' ? '待人事审核' : item.status === 'APPROVED' ? '已批准开通' : '已驳回'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">申请时间 {formatTime(item.createdAt)}{item.note ? ` · 说明：${item.note}` : ''}</p>
                {item.status !== 'PENDING' && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.reviewerName ? `处理人：${item.reviewerName} · ` : ''}
                    {item.status === 'APPROVED' ? `已开通为 ${roleLabels[(item.approvedRole as UserRole) || 'employee']}` : `驳回原因：${item.rejectReason}`}
                  </p>
                )}
              </div>
              {item.status === 'PENDING' && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    开通为
                    <select aria-label={`开通角色 ${item.username}`} value={roleMap[item.id] || defaultRole} onChange={(event) => setRoleMap((old) => ({ ...old, [item.id]: event.target.value as UserRole }))} disabled={manageableRoles.length <= 1} className="h-10 rounded-lg border border-input bg-white px-2.5 text-xs text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:bg-muted">
                      {manageableRoles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}
                    </select>
                  </label>
                  <Button type="button" disabled={busyId === item.id} onClick={() => void approve(item)} className="h-10"><Check />批准开通</Button>
                  <Button type="button" variant="outline" disabled={busyId === item.id} onClick={() => { setReason(''); setRejecting(item) }} className="h-10 text-rose-700 hover:bg-rose-50"><X />驳回</Button>
                </div>
              )}
            </div>
          ))}
        </div>
        <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground"><UserPlus className="size-3.5" />人事只能批准开通「员工」角色账号；如需创建财务、人事或 BOSS 账号，可由 BOSS 或 admin 在下方「新增账号」中直接创建。</p>
      </div>

      <Dialog open={Boolean(rejecting)} onOpenChange={(open) => { if (!open && !busyId) setRejecting(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>驳回账号申请</DialogTitle><DialogDescription>{rejecting ? `申请人：${rejecting.name}（@${rejecting.username}）。驳回后不会创建账号，申请人可修改资料后重新申请。` : ''}</DialogDescription></DialogHeader>
          <label className="block text-sm font-medium text-ink">驳回原因（选填）
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} rows={3} placeholder="例如：非本公司在职员工，请核对后重新提交" className="mt-2 w-full rounded-lg border border-input bg-background p-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </label>
          <DialogFooter><Button type="button" variant="outline" disabled={Boolean(busyId)} onClick={() => setRejecting(null)} className="h-11">取消</Button><Button type="button" disabled={Boolean(busyId)} onClick={() => void reject()} className="h-11 bg-rose-700 hover:bg-rose-800">确认驳回</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
