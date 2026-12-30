import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PasswordInput } from '@/components/PasswordInput'
import { Field } from '@/components/shared'
import { apiRequest } from '@/lib/api'
import { passwordPolicyError } from '@/lib/password'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** 全员可用的自助修改密码弹窗：校验当前密码，新密码最少 6 位且含大小写字母；成功后保留当前设备会话、注销其他设备会话。 */
export default function ChangePasswordDialog({ open, onOpenChange }: Props) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const resetForm = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setError('')
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (!currentPassword) return setError('请输入当前密码')
    const policyError = passwordPolicyError(newPassword)
    if (policyError) return setError(policyError.replace('密码', '新密码'))
    if (newPassword === currentPassword) return setError('新密码不能与当前密码相同')
    if (newPassword !== confirmPassword) return setError('两次输入的新密码不一致')

    setSubmitting(true)
    try {
      await apiRequest('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } })
      toast.success('密码已修改，其他已登录设备已退出，当前设备保持登录')
      resetForm()
      onOpenChange(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '修改密码失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!submitting) onOpenChange(value) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">修改登录密码</DialogTitle>
          <DialogDescription>为保障账号安全，修改后其他已登录的设备会自动退出，当前这台设备保持登录。</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" autoComplete="off">
          <Field label="当前密码">
            <PasswordInput required autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} placeholder="输入正在使用的密码" />
          </Field>
          <Field label="新密码" hint="最少 6 位，且必须同时包含大写字母和小写字母。">
            <PasswordInput required minLength={6} maxLength={128} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="font-mono" placeholder="至少 6 位，含大小写" />
          </Field>
          <Field label="确认新密码">
            <PasswordInput required minLength={6} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="font-mono" placeholder="再次输入新密码" />
          </Field>
          {error && <div role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">{error}</div>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)} className="h-11">取消</Button>
            <Button type="submit" disabled={submitting} className="h-11"><KeyRound />{submitting ? '正在修改…' : '确认修改密码'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
