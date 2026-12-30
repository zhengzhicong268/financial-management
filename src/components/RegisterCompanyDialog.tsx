import { useState } from 'react'
import { Building2, CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/PasswordInput'
import { Field } from '@/components/shared'
import { apiRequest } from '@/lib/api'
import { passwordPolicyError } from '@/lib/password'
import { useAuth } from '@/hooks/useAuth'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onRegistered: (username: string) => void
}

/** 创始人自助创建新企业工作空间：创建人自动成为本公司 BOSS，并立即自动登录。 */
export default function RegisterCompanyDialog({ open, onOpenChange, onRegistered }: Props) {
  const { login } = useAuth()
  const [companyName, setCompanyName] = useState('')
  const [taxId, setTaxId] = useState('')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (companyName.trim().length < 2) return setError('请填写完整的企业名称（至少 2 个字）')
    if (!name.trim()) return setError('请填写你的真实姓名')
    const cleanUsername = username.trim().toLowerCase()
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/.test(cleanUsername)) return setError('登录账号需以字母开头，使用 3～32 位字母、数字、点、下划线或短横线')
    const policyError = passwordPolicyError(password)
    if (policyError) return setError(policyError)
    if (password !== confirmPassword) return setError('两次输入的密码不一致')

    setSubmitting(true)
    try {
      const created = await apiRequest<{ company: { id: string; name: string; inviteCode: string } }>('/companies/register', {
        method: 'POST',
        body: { companyName: companyName.trim(), taxId: taxId.trim().toUpperCase(), name: name.trim(), username: cleanUsername, password },
      })
      const loggedIn = await login(cleanUsername, password)
      if (loggedIn.success) {
        toast.success(`已创建「${created.company.name}」，你是本公司的 BOSS，已自动登录`)
        onOpenChange(false)
      } else {
        toast.success('企业已创建成功，请用新账号登录')
        onRegistered(cleanUsername)
        onOpenChange(false)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '创建企业失败，请稍后重试')
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!submitting) onOpenChange(value) }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">创建新企业工作空间</DialogTitle>
          <DialogDescription>适合刚开始使用的新团队：创建后你会自动成为这家公司的 BOSS（老板），拥有本公司的邀请码并可以审批报销。</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="企业法定名称"><Input autoFocus required value={companyName} onChange={(event) => setCompanyName(event.target.value)} className="h-11" placeholder="例如：某某科技有限公司" maxLength={100} /></Field>
          <Field label="统一社会信用代码（选填）" hint="可稍后在「设置与规划」中补填；系统唯一性校验用。">
            <Input value={taxId} onChange={(event) => setTaxId(event.target.value.toUpperCase())} className="h-11 font-mono" placeholder="18 位统一社会信用代码" maxLength={20} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="你的真实姓名"><Input required value={name} onChange={(event) => setName(event.target.value)} className="h-11" placeholder="老板真实姓名" maxLength={60} /></Field>
            <Field label="你的登录账号" hint="字母开头 3～32 位"><Input required value={username} onChange={(event) => setUsername(event.target.value)} className="h-11 font-mono" placeholder="例如 bosszhang" autoComplete="username" /></Field>
          </div>
          <Field label="登录密码" hint="最少 6 位，且必须同时包含大写字母和小写字母。">
            <PasswordInput required minLength={6} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="font-mono" placeholder="至少 6 位，含大小写" />
          </Field>
          <Field label="确认密码">
            <PasswordInput required minLength={6} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="font-mono" placeholder="再次输入密码" />
          </Field>
          <div className="flex gap-2 rounded-lg bg-[#f3f8f4] p-3 text-xs leading-5 text-muted-foreground"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />平台最高管理员（admin）与本公司 BOSS 是不同角色：平台 admin 由部署者通过初始化密钥管理；你创建的这家公司内部由你作为 BOSS 管理。</div>
          {error && <div role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">{error}</div>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)} className="h-11">取消</Button>
            <Button type="submit" disabled={submitting} className="h-11"><Building2 />{submitting ? '正在创建并登录…' : '创建企业并进入工作台'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
