import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Link2, RefreshCw, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { apiRequest } from '@/lib/api'

/** 人事/BOSS/admin 在「账号管理」中查看、复制和重置本公司邀请码，供新员工绑定。 */
export default function CompanyInviteCard() {
  const [info, setInfo] = useState<{ companyName: string; inviteCode: string } | null>(null)
  const [resetArmed, setResetArmed] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<{ companyName: string; inviteCode: string }>('/companies/current/invite-code')
      setInfo(data)
    } catch { /* 非管理员角色或网络异常时不展示 */ }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const copyText = async (text: string, label: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text)
      } else {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      }
      toast.success(`${label}已复制`)
    } catch {
      toast.info(`请手动复制：${text}`)
    }
  }

  const resetCode = async () => {
    setBusy(true)
    try {
      const data = await apiRequest<{ companyName: string; inviteCode: string }>('/companies/current/invite-code/reset', { method: 'POST', body: {} })
      setInfo(data)
      setResetArmed(false)
      toast.success('已生成新的公司邀请码，旧邀请码立即失效')
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '重置失败')
    } finally {
      setBusy(false)
    }
  }

  if (!info) return null
  const inviteLink = `${window.location.origin}/login?invite=${encodeURIComponent(info.inviteCode)}`

  return (
    <section className="mb-6 rounded-2xl border border-[#c9dfd0] bg-[#f6faf7] p-5" aria-label="公司邀请码">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><Link2 className="size-4 text-primary" />公司成员绑定邀请码 · {info.companyName}</div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span data-testid="company-invite-code" className="font-mono text-2xl font-semibold tracking-[0.2em] text-primary">{info.inviteCode}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void copyText(info.inviteCode, '公司邀请码')} className="h-9 bg-white"><Copy />复制邀请码</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void copyText(inviteLink, '带邀请码的登录链接')} className="h-9 bg-white"><Link2 />复制邀请链接</Button>
          </div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">新员工在登录页点「申请加入公司」填入此邀请码（或直接打开邀请链接）后提交申请，申请只会进入本公司人事的审核队列；人事批准后才正式绑定为成员。</p>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
          {!resetArmed ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => setResetArmed(true)} className="h-9 text-xs text-muted-foreground"><RotateCcw />重置邀请码</Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span>重置后旧码立即失效，已绑定成员不受影响。</span>
              <Button type="button" size="sm" disabled={busy} onClick={() => void resetCode()} className="h-8"><RefreshCw />确认重置</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setResetArmed(false)} className="h-8">取消</Button>
            </div>
          )}
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground"><Check className="size-3" />已有员工加入不受重置影响</span>
        </div>
      </div>
    </section>
  )
}
