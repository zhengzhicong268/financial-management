import { useState } from 'react'
import { CheckCircle2, Send, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/shared'
import { PasswordInput } from '@/components/PasswordInput'
import { apiRequest } from '@/lib/api'
import { passwordPolicyError } from '@/lib/password'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialUsername?: string
  initialInviteCode?: string
  onSubmitted: (username: string) => void
}

/** 未登录访客在登录页凭公司邀请码提交「加入公司申请」，精准进入对应公司人事的审核队列。 */
export default function RegisterRequestDialog({ open, onOpenChange, initialUsername = '', initialInviteCode = '', onSubmitted }: Props) {
  const [inviteCode, setInviteCode] = useState(initialInviteCode.toUpperCase())
  const [username, setUsername] = useState(initialUsername)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submittedUsername, setSubmittedUsername] = useState<string | null>(null)

  const close = (value: boolean) => {
    if (submitting) return
    onOpenChange(value)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    const cleanUsername = username.trim().toLowerCase()
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/.test(cleanUsername)) return setError('登录账号需以字母开头，使用 3～32 位字母、数字、点、下划线或短横线')
    if (!name.trim()) return setError('请填写真实姓名，方便人事核对身份')
    if (!inviteCode.trim()) return setError('请填写公司邀请码，用于绑定到正确的公司')
    const policyError = passwordPolicyError(password)
    if (policyError) return setError(policyError)
    if (password !== confirmPassword) return setError('两次输入的密码不一致')

    setSubmitting(true)
    try {
      await apiRequest('/account-requests', { method: 'POST', body: { username: cleanUsername, name: name.trim(), password, inviteCode: inviteCode.trim().toUpperCase(), note: note.trim() } })
      setSubmittedUsername(cleanUsername)
      toast.success('账号申请已提交，等待人事审核')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '提交申请失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  const finish = () => {
    if (submittedUsername) onSubmitted(submittedUsername)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">申请加入公司</DialogTitle>
          <DialogDescription>填写公司邀请码后提交，申请只会进入该公司的「人事」审核队列；批准后自动绑定为该公司成员。</DialogDescription>
        </DialogHeader>
        {submittedUsername ? (
          <div className="space-y-4">
            <div role="status" className="rounded-xl border border-[#b8d8c2] bg-[#eff8f2] p-5 text-sm leading-6 text-[#1d563d]">
              <p className="flex items-center gap-2 text-base font-semibold"><CheckCircle2 className="size-5" />申请已提交，请等待人事处理</p>
              <p className="mt-2">登录账号 <span className="font-mono font-semibold">@{submittedUsername}</span> 的申请已进入人事的「账号管理 → 注册申请审核」列表。人事批准后你的账号立即生效，无需再次设置密码。</p>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">如果申请被驳回，可以返回登录页重新提交申请，或联系公司人事在「账号管理」中直接为你创建账号。</p>
            <div className="flex justify-end"><Button type="button" onClick={finish} className="h-11">返回登录</Button></div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="公司邀请码" hint="向目标公司的老板、人事索取（「账号管理 → 公司邀请码」中查看）；通过邀请链接打开会自动填入。">
              <Input required maxLength={20} value={inviteCode} onChange={(event) => setInviteCode(event.target.value.toUpperCase())} className="h-11 font-mono tracking-widest" placeholder="请输入公司邀请码" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="想要的登录账号" hint="字母开头，3～32 位字母或数字等。"><Input autoFocus required value={username} onChange={(event) => setUsername(event.target.value)} className="h-11 font-mono" placeholder="例如 zhangsan" autoComplete="username" /></Field>
              <Field label="真实姓名"><Input required value={name} onChange={(event) => setName(event.target.value)} className="h-11" placeholder="人事核对用" /></Field>
            </div>
            <Field label="登录密码" hint="最少 6 位，且必须同时包含大写字母和小写字母。">
              <PasswordInput required minLength={6} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="font-mono" placeholder="至少 6 位，含大小写" />
            </Field>
            <Field label="确认密码">
              <PasswordInput required minLength={6} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="font-mono" placeholder="再次输入登录密码" />
            </Field>
            <Field label="申请说明（选填）" hint="可填写部门或岗位，帮助人事确认你的身份。">
              <Input maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} className="h-11" placeholder="例如：研发部新入职员工" />
            </Field>
            {error && <div role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">{error}</div>}
            <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" disabled={submitting} onClick={() => close(false)} className="h-11">取消</Button>
              <Button type="submit" disabled={submitting} className="h-11">{submitting ? <Send className="size-4" /> : <UserPlus className="size-4" />}{submitting ? '正在提交…' : '提交开通申请'}</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
