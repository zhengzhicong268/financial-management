import { useState } from 'react'
import { Eye, EyeOff, KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/shared'
import { apiRequest } from '@/lib/api'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** 全员可用的自助修改密码弹窗：校验当前密码，至少 12 位新密码；成功后保留当前设备会话、注销其他设备会话。 */
export default function ChangePasswordDialog({ open, onOpenChange }: Props) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const resetForm = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setError('')
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (!currentPassword) return setError('请输入当前密码')
    if (newPassword.length < 12 || newPassword.length > 128) return setError('新密码长度必须为 12 到 128 位')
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

  const inputType = showPassword ? 'text' : 'password'

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!submitting) onOpenChange(value) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">修改登录密码</DialogTitle>
          <DialogDescription>为保障账号安全，修改后其他已登录的设备会自动退出，当前这台设备保持登录。</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" autoComplete="off">
          <Field label="当前密码">
            <Input required type={inputType} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} className="h-11" placeholder="输入正在使用的密码" />
          </Field>
          <Field label="新密码" hint="长度 12–128 位，建议混合字母、数字与符号。">
            <Input required type={inputType} minLength={12} maxLength={128} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="h-11 font-mono" placeholder="至少 12 位" />
          </Field>
          <Field label="确认新密码">
            <Input required type={inputType} minLength={12} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="h-11 font-mono" placeholder="再次输入新密码" />
          </Field>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={showPassword} onChange={(event) => setShowPassword(event.target.checked)} className="size-4 accent-[#176344]" />
            {showPassword ? <Eye className="size-4" /> : <EyeOff className="size-4" />}显示密码以便核对输入
          </label>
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
