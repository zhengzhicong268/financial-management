import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, FileText, Layers, Plus, ScanLine, ShieldCheck, Trash2, Wrench, X } from 'lucide-react'
import { toast } from 'sonner'
import { PDFDocument, degrees } from 'pdf-lib'
import { Field, PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { amountToChinese, checkIdCardNumber, checkInvoiceNumberFormat } from '@/lib/finance-tools'
import { checkTaxIdDetailed } from '@/lib/tax-id'
import { loadImageFromFile, processReceiptCanvas, type ProcessedReceipt } from '@/lib/image-scan'
import { parsePageRanges } from '@/lib/pdf-tools'
import { saveBlobAsFile } from '@/lib/api'

interface PhotoItem { id: string; name: string; image: HTMLImageElement }
interface PriceRow { id: string; price: string; qty: string }

const MM_TO_PT = 72 / 25.4

export default function Tools() {
  // ---------- 拍照合并 PDF ----------
  const [photos, setPhotos] = useState<PhotoItem[]>([])
  const [autoRectify, setAutoRectify] = useState(true)
  const [a4Mode, setA4Mode] = useState(false)
  const [marginMm, setMarginMm] = useState(8)
  const [mergingImages, setMergingImages] = useState(false)
  const photoInputRef = useRef<HTMLInputElement>(null)

  const processedPhotos = useMemo(() => {
    return photos.map((item) => {
      try {
        const res: ProcessedReceipt = processReceiptCanvas(item.image, autoRectify)
        return { ...item, canvas: res.canvas, preview: res.canvas.toDataURL('image/jpeg', 0.82), rectified: res.rectified }
      } catch {
        return { ...item, canvas: null, preview: item.image.src, rectified: false }
      }
    })
  }, [photos, autoRectify])
  const rectifiedCount = processedPhotos.filter((p) => p.rectified).length

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return
    const list = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 40 - photos.length)
    if (!list.length) return toast.error('请选择 JPG、PNG 等图片文件（最多 40 张）')
    const added: PhotoItem[] = []
    for (const file of list) {
      try {
        const image = await loadImageFromFile(file)
        added.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: file.name, image })
      } catch {
        toast.error(`${file.name} 加载失败，已跳过`)
      }
    }
    setPhotos((cur) => [...cur, ...added])
    if (photoInputRef.current) photoInputRef.current.value = ''
  }

  const movePhoto = (index: number, dir: -1 | 1) => {
    const next = index + dir
    if (next < 0 || next >= photos.length) return
    setPhotos((cur) => {
      const copy = [...cur]
      ;[copy[index], copy[next]] = [copy[next], copy[index]]
      return copy
    })
  }

  const exportPhotosPdf = async () => {
    const items = processedPhotos.filter((p): p is typeof p & { canvas: HTMLCanvasElement } => Boolean(p.canvas))
    if (!items.length) return toast.error('请先添加照片')
    setMergingImages(true)
    try {
      const doc = await PDFDocument.create()
      const margin = Math.max(0, Math.min(40, Number(marginMm) || 0)) * MM_TO_PT
      for (const item of items) {
        const dataUrl = item.canvas.toDataURL('image/jpeg', 0.92)
        const img = await doc.embedJpg(dataUrl)
        const pageW = a4Mode ? 595.28 : img.width + margin * 2
        const pageH = a4Mode ? 841.89 : img.height + margin * 2
        const page = doc.addPage([pageW, pageH])
        const boxW = pageW - margin * 2, boxH = pageH - margin * 2
        const scale = Math.min(boxW / img.width, boxH / img.height)
        const drawW = img.width * scale, drawH = img.height * scale
        page.drawImage(img, { x: (pageW - drawW) / 2, y: (pageH - drawH) / 2, width: drawW, height: drawH })
      }
      const bytes = await doc.save()
      saveBlobAsFile(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }), `票据整理_${items.length}页_${new Date().toISOString().slice(0, 10)}.pdf`)
      toast.success(`已生成 ${items.length} 页 PDF（全部在浏览器本地完成，未上传服务器）`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF 生成失败')
    } finally {
      setMergingImages(false)
    }
  }

  // ---------- PDF 工具箱 ----------
  const [mergeFiles, setMergeFiles] = useState<File[]>([])
  const [mergingPdf, setMergingPdf] = useState(false)
  const [singlePdf, setSinglePdf] = useState<File | null>(null)
  const [pageSpec, setPageSpec] = useState('1-1')
  const [rotateDeg, setRotateDeg] = useState(90)
  const [workingPdf, setWorkingPdf] = useState(false)

  const mergePdfs = async () => {
    if (mergeFiles.length < 2) return toast.error('请至少选择 2 个 PDF 文件进行合并')
    setMergingPdf(true)
    try {
      const out = await PDFDocument.create()
      for (const file of mergeFiles) {
        const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true })
        const pages = await out.copyPages(src, src.getPageIndices())
        pages.forEach((p) => out.addPage(p))
      }
      const bytes = await out.save()
      saveBlobAsFile(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }), `合并票据_${out.getPageCount()}页.pdf`)
      toast.success(`已合并 ${mergeFiles.length} 个 PDF（共 ${out.getPageCount()} 页）`)
    } catch {
      toast.error('PDF 合并失败：文件可能损坏或带加密密码')
    } finally {
      setMergingPdf(false)
    }
  }

  const processSinglePdf = async (mode: 'extract' | 'rotate') => {
    if (!singlePdf) return toast.error('请先选择一个 PDF 文件')
    setWorkingPdf(true)
    try {
      const doc = await PDFDocument.load(await singlePdf.arrayBuffer(), { ignoreEncryption: true })
      const indices = parsePageRanges(pageSpec, doc.getPageCount())
      let outDoc: PDFDocument
      if (mode === 'extract') {
        outDoc = await PDFDocument.create()
        const copied = await outDoc.copyPages(doc, indices)
        copied.forEach((p) => outDoc.addPage(p))
      } else {
        for (const idx of indices) {
          const page = doc.getPage(idx)
          page.setRotation(degrees((page.getRotation().angle + rotateDeg) % 360))
        }
        outDoc = doc
      }
      const bytes = await outDoc.save()
      saveBlobAsFile(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }), `${mode === 'extract' ? '提取页面' : '旋转页面'}_${singlePdf.name}`)
      toast.success(mode === 'extract' ? `已提取 ${indices.length} 页生成新 PDF` : `已旋转 ${indices.length} 页并另存新 PDF`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF 处理失败，文件可能带密码保护')
    } finally {
      setWorkingPdf(false)
    }
  }

  // ---------- 号码校验与金额大写 ----------
  const [taxInput, setTaxInput] = useState('')
  const [invInput, setInvInput] = useState('')
  const [idInput, setIdInput] = useState('')
  const taxCheck = taxInput.trim() ? checkTaxIdDetailed(taxInput) : null
  const invCheck = invInput.trim() ? checkInvoiceNumberFormat(invInput) : null
  const idCheck = idInput.trim() ? checkIdCardNumber(idInput) : null

  const [priceRows, setPriceRows] = useState<PriceRow[]>([{ id: 'r1', price: '', qty: '1' }])
  const subtotals = priceRows.map((r) => {
    const p = Number(r.price), q = Number(r.qty || '1')
    return r.price.trim() && Number.isFinite(p) && Number.isFinite(q) ? Math.round(p * q * 100) / 100 : 0
  })
  const grandTotal = Math.round(subtotals.reduce((s, v) => s + v, 0) * 100) / 100
  const chineseTotal = amountToChinese(grandTotal)

  const copyChinese = async () => {
    if (!chineseTotal) return
    try {
      await navigator.clipboard.writeText(chineseTotal)
      toast.success('中文大写金额已复制')
    } catch {
      toast.info(chineseTotal)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="票据工具" description="照片扫描裁正拼接 PDF、PDF 合并拆分旋转与号码大写校验，全部在本机浏览器内处理，文件不上传服务器。" />

      <div className="grid gap-6 xl:grid-cols-2">
        <section aria-label="拍照票据合并 PDF" className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><ScanLine className="size-5" /></span>
            <div><h2 className="font-display text-lg font-semibold text-ink">拍照票据整理成 PDF</h2><p className="mt-1 text-xs text-muted-foreground">把纸质发票/车票拍成照片，自动裁掉桌面背景并拉正，多张合成一份 PDF</p></div>
          </div>

          <label className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-white px-4 py-6 text-center hover:border-primary/50">
            <Plus className="size-6 text-primary" />
            <span className="mt-2 text-sm font-medium text-ink">点击添加票据照片（可多选，最多 40 张）</span>
            <span className="mt-1 text-xs text-muted-foreground">建议深色桌面拍照，票据边缘与背景对比越明显，自动裁正越准确</span>
            <input ref={photoInputRef} type="file" accept="image/*" multiple aria-label="添加票据照片" className="sr-only" onChange={(e) => void addPhotos(e.target.files)} />
          </label>

          {photos.length > 0 && <>
            <div className="mt-4 space-y-2.5 rounded-xl bg-[#f5f7f6] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3"><span>启用自动识别边缘与透视裁正</span><Switch aria-label="启用自动透视裁正" checked={autoRectify} onCheckedChange={setAutoRectify} /></div>
              <div className="flex flex-wrap items-center justify-between gap-3"><span>统一按 A4 竖版白边居中（关闭则按票据原比例一页一图）</span><Switch aria-label="统一 A4 纸张输出" checked={a4Mode} onCheckedChange={setA4Mode} /></div>
              {a4Mode && <div className="flex items-center gap-2">页边距（毫米）<Input aria-label="A4 页边距毫米" type="number" min="0" max="40" value={marginMm} onChange={(e) => setMarginMm(Number(e.target.value))} className="h-8 w-24 bg-white" /></div>}
              <p className="text-muted-foreground">已选中 {photos.length} 张，其中 {rectifiedCount} 张成功检测到边缘并拉正（其余自动保留原图）。可拖动卡片或点箭头调整页序。</p>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {processedPhotos.map((item, idx) => (
                <div key={item.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', String(idx))} onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
                  const from = Number(e.dataTransfer.getData('text/plain'))
                  if (!Number.isInteger(from) || from === idx) return
                  setPhotos((cur) => { const copy = [...cur]; const [moved] = copy.splice(from, 1); copy.splice(idx, 0, moved); return copy })
                }} className="group relative overflow-hidden rounded-xl border border-border bg-white p-2">
                  <div className="flex h-28 items-center justify-center overflow-hidden rounded-lg bg-[#eef2f0]"><img src={item.preview} alt={`第 ${idx + 1} 页预览`} className="max-h-28 w-auto object-contain" /></div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>第 {idx + 1} 页{item.rectified && <span className="ml-1 text-primary">· 已裁正</span>}</span>
                    <span className="flex items-center">
                      <button type="button" aria-label={`第 ${idx + 1} 张上移`} disabled={idx === 0} onClick={() => movePhoto(idx, -1)} className="p-1 hover:text-primary disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
                      <button type="button" aria-label={`第 ${idx + 1} 张下移`} disabled={idx === photos.length - 1} onClick={() => movePhoto(idx, 1)} className="p-1 hover:text-primary disabled:opacity-30"><ArrowDown className="size-3.5" /></button>
                      <button type="button" aria-label={`删除第 ${idx + 1} 张照片`} onClick={() => setPhotos((cur) => cur.filter((p) => p.id !== item.id))} className="p-1 text-rose-600 hover:bg-rose-50 rounded"><Trash2 className="size-3.5" /></button>
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" onClick={() => void exportPhotosPdf()} disabled={mergingImages} className="h-11"><FileText />{mergingImages ? '正在合成 PDF…' : `合成并下载 PDF（${photos.length} 页）`}</Button>
              <Button type="button" variant="ghost" onClick={() => setPhotos([])} className="h-11">清空照片</Button>
            </div>
          </>}
        </section>

        <section aria-label="PDF 工具箱" className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Layers className="size-5" /></span>
            <div><h2 className="font-display text-lg font-semibold text-ink">PDF 合并 / 提取 / 旋转</h2><p className="mt-1 text-xs text-muted-foreground">处理已下载的电子发票 PDF，合并多期票据或只提取需要的几页</p></div>
          </div>

          <div className="mt-5 space-y-4 rounded-xl border border-border bg-white p-4">
            <h3 className="text-sm font-semibold text-ink">1. 合并多个 PDF</h3>
            <input type="file" accept="application/pdf,.pdf" multiple aria-label="选择要合并的 PDF" onChange={(e) => setMergeFiles(Array.from(e.target.files || []))} className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-[#e5efe8] file:px-3 file:py-2 file:text-xs file:font-medium file:text-primary" />
            {mergeFiles.length > 0 && <ul className="space-y-1 text-xs text-muted-foreground">{mergeFiles.map((f, i) => <li key={`${f.name}-${i}`} className="flex items-center justify-between rounded bg-[#f7f9f8] px-2.5 py-1.5"><span className="truncate">{i + 1}. {f.name}</span><span className="ml-2 flex shrink-0 gap-1"><button type="button" aria-label={`PDF ${i + 1} 上移`} disabled={i === 0} onClick={() => setMergeFiles((cur) => { const c = [...cur]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; return c })} className="px-1 hover:text-primary disabled:opacity-30"><ArrowUp className="size-3.5" /></button><button type="button" aria-label={`PDF ${i + 1} 下移`} disabled={i === mergeFiles.length - 1} onClick={() => setMergeFiles((cur) => { const c = [...cur]; [c[i + 1], c[i]] = [c[i], c[i + 1]]; return c })} className="px-1 hover:text-primary disabled:opacity-30"><ArrowDown className="size-3.5" /></button><button type="button" aria-label={`移除 PDF ${i + 1}`} onClick={() => setMergeFiles((cur) => cur.filter((_, idx) => idx !== i))} className="px-1 text-rose-600"><X className="size-3.5" /></button></span></li>)}</ul>}
            <Button type="button" variant="outline" disabled={mergeFiles.length < 2 || mergingPdf} onClick={() => void mergePdfs()} className="h-10 w-full">{mergingPdf ? '正在合并…' : `合并 ${mergeFiles.length} 个 PDF`}</Button>
          </div>

          <div className="mt-4 space-y-3 rounded-xl border border-border bg-white p-4">
            <h3 className="text-sm font-semibold text-ink">2. 提取页码 / 旋转指定页</h3>
            <input type="file" accept="application/pdf,.pdf" aria-label="选择要处理的 PDF" onChange={(e) => { const f = e.target.files?.[0] || null; setSinglePdf(f); setPageSpec('') }} className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-[#e5efe8] file:px-3 file:py-2 file:text-xs file:font-medium file:text-primary" />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="页码范围" hint="留空表示全部页，例如 1-3,5"><Input aria-label="PDF 页码范围" value={pageSpec} onChange={(e) => setPageSpec(e.target.value)} placeholder="例如：1-2" className="h-10 bg-white" /></Field>
              <Field label="旋转角度"><select aria-label="PDF 旋转角度" value={rotateDeg} onChange={(e) => setRotateDeg(Number(e.target.value))} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value={90}>顺时针 90°</option><option value={180}>旋转 180°</option><option value={270}>逆时针 90°</option></select></Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={!singlePdf || workingPdf} onClick={() => void processSinglePdf('extract')} className="h-10 flex-1">提取页码下载</Button>
              <Button type="button" variant="outline" disabled={!singlePdf || workingPdf} onClick={() => void processSinglePdf('rotate')} className="h-10 flex-1">旋转所选页下载</Button>
            </div>
          </div>
        </section>

        <section aria-label="号码格式校验" className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><ShieldCheck className="size-5" /></span>
            <div><h2 className="font-display text-lg font-semibold text-ink">号码格式与校验位核对</h2><p className="mt-1 text-xs text-muted-foreground">提前发现抄错的税号或号码位数（格式校验不等于税务验真）</p></div>
          </div>
          <div className="mt-5 space-y-4">
            {[
              { label: '统一社会信用代码 / 税号', aria: '待校验税号', value: taxInput, set: setTaxInput, res: taxCheck, placeholder: '18 位统一社会信用代码（自动核对国标第 18 位校验码）' },
              { label: '发票号码', aria: '待校验发票号码', value: invInput, set: setInvInput, res: invCheck, placeholder: '数电发票 20 位数字，传统发票 8 位数字' },
              { label: '身份证号', aria: '待校验身份证号', value: idInput, set: setIdInput, res: idCheck, placeholder: '18 位身份证号（本地核对出生日期与末位校验码，不上传）' },
            ].map((row) => (
              <div key={row.aria}>
                <Field label={row.label}><Input aria-label={row.aria} value={row.value} onChange={(e) => row.set(row.aria.includes('税号') || row.aria.includes('身份证') ? e.target.value.toUpperCase() : e.target.value)} placeholder={row.placeholder} className="h-11 bg-white font-mono" /></Field>
                {row.res && <p className={`mt-2 flex items-start gap-1.5 text-xs leading-5 ${row.res.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{row.res.ok ? <Check className="mt-0.5 size-3.5 shrink-0" /> : <X className="mt-0.5 size-3.5 shrink-0" />}{row.res.message}</p>}
              </div>
            ))}
          </div>
        </section>

        <section aria-label="金额转中文大写" className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Wrench className="size-5" /></span>
            <div><h2 className="font-display text-lg font-semibold text-ink">单价 × 数量转中文大写</h2><p className="mt-1 text-xs text-muted-foreground">写借款单、收据或报销说明时直接复制标准大写金额</p></div>
          </div>
          <div className="mt-5 space-y-2.5">
            {priceRows.map((row, idx) => (
              <div key={row.id} className="flex items-center gap-2">
                <Input aria-label={`第 ${idx + 1} 行单价`} type="number" step="0.01" placeholder="单价（元）" value={row.price} onChange={(e) => setPriceRows((cur) => cur.map((r) => r.id === row.id ? { ...r, price: e.target.value } : r))} className="h-10 bg-white font-mono" />
                <span className="text-xs text-muted-foreground">×</span>
                <Input aria-label={`第 ${idx + 1} 行数量`} type="number" step="any" placeholder="数量" value={row.qty} onChange={(e) => setPriceRows((cur) => cur.map((r) => r.id === row.id ? { ...r, qty: e.target.value } : r))} className="h-10 bg-white font-mono sm:w-24" />
                <span className="min-w-24 text-right font-mono text-sm text-ink">{subtotals[idx].toFixed(2)}</span>
                <button type="button" aria-label={`删除第 ${idx + 1} 行明细`} disabled={priceRows.length === 1} onClick={() => setPriceRows((cur) => cur.filter((r) => r.id !== row.id))} className="p-1.5 text-muted-foreground hover:text-rose-600 disabled:opacity-30"><Trash2 className="size-4" /></button>
              </div>
            ))}
          </div>
          <div className="mt-3"><Button type="button" variant="outline" size="sm" onClick={() => setPriceRows((cur) => [...cur, { id: `${Date.now()}`, price: '', qty: '1' }])}><Plus />添加一行</Button></div>
          <div className="mt-4 rounded-xl bg-[#f3f7f4] p-4">
            <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">小计合计（元）</span><strong className="font-mono text-lg text-primary">{grandTotal.toFixed(2)}</strong></div>
            <div className="mt-2 text-xs text-muted-foreground">中文大写</div>
            <div data-testid="chinese-amount" className="mt-1 text-lg font-semibold text-ink">{chineseTotal || '—'}</div>
          </div>
          <div className="mt-3"><Button type="button" variant="outline" onClick={() => void copyChinese()} className="h-10"><Copy />复制中文大写</Button></div>
        </section>
      </div>
    </div>
  )
}
