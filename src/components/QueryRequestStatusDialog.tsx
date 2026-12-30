import { useState } from 'react'
import { CheckCircle2, Clock, Search, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/shared'
import { apiRequest } from '@/lib/api'

type StatusResponse =
  | { found: false; message: string }
  | { found: true; status: 'PENDING' | 'APPROVED' | 'REJECTED'; message: string; createdAt: string; reviewedAt?: string; rejectReason?: string }

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialUsername?: string
  onGoLogin: (username: string) => void
  onReapply: (username: string) => void
}

function formatTime(value?: string) {
  if (!value) return ''
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

/** 登录页公开查询本人注册申请进度：仅显示状态与驳回原因，不暴露真实姓名、备注或密码信息。 */
export default function QueryRequestStatusDialog({ open, onOpenChange, initialUsername = '', onGoLogin, onReapply }: Props) {
  const [username, setUsername] = useState(initialUsername)
  const [result, setResult] = useState<StatusResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const clean = username.trim().toLowerCase()
    if (!clean) { setError('请输入你申请时填写的登录账号'); return }
    setLoading(true)
    setError('')
    try {
      const res = await apiRequest<StatusResponse>(`/account-requests/status?username=${encodeURIComponent(clean)}`)
      setResult(res)
    } catch (reason) {
      setResult(null)
      setError(reason instanceof Error ? reason.message : '查询失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">查询账号申请进度</DialogTitle>
          <DialogDescription>输入你提交申请时使用的登录账号，即可查看人事处理结果（不需要密码）。</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="申请时使用的登录账号">
            <Input autoFocus value={username} onChange={(event) => setUsername(event.target.value)} className="h-11 font-mono" placeholder="输入你申请时填写的登录账号" autoComplete="username" />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" disabled={loading} className="h-11"><Search className="size-4" />{loading ? '正在查询…' : '查询进度'}</Button>
          </div>
          {error && <div role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}
          {result && (
            <div role="status" className={`rounded-xl border p-4 text-sm leading-6 ${!result.found ? 'border-border bg-[#f5f7f6] text-muted-foreground' : result.status === 'PENDING' ? 'border-amber-300 bg-amber-50 text-amber-950' : result.status === 'APPROVED' ? 'border-[#b8d8c2] bg-[#eff8f2] text-[#1d563d]' : 'border-rose-300 bg-rose-50 text-rose-900'}`}>
              {!result.found ? (
                <p>未找到该账号的申请记录</p>
              ) : (
                <>
                  <p className="flex items-center gap-2 text-base font-semibold">
                    {result.status === 'PENDING' && <><Clock className="size-5 text-amber-600" />待人事审核</>}
                    {result.status === 'APPROVED' && <><CheckCircle2 className="size-5 text-primary" />已批准开通</>}
                    {result.status === 'REJECTED' && <><XCircle className="size-5 text-rose-600" />已驳回（未通过审核）</>}
                  </p>
                  <p className="mt-1.5 text-xs">{result.message}</p>
                  <p className="mt-1 text-xs opacity-80">提交时间：{formatTime(result.createdAt)}{result.reviewedAt ? ` · 处理时间：${formatTime(result.reviewedAt)}` : ''}</p>
                  {result.status === 'REJECTED' && <p className="mt-2 rounded-lg bg-white/70 px-3 py-2 text-xs font-medium">驳回原因：{result.rejectReason || '人事审核未通过'}</p>}
                  {result.status === 'PENDING' && <p className="mt-1 text-xs">人事处理后状态会自动更新，你可以稍后再来这里查询。</p>}
                </>
              )}
            </div>
          )}
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="h-11">关闭</Button>
            {result?.found && result.status === 'APPROVED' && <Button type="button" onClick={() => { onGoLogin(username.trim().toLowerCase()); onOpenChange(false) }} className="h-11">去登录</Button>}
            {result?.found && result.status === 'REJECTED' && <Button type="button" onClick={() => { onReapply(username.trim().toLowerCase()); onOpenChange(false) }} className="h-11">重新提交申请</Button>}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
