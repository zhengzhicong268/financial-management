import { useCallback, useEffect, useState } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { apiRequest } from '@/lib/api'

interface FeedbackItem {
  id: string; submitterName: string; content: string; pagePath: string; status: string; reply: string; repliedAt: string | null; createdAt: string; canReply: boolean
}

export default function FeedbackDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [content, setContent] = useState('')
  const [items, setItems] = useState<FeedbackItem[]>([])
  const [replyText, setReplyText] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => { setItems(await apiRequest<FeedbackItem[]>('/feedback')) }, [])
  useEffect(() => { if (open) void load().catch(() => {}) }, [open, load])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (content.trim().length < 5) return toast.error('请至少填写 5 个字的问题或建议')
    setBusy(true)
    try {
      await apiRequest('/feedback', { method: 'POST', body: { content: content.trim(), pagePath: window.location.pathname } })
      setContent('')
      await load()
      toast.success('反馈已提交，管理员或 BOSS 回复后会通知你')
    } catch (err) { toast.error(err instanceof Error ? err.message : '提交失败') } finally { setBusy(false) }
  }

  const reply = async (id: string) => {
    const text = (replyText[id] || '').trim()
    if (!text) return toast.error('请输入回复内容')
    try {
      await apiRequest(`/feedback/${id}/reply`, { method: 'POST', body: { reply: text } })
      setReplyText((c) => ({ ...c, [id]: '' }))
      await load()
      toast.success('回复已发送，已通知提交人')
    } catch (err) { toast.error(err instanceof Error ? err.message : '回复失败') }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle className="flex items-center gap-2 font-display text-xl"><MessageSquarePlus className="size-5 text-primary" />意见与问题反馈</DialogTitle><DialogDescription>提交使用中遇到的 bug 或功能建议，管理员与 BOSS 可回复处理。</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-3 rounded-xl bg-[#f5f7f6] p-4">
          <textarea aria-label="反馈内容输入" rows={3} value={content} onChange={(e) => setContent(e.target.value)} placeholder="请描述问题现象、你期望的效果或改进建议（至少 5 个字）…" className="w-full rounded-lg border border-input bg-white p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <DialogFooter className="p-0"><Button type="submit" disabled={busy} size="sm" className="h-10">{busy ? '提交中…' : '提交反馈'}</Button></DialogFooter>
        </form>
        <div className="space-y-3">
          <div className="text-sm font-semibold text-ink">{items.some((i) => i.canReply) ? '公司反馈列表（管理员/BOSS 视角）' : '我提交的反馈记录'}</div>
          {items.length === 0 && <p className="text-xs text-muted-foreground">暂无反馈记录。</p>}
          {items.map((item) => (
            <div key={item.id} className="rounded-xl border border-border bg-white p-3.5 text-sm">
              <div className="flex items-center justify-between text-xs text-muted-foreground"><span>{item.submitterName}{item.pagePath ? ` · 页面 ${item.pagePath}` : ''}</span><span className={item.status === 'RESOLVED' ? 'text-emerald-700' : 'text-amber-700'}>{item.status === 'RESOLVED' ? '已回复' : '待处理'}</span></div>
              <p className="mt-2 whitespace-pre-wrap leading-6 text-ink">{item.content}</p>
              {item.reply && <div className="mt-2 rounded-lg bg-[#eef6f0] p-3 text-xs leading-5 text-primary"><strong>管理员回复：</strong>{item.reply}</div>}
              {item.canReply && (
                <div className="mt-2.5 flex gap-2">
                  <input aria-label={`回复反馈 ${item.id}`} value={replyText[item.id] || ''} onChange={(e) => setReplyText((c) => ({ ...c, [item.id]: e.target.value }))} placeholder="输入回复内容…" className="h-9 flex-1 rounded-md border border-input px-3 text-xs outline-none" />
                  <Button type="button" size="sm" variant="outline" onClick={() => void reply(item.id)}>回复</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
