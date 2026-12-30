import { useState } from 'react'
import { Download, Eye } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { apiBlob } from '@/lib/api'
import type { InvoiceAttachmentMeta } from '@/types'

interface Props {
  attachments?: InvoiceAttachmentMeta[]
  title?: string
  bare?: boolean
}

/** 共用原始发票附件卡片：带在线预览（PDF/图片）与下载，直接内嵌在详情弹窗或报销审批明细中。 */
export function AttachmentPreviewCard({ attachments, title = '原始发票附件（已存服务器）', bare = false }: Props) {
  const [previewFile, setPreviewFile] = useState<{ url: string; fileName: string; mimeType: string } | null>(null)
  const [busy, setBusy] = useState('')

  if (!attachments?.length) return null

  const closePreview = () => {
    setPreviewFile((old) => {
      if (old) URL.revokeObjectURL(old.url)
      return null
    })
  }

  const handle = async (file: InvoiceAttachmentMeta, mode: 'view' | 'download') => {
    setBusy(file.id)
    try {
      const blob = await apiBlob(`/attachments/${file.id}`)
      const url = URL.createObjectURL(blob)
      if (mode === 'download') {
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = file.fileName
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 10000)
        toast.success('已开始下载原始发票文件')
      } else {
        setPreviewFile((old) => {
          if (old) URL.revokeObjectURL(old.url)
          return { url, fileName: file.fileName, mimeType: file.mimeType }
        })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '读取原始发票失败')
    } finally {
      setBusy('')
    }
  }

  return <>
    <div className={bare ? 'rounded-lg bg-[#f3f8f5] p-3' : 'rounded-xl border border-[#c9dfd0] bg-[#f3f8f5] p-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={bare ? 'text-xs font-medium text-primary' : 'text-sm font-semibold text-ink'}>{title}</span>
        <span className="text-xs text-muted-foreground">{attachments.length} 个文件</span>
      </div>
      <div className="mt-2 space-y-2">
        {attachments.map((file) => (
          <div key={file.id} className="flex flex-col gap-2 rounded-lg bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0"><div className="break-all text-sm font-medium text-ink">{file.fileName}</div><div className="mt-0.5 text-xs text-muted-foreground">{file.mimeType} · {(file.byteSize / 1024).toFixed(1)} KB</div></div>
            <div className="flex shrink-0 gap-2">
              <Button type="button" size="sm" variant="outline" disabled={busy === file.id} onClick={() => void handle(file, 'view')} className="h-10"><Eye />{busy === file.id ? '加载中…' : '在线查看'}</Button>
              <Button type="button" size="sm" variant="outline" disabled={busy === file.id} onClick={() => void handle(file, 'download')} className="h-10"><Download />下载</Button>
            </div>
          </div>
        ))}
      </div>
    </div>

    <Dialog open={Boolean(previewFile)} onOpenChange={(open) => { if (!open) closePreview() }}>
      <DialogContent className="max-h-[94dvh] overflow-hidden sm:max-w-4xl">
        {previewFile && <>
          <DialogHeader><DialogTitle className="pr-8 text-base">{previewFile.fileName}</DialogTitle><DialogDescription>原始发票文件预览（从服务器按权限读取）</DialogDescription></DialogHeader>
          {previewFile.mimeType === 'application/pdf'
            ? <iframe src={previewFile.url} title="原始发票 PDF 预览" className="h-[72dvh] w-full rounded-lg border border-border bg-white" />
            : previewFile.mimeType.startsWith('image/')
              ? <div className="flex max-h-[72dvh] items-center justify-center overflow-auto rounded-lg bg-[#f5f7f6] p-3"><img src={previewFile.url} alt={previewFile.fileName} className="max-h-[70dvh] max-w-full object-contain" /></div>
              : <p className="rounded-lg bg-[#f5f7f6] p-6 text-center text-sm text-muted-foreground">XML 文件不支持浏览器内直接预览，请下载后查看。</p>}
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={closePreview} className="h-10">关闭预览</Button>
            <Button type="button" onClick={() => { const anchor = document.createElement('a'); anchor.href = previewFile.url; anchor.download = previewFile.fileName; document.body.appendChild(anchor); anchor.click(); anchor.remove() }} className="h-10"><Download />下载原文件</Button>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </>
}
