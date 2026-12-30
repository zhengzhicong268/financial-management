import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Camera, Check, FileText, Image, LoaderCircle, ScanText, ShieldAlert, ShieldCheck, SkipForward, UploadCloud } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/shared'
import { useFinance } from '@/hooks/useFinanceData'
import { categories, invoiceKey, money, normalizeTaxId } from '@/lib/finance'
import { compressPhotoForUpload } from '@/lib/image-compress'
import { checkTaxIdDetailed } from '@/lib/tax-id'
import { emptyInvoiceDraft, extractInvoiceFile, parseInvoiceText } from '@/lib/ocr'
import { cn } from '@/lib/utils'
import type { InvoiceDraft } from '@/types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export default function InvoiceUploadDialog({ open, onOpenChange }: Props) {
  const { settings, invoices, addInvoice, uploadAttachment, addExpense } = useFinance()
  const [draft, setDraft] = useState<InvoiceDraft>(() => emptyInvoiceDraft(settings))
  const [stage, setStage] = useState<'upload' | 'review'>('upload')
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [progress, setProgress] = useState({ message: '', value: 0 })
  const [error, setError] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [createExpense, setCreateExpense] = useState(true)
  const [direction, setDirection] = useState<'INBOUND' | 'OUTBOUND'>('INBOUND')
  const [dragging, setDragging] = useState(false)
  const [showRawText, setShowRawText] = useState(false)
  const [queue, setQueue] = useState<File[]>([])
  const [batchInfo, setBatchInfo] = useState<{ current: number; total: number } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) {
      setStage('upload')
      setDraft(emptyInvoiceDraft(settings))
      setError('')
      setLoading(false)
      setShowRawText(false)
      setDirection('INBOUND')
      setQueue([])
      setBatchInfo(null)
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      setPreviewUrl('')
      setSelectedFile(null)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const setField = (field: keyof InvoiceDraft, value: string) => setDraft((current) => ({ ...current, [field]: value }))

  const processFile = async (rawFile?: File) => {
    if (!rawFile) return
    setLoading(true)
    setError('')
    setProgress({ message: '准备读取文件', value: 5 })
    try {
      let file = rawFile
      if (/^image\/(jpeg|png|webp)$/i.test(rawFile.type)) {
        const result = await compressPhotoForUpload(rawFile)
        file = result.file
        if (result.compressed) {
          toast.success(`手机原图已自动压缩：${(result.originalSize / 1048576).toFixed(1)} MB → ${(file.size / 1048576).toFixed(1)} MB，上传更省流量`)
        }
      }
      const result = await extractInvoiceFile(file, (message, value) => setProgress({ message, value }))
      const parsed = parseInvoiceText(result.text)
      setDraft({ ...emptyInvoiceDraft(settings), ...parsed, fileName: file.name, rawText: result.text, source: result.source })
      const nextPreview = file.type.startsWith('image/') ? URL.createObjectURL(file) : ''
      setPreviewUrl((current) => {
        if (current) URL.revokeObjectURL(current)
        return nextPreview
      })
      setSelectedFile(file)
      setStage('review')
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : reason && typeof reason === 'object' && 'message' in reason ? String(reason.message) : ''
      setError(detail ? `文件识别失败：${detail}` : '文件识别失败，请换一张清晰照片重试或改用 PDF')
    } finally {
      setLoading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const startBatch = (files: File[]) => {
    const list = files.slice(0, 20)
    if (!list.length) return
    if (files.length > 20) toast.info('一次最多连续处理 20 张发票，已先取前 20 张')
    setQueue(list.slice(1))
    setBatchInfo(list.length > 1 ? { current: 1, total: list.length } : null)
    void processFile(list[0])
  }

  const openPicker = (captureCamera: boolean) => {
    const input = inputRef.current
    if (!input) return
    if (captureCamera) {
      input.setAttribute('capture', 'environment')
      input.setAttribute('accept', 'image/*')
    } else {
      input.removeAttribute('capture')
      input.setAttribute('accept', '.pdf,.ofd,.xml,.jpg,.jpeg,.png,.webp,.bmp,image/*')
    }
    input.click()
  }

  const processNextOrClose = (successMessage: string): boolean => {
    if (!queue.length) return false
    const [next, ...remaining] = queue
    setQueue(remaining)
    setBatchInfo((prev) => (prev ? { current: prev.current + 1, total: prev.total } : null))
    toast.success(`${successMessage}，正在继续下一张（剩余 ${remaining.length} 张）`)
    void processFile(next)
    return true
  }

  const skipCurrent = () => {
    if (!queue.length) return
    processNextOrClose('已跳过当前发票')
  }

  const resetToUpload = () => {
    setStage('upload')
    setQueue([])
    setBatchInfo(null)
    setError('')
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    if (!loading) startBatch(Array.from(event.dataTransfer.files))
  }

  const manualEntry = () => {
    setSelectedFile(null)
    setDraft(emptyInvoiceDraft(settings))
    setPreviewUrl('')
    setQueue([])
    setBatchInfo(null)
    setStage('review')
    setError('')
  }

  const reparseRawText = () => {
    const parsed = parseInvoiceText(draft.rawText)
    setDraft((current) => ({ ...current, ...parsed }))
    toast.success('已根据文字重新提取字段，请核对')
  }

  const duplicateInvoice = draft.number.trim() ? invoices.find((item) => invoiceKey(item) === invoiceKey(draft)) : undefined
  const taxMismatch = draft.buyerTaxId && normalizeTaxId(draft.buyerTaxId) !== normalizeTaxId(settings.taxId)
  const nameMismatch = draft.buyerName && draft.buyerName.trim() !== settings.companyName.trim()
  const keyFieldChecks = [
    { label: '发票号码', ok: /^\d{8}$|^\d{20}$/.test(draft.number) },
    { label: '开票日期', ok: Boolean(draft.date) },
    { label: '购买方名称', ok: Boolean(draft.buyerName.trim()) },
    { label: '购买方税号', ok: Boolean(draft.buyerTaxId.trim()) },
    { label: '销售方名称', ok: Boolean(draft.sellerName.trim()) },
    { label: '销售方税号', ok: Boolean(draft.sellerTaxId.trim()) },
    { label: '价税合计', ok: Number(draft.amount) > 0 },
    { label: '税额', ok: draft.taxAmount !== '' && Number(draft.taxAmount) >= 0 },
  ]
  const filledCount = keyFieldChecks.filter((item) => item.ok).length
  const missingFieldLabels = keyFieldChecks.filter((item) => !item.ok).map((item) => item.label)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (!/^\d{8}$|^\d{20}$/.test(draft.number)) return setError('请输入 8 位传统发票号码或 20 位数电票号码')
    if (duplicateInvoice) {
      return setError(`重复发票拦截：发票号码 ${duplicateInvoice.number} 已录入系统，不能重复提交入账。`)
    }
    if (!draft.sellerName.trim()) return setError('请填写销售方公司名称')
    if (!draft.buyerName.trim()) return setError('请填写购买方公司名称')
    if (!draft.date) return setError('请选择开票日期')
    if (!draft.amount || Number(draft.amount) <= 0) return setError('价税合计必须大于 0')
    setSubmitting(true)
    try {
      let attachmentIds: string[] | undefined
      if (selectedFile) {
        try {
          const uploaded = await uploadAttachment(selectedFile)
          attachmentIds = [uploaded.id]
        } catch (uploadReason) {
          setError(`原始文件上传服务器失败：${uploadReason instanceof Error ? uploadReason.message : '请重试'}`)
          return
        }
      }
      const result = await addInvoice({
        ...draft,
        direction,
        number: draft.number.trim(), code: draft.code.trim(), sellerName: draft.sellerName.trim(), buyerName: draft.buyerName.trim(),
        buyerTaxId: normalizeTaxId(draft.buyerTaxId), sellerTaxId: normalizeTaxId(draft.sellerTaxId), amount: Number(draft.amount),
        taxAmount: Number(draft.taxAmount || 0), notes: draft.notes.trim(), rawText: draft.rawText,
      }, attachmentIds)
      if (createExpense) {
        try {
          await addExpense({ date: draft.date, title: draft.notes.trim() || `${draft.sellerName}发票费用`, amount: Number(draft.amount), category: draft.category, paymentMethod: '员工垫付', vendor: draft.sellerName.trim(), invoiceId: result.invoice.id, notes: '由发票自动关联' })
        } catch (expenseError) {
          toast.warning(`发票已保存，但自动关联费用失败：${expenseError instanceof Error ? expenseError.message : '请稍后在费用页补记'}`)
          onOpenChange(false)
          return
        }
      }
      const message = createExpense ? '发票与费用已保存' : '发票已保存'
      if (!processNextOrClose(message)) {
        toast.success(createExpense ? '发票与费用已保存到数据库并关联' : '发票已保存到数据库')
        onOpenChange(false)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存发票失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!loading) onOpenChange(value) }}>
      <DialogContent className={cn('max-h-[92dvh] overflow-y-auto', stage === 'review' ? 'sm:max-w-4xl' : 'sm:max-w-xl')} showCloseButton={!loading}>
        <DialogHeader>
          <DialogTitle className="font-display text-xl">{stage === 'upload' ? '添加一张发票' : '确认识别结果'}</DialogTitle>
          <DialogDescription>{stage === 'upload' ? '手机可直接拍照，电脑可拖入 PDF 或一次选择多张发票连续识别。' : batchInfo ? `批量识别第 ${batchInfo.current} / ${batchInfo.total} 张 · 核对无误后保存将自动进入下一张。` : '识别可能有误，请对照原票确认后再保存。'}</DialogDescription>
        </DialogHeader>

        {stage === 'upload' && <>
          <div onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={onDrop} className={cn('rounded-2xl border border-dashed border-[#b8c9be] bg-[#f7faf8] px-6 py-10 text-center transition-colors', dragging && 'border-primary bg-[#eaf3ed]')}>
            {loading ? <div className="py-4"><LoaderCircle className="mx-auto size-9 animate-spin text-primary" /><h3 className="mt-5 text-base font-semibold text-ink">{progress.message}</h3><div className="mx-auto mt-4 h-1.5 max-w-64 overflow-hidden rounded-full bg-[#dfe8e2]"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.min(progress.value, 100)}%` }} /></div><p className="mt-3 text-xs text-muted-foreground">{Math.round(progress.value)}% · 首次图片识别需要下载语言模型</p></div> : <>
              <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#e3eee7] text-primary"><UploadCloud className="size-7" strokeWidth={1.6} /></div>
              <h3 className="mt-5 text-base font-semibold text-ink">拍一张发票，或选择本地文件</h3>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">支持 PDF、OFD、XML、JPG、PNG、WebP、BMP，单个文件不超过 10 MB。超大手机原图会自动压缩后再上传；支持一次选多张依次识别。</p>
              <div className="mt-5 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button type="button" onClick={() => openPicker(true)} className="h-11 w-full rounded-lg px-5 sm:w-auto"><Camera />拍照识别发票</Button>
                <Button type="button" variant="outline" onClick={() => openPicker(false)} className="h-11 w-full rounded-lg bg-white px-5 sm:w-auto"><ScanText />选择并识别发票</Button>
              </div>
              <input ref={inputRef} type="file" multiple accept=".pdf,.ofd,.xml,.jpg,.jpeg,.png,.webp,.bmp,image/*" className="hidden" onChange={(event) => startBatch(Array.from(event.target.files ?? []))} />
            </>}
          </div>
          {error && <div role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800"><p>{error}</p>{queue.length > 0 && <Button type="button" variant="outline" onClick={skipCurrent} disabled={loading} className="mt-2 h-10 bg-white"><SkipForward />跳过此文件，继续下一张（剩 {queue.length} 张）</Button>}</div>}
          <div className="flex flex-col gap-3 rounded-xl bg-[#f5f7f6] p-4 text-xs leading-5 text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />识别解析在当前浏览器完成；确认保存后原始发票文件会上传到你自己部署的服务器存储，供有权限的同事核对。</span>
            <button type="button" onClick={manualEntry} disabled={loading} className="min-h-11 shrink-0 cursor-pointer rounded-lg px-3 text-sm font-medium text-primary hover:bg-accent disabled:opacity-50">手动录入</button>
          </div>
        </>}

        {stage === 'review' && <form onSubmit={submit} className="space-y-5">
          {draft.source !== '手工录入' && (missingFieldLabels.length === 0 ? (
            <div role="status" className="rounded-xl border border-[#c9dfd0] bg-[#eff7f2] px-4 py-3 text-sm text-[#1d563d]">已自动填入全部 {keyFieldChecks.length} 项关键信息（含税额与费用类别），你只需核对无误后确认保存。</div>
          ) : (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">已自动填入 {filledCount}/{keyFieldChecks.length} 项关键信息；以下字段未能自动确定，请核对补充：{missingFieldLabels.join('、')}。</div>
          ))}
          <div className="grid gap-5 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1.28fr)]">
            <div>
              {previewUrl ? <img src={previewUrl} alt="待确认的发票原始图片" className="max-h-72 w-full rounded-xl border border-border object-contain" /> : <div className="flex min-h-44 flex-col items-center justify-center rounded-xl border border-border bg-[#f5f7f6] p-6 text-center"><FileText className="size-9 text-primary/60" /><p className="mt-3 break-all text-sm font-medium text-ink">{draft.fileName || '手工录入发票'}</p><p className="mt-2 text-xs text-muted-foreground">{draft.source}</p></div>}
              <div className="mt-3 rounded-lg bg-[#edf5ef] px-3 py-2.5 text-xs leading-5 text-[#245540]"><span className="font-semibold">识别方式：</span>{draft.source}<br />OCR 结果不代表发票已经税务验真。</div>
              {draft.rawText && <button type="button" onClick={() => setShowRawText(!showRawText)} className="mt-2 flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-sm text-primary hover:bg-accent"><Image className="size-4" />{showRawText ? '收起识别原文' : '查看识别原文'}</button>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="发票号码"><Input required value={draft.number} onChange={(event) => setField('number', event.target.value.replace(/\D/g, '').slice(0, 20))} className="h-11 font-mono" placeholder="8 位或 20 位号码" /></Field>
              <Field label="发票代码（数电票可留空）"><Input value={draft.code} onChange={(event) => setField('code', event.target.value.replace(/\D/g, '').slice(0, 12))} className="h-11 font-mono" /></Field>
              <Field label="开票日期"><Input required type="date" value={draft.date} onChange={(event) => setField('date', event.target.value)} className="h-11" /></Field>
              <Field label="发票类型"><select value={draft.type} onChange={(event) => setField('type', event.target.value)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option>电子发票（普通发票）</option><option>电子发票（增值税专用发票）</option><option>航空运输电子客票行程单</option><option>铁路电子客票</option><option>出租车发票</option><option>其他发票</option></select></Field>
              <Field label="购买方名称"><Input required value={draft.buyerName} onChange={(event) => setField('buyerName', event.target.value)} className="h-11" /></Field>
              <Field label="发票方向"><select aria-label="发票方向" value={direction} onChange={(event) => setDirection(event.target.value as 'INBOUND' | 'OUTBOUND')} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="INBOUND">进项发票（收到供应商的票）</option><option value="OUTBOUND">销项发票（开给客户的票）</option></select></Field>
            <Field label="购买方税号"><Input value={draft.buyerTaxId} onChange={(event) => setField('buyerTaxId', event.target.value.toUpperCase())} className="h-11 font-mono" />{draft.buyerTaxId.trim().length >= 15 && (() => { const c = checkTaxIdDetailed(draft.buyerTaxId); return <span className={'mt-1 block text-xs font-normal ' + (c.ok ? 'text-emerald-700' : 'text-rose-700')}>{c.ok ? '✓ 税号校验位正确' : '⚠ ' + c.message}</span> })()}</Field>
              <Field label="销售方名称"><Input required value={draft.sellerName} onChange={(event) => setField('sellerName', event.target.value)} className="h-11" /></Field>
              <Field label="销售方税号"><Input value={draft.sellerTaxId} onChange={(event) => setField('sellerTaxId', event.target.value.toUpperCase())} className="h-11 font-mono" />{draft.sellerTaxId.trim().length >= 15 && (() => { const c = checkTaxIdDetailed(draft.sellerTaxId); return <span className={'mt-1 block text-xs font-normal ' + (c.ok ? 'text-emerald-700' : 'text-rose-700')}>{c.ok ? '✓ 税号校验位正确' : '⚠ ' + c.message}</span> })()}</Field>
              <Field label="价税合计（元）"><Input required type="number" min="0.01" step="0.01" value={draft.amount} onChange={(event) => setField('amount', event.target.value)} className="h-11 font-mono" /></Field>
              <Field label="税额（元）"><Input type="number" min="0" step="0.01" value={draft.taxAmount} onChange={(event) => setField('taxAmount', event.target.value)} className="h-11 font-mono" /></Field>
              <Field label="费用类别"><select value={draft.category} onChange={(event) => setField('category', event.target.value)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">{categories.map((category) => <option key={category}>{category}</option>)}</select></Field>
              <Field label="费用说明"><Input value={draft.notes} onChange={(event) => setField('notes', event.target.value)} className="h-11" placeholder="例如：客户拜访住宿" /></Field>
            </div>
          </div>
          {showRawText && <div><div className="mb-2 flex items-center justify-between"><span className="text-sm font-medium">识别原文（可粘贴发票文字后重新提取）</span><Button type="button" variant="outline" onClick={reparseRawText} className="h-10">重新提取字段</Button></div><textarea value={draft.rawText} onChange={(event) => setField('rawText', event.target.value)} rows={7} className="w-full resize-y rounded-lg border border-input bg-background p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring" /></div>}
          {duplicateInvoice && <div role="alert" className="rounded-xl border-2 border-rose-400 bg-rose-50 p-4 text-sm text-rose-900">
            <p className="flex items-center gap-2 font-semibold"><ShieldAlert className="size-5 shrink-0 text-rose-600" />重复发票拦截：该发票已录入系统，禁止重复提交</p>
            <p className="mt-2 text-xs leading-5 text-rose-800">发票号码 <span className="font-mono font-semibold">{duplicateInvoice.number}</span> 已存在记录：销售方「{duplicateInvoice.sellerName || '未填写'}」 · 开票日期 {duplicateInvoice.date} · 价税合计 {money(duplicateInvoice.amount)} · 上传人 {duplicateInvoice.creatorName || '未知'}。</p>
            <p className="mt-1 text-xs leading-5 text-rose-800">请勿重复入账或报销。如果原记录有误，请联系财务在「发票管理」中核对处理；如果是号码识别错误，请修改成正确的发票号码。</p>
          </div>}
          {(taxMismatch || nameMismatch) && <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {taxMismatch && <p>购买方税号与企业设置“{settings.taxId}”不一致，请检查是否识别错误或抬头开错。</p>}
            {nameMismatch && <p>购买方名称与企业设置“{settings.companyName}”不一致，请对照原票确认。</p>}
          </div>}
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
          <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-ink"><input type="checkbox" checked={createExpense} onChange={(event) => setCreateExpense(event.target.checked)} className="size-4 accent-[#176344]" /><span className="flex items-center gap-1.5"><Check className="size-4 text-primary" />同时新增一笔关联费用</span></label>
            <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={resetToUpload} disabled={submitting || loading} className="h-11">重新选择</Button>{queue.length > 0 && <Button type="button" variant="ghost" onClick={skipCurrent} disabled={submitting || loading} className="h-11"><SkipForward />跳过这张（剩 {queue.length} 张）</Button>}<Button type="submit" disabled={submitting || loading || Boolean(duplicateInvoice)} className="h-11 px-5">{submitting ? (selectedFile ? '正在上传原票并保存…' : '正在保存…') : duplicateInvoice ? '重复发票不可提交' : queue.length > 0 ? `保存并识别下一张（剩 ${queue.length}）` : '确认并保存'}</Button></div>
          </div>
        </form>}
      </DialogContent>
    </Dialog>
  )
}
