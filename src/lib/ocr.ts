import type { InvoiceDraft, OcrResult } from '@/types'

export type OcrProgress = (message: string, progress: number) => void

const MAX_FILE_SIZE = 10 * 1024 * 1024

export interface PdfTextItem {
  str: string
  x: number
  y: number
  w: number
}

// 发票左右侧栏常被拆成单个汉字的竖排文字，若不剔除会混入同一行公司名末尾。
const SIDEBAR_CHARS = new Set(['购', '买', '方', '信', '息', '销', '售', '备', '注'])

/**
 * 按 PDF 页面坐标重建视觉行：先按 Y（从上到下，容差 3.5pt）聚类，再按 X（从左到右）排列。
 * 解决 pdfjs 原始顺序中「标签与值分离」「左右两栏粘连」导致的解析失败。
 */
export function buildPdfSpatialText(items: PdfTextItem[]): string {
  const valid = items
    .filter((item) => item.str && item.str.trim().length > 0)
    .map((item) => ({ ...item, str: item.str.trim() }))
    .filter((item) => !(item.str.length === 1 && SIDEBAR_CHARS.has(item.str)))

  const tolerance = 3.5
  valid.sort((a, b) => (Math.abs(b.y - a.y) > tolerance ? b.y - a.y : a.x - b.x))

  const rows: { ySum: number; count: number; y: number; items: PdfTextItem[] }[] = []
  for (const item of valid) {
    const last = rows[rows.length - 1]
    if (!last || Math.abs(last.y - item.y) > tolerance) {
      rows.push({ y: item.y, ySum: item.y, count: 1, items: [item] })
    } else {
      last.items.push(item)
      last.ySum += item.y
      last.count += 1
      last.y = last.ySum / last.count
    }
  }

  return rows
    .map((row) => row.items.sort((a, b) => a.x - b.x).map((item) => item.str).join(' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

const FIELD_BOUNDARY_RE = /(?:购买方|销售方)?(?:信息)?\s*名称\s*[:：]|(?:统一社会信用代码(?:\s*[/／]\s*纳税人识别号)?|纳税人识别号)\s*[:：]|发票号码\s*[:：]|发票代码\s*[:：]|开票日期\s*[:：]|价税合计|项目名称|开户行|地\s*址\s*[:：]|电\s*话\s*[:：]|[（(]\s*小写\s*[）)]/g
const NAME_LABEL_RE = /(?:购买方(?:信息)?\s*|销售方(?:信息)?\s*)?名称\s*[:：]/g
const TAX_LABEL_RE = /(?:统一社会信用代码(?:\s*[/／]\s*纳税人识别号)?|纳税人识别号)\s*[:：]/g

function sliceUntilNextLabel(line: string, fromIndex: number): string {
  FIELD_BOUNDARY_RE.lastIndex = fromIndex
  const next = FIELD_BOUNDARY_RE.exec(line)
  const end = next ? next.index : line.length
  return line.slice(fromIndex, end).replace(/\s+/g, ' ').trim()
}

function parseMoneyValue(raw: string): number | null {
  const cleaned = raw.replace(/[¥￥,\s]/g, '')
  const value = Number.parseFloat(cleaned)
  return Number.isFinite(value) ? value : null
}

function toYuanString(value: number | null): string {
  return value === null ? '' : value.toFixed(2)
}

function formatDateParts(year: string, month: string, day: string): string {
  const y = Number(year), m = Number(month), d = Number(day)
  if (m < 1 || m > 12 || d < 1 || d > 31) return ''
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function collectNamesAndTaxes(lineText: string) {
  const names: string[] = []
  const taxes: { value: string; offset: number }[] = []
  let offset = 0

  for (const rawLine of lineText.split('\n')) {
    const line = rawLine.trim()
    if (line) {
      NAME_LABEL_RE.lastIndex = 0
      for (const match of line.matchAll(NAME_LABEL_RE)) {
        const contentStart = (match.index ?? 0) + match[0].length
        const value = sliceUntilNextLabel(line, contentStart)
          .replace(/^[\s:：]+|[\s:：]+$/g, '')
          .trim()
        if (value.length >= 4 && !/统一社会信用|纳税人识别号|发票号码|价税合计|税率/.test(value) && !names.includes(value)) {
          names.push(value)
        }
      }

      TAX_LABEL_RE.lastIndex = 0
      for (const match of line.matchAll(TAX_LABEL_RE)) {
        const contentStart = (match.index ?? 0) + match[0].length
        const rawValue = sliceUntilNextLabel(line, contentStart).replace(/[^0-9A-Za-z]/g, '').toUpperCase()
        if (/^([0-9A-Z]{15}|[0-9A-Z]{18}|[0-9A-Z]{20})$/.test(rawValue) && !taxes.some((t) => t.value === rawValue)) {
          taxes.push({ value: rawValue, offset: offset + (match.index ?? 0) })
        }
      }
    }
    offset += rawLine.length + 1
  }
  return { names, taxes }
}

export function parseInvoiceText(text: string): Partial<InvoiceDraft> {
  // NFKC 将康熙部首「⼦」归一为「子」、全角括号/数字转为半角，便于统一匹配。
  const normalized = text.replace(/\r/g, '').normalize('NFKC')
  const lineText = normalized.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
  // 名称保留原始全角括号（法定名称登记常用全角括号），数字/金额/标签匹配用 NFKC 文本。
  const rawLines = text.replace(/\r/g, '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
  // OCR 常把「名称：」与值断到相邻两行：将只有标签的行与下一非标签行合并
  const mergedRawLines: string[] = []
  for (let i = 0; i < rawLines.length; i++) {
    const current = rawLines[i]
    const next = rawLines[i + 1]
    if (next && /(?:名称|纳税人识别号)\s*[:：]$/.test(current) && !/^(?:名称|统一社会信用|纳税人识别号|发票|开票|价税)/.test(next)) {
      mergedRawLines.push(`${current} ${next}`)
      i += 1
    } else {
      mergedRawLines.push(current)
    }
  }
  const rawLineText = mergedRawLines.join('\n')
  const compact = lineText.replace(/\s/g, '')
  const lines = lineText.split('\n')

  const number = compact.match(/发票号码[:：]?(\d{20}|\d{8})/)?.[1] || compact.match(/票据号码[:：]?(\d{20}|\d{8})/)?.[1] || ''
  const code = compact.match(/发票代码[:：]?(\d{12}|\d{10})/)?.[1] || ''

  const dateMatchCn = compact.match(/开票日期[:：]?(\d{4})年(\d{1,2})月(\d{1,2})日/)
  const dateMatchIso = compact.match(/开票日期[:：]?(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  const date = dateMatchCn ? formatDateParts(dateMatchCn[1], dateMatchCn[2], dateMatchCn[3]) : dateMatchIso ? formatDateParts(dateMatchIso[1], dateMatchIso[2], dateMatchIso[3]) : ''

  // 名称与税号：优先购买方/销售方显式块，否则按票面阅读顺序（先买后销、先左后右）。
  const { names, taxes } = collectNamesAndTaxes(rawLineText)
  const explicitBuyerName = rawLineText.match(/购买方(?:信息)?\s*名称\s*[:：]\s*([^\n]+)/)?.[1]?.split(/销售方|统一社会信用/)[0]?.trim() || ''
  const explicitSellerName = rawLineText.match(/销售方(?:信息)?\s*名称\s*[:：]\s*([^\n]+)/)?.[1]?.split(/统一社会信用|纳税人识别号/)[0]?.trim() || ''

  const buyerName = (explicitBuyerName.length >= 4 && !explicitBuyerName.includes('：') ? explicitBuyerName : '') || names[0] || ''
  const sellerName = (explicitSellerName.length >= 4 && !explicitSellerName.includes('：') ? explicitSellerName : '') || (explicitBuyerName ? names.find((n) => n !== buyerName) || names[1] || '' : names[1] || '')

  // 兜底：标签外游离的 18 位统一社会信用代码（排除纯数字发票号码与身份证掩码）
  const knownTaxValues = taxes.map((t) => t.value)
  for (const m of compact.matchAll(/[0-9A-HJ-NP-RTUWXY]{2}\d{6}[0-9A-HJ-NP-RTUWXY]{10}/g)) {
    const value = m[0]
    if (!knownTaxValues.includes(value)) taxes.push({ value, offset: m.index ?? lineText.length })
  }
  let buyerTaxId = taxes[0]?.value || ''
  let sellerTaxId = taxes[1]?.value || ''
  if (taxes.length === 1) {
    const sellerHeaderPos = compact.indexOf('销售方')
    if (sellerHeaderPos >= 0) {
      const taxPosInCompact = compact.indexOf(taxes[0].value)
      if (taxPosInCompact > sellerHeaderPos) {
        buyerTaxId = ''
        sellerTaxId = taxes[0].value
      }
    }
  }

  let type = '其他发票'
  if (/航空运输电子客票/.test(compact)) type = '航空运输电子客票行程单'
  else if (/铁路电子客票/.test(compact)) type = '铁路电子客票'
  else if (/增值税专用发票/.test(compact)) type = '电子发票（增值税专用发票）'
  else if (/普通发票/.test(compact)) type = '电子发票（普通发票）'
  else if (/出租车/.test(compact)) type = '出租车发票'

  // 价税合计（小写）：优先定位「价税合计」行并取 (小写) 之后的金额
  let amount: number | null = null
  const totalIndex = lines.findIndex((line) => line.includes('价税合计') || /^[（(]\s*小写\s*[）)]/.test(line))
  if (totalIndex >= 0) {
    const scope = `${lines[totalIndex]}\n${lines[totalIndex + 1] || ''}`
    const smallMarker = scope.search(/[（(]\s*小写\s*[）)]/)
    const afterSmall = smallMarker >= 0 ? scope.slice(smallMarker).replace(/^.*?[）)]/, '') : ''
    amount = parseMoneyValue(afterSmall.match(/[¥￥]\s*(-?[\d,]+\.\d{1,2})/)?.[1] || afterSmall.match(/^\s*(-?[\d,]+\.\d{1,2})/)?.[1] || '')
    if (amount === null) {
      const yenValues = [...lines[totalIndex].matchAll(/[¥￥]\s*(-?[\d,]+\.\d{1,2})/g)].map((m) => parseMoneyValue(m[1])).filter((v): v is number => v !== null)
      if (yenValues.length) amount = yenValues[yenValues.length - 1]
    }
  }
  if (amount === null) {
    amount = parseMoneyValue(compact.match(/价税合计[（(]小写[）)]?[^\d-]{0,12}(-?[\d,]+\.\d{1,2})/)?.[1] || '') ?? parseMoneyValue(compact.match(/[（(]小写[）)][^\d-]{0,8}(-?[\d,]+\.\d{1,2})/)?.[1] || '') ?? parseMoneyValue(compact.match(/价税合计[^\d-]{0,30}(-?[\d,]+\.\d{1,2})/)?.[1] || '')
  }

  // 合计行（不含税金额 + 税额）：标准发票右侧两列 ¥金额 ¥税额
  let netAmount: number | null = null
  let taxAmount: number | null = null
  const totalRow = lines.find((line) => /^合\s*计(?![税价])/.test(line.trim()))
  if (totalRow) {
    const values = [...totalRow.matchAll(/[¥￥]\s*(-?[\d,]+\.\d{1,2})/g)].map((m) => parseMoneyValue(m[1])).filter((v): v is number => v !== null)
    if (values.length >= 2) {
      netAmount = values[values.length - 2]
      taxAmount = values[values.length - 1]
    } else if (values.length === 1 && amount !== null && Math.abs(values[0] + (amount - values[0]) - amount) < 0.01 && values[0] < amount) {
      netAmount = values[0]
      taxAmount = Number((amount - values[0]).toFixed(2))
    }
  }
  if (taxAmount === null) {
    taxAmount = parseMoneyValue(compact.match(/(?:合计税额|税额合计)[:：]?[¥￥]?(-?[\d,]+\.\d{1,2})/)?.[1] || '')
  }
  // 交叉验算：不含税金额 + 税额 = 价税合计（容差 2 分）；若合计行税额与总额矛盾，用差值兜底
  if (amount !== null && netAmount !== null && taxAmount !== null && Math.abs(netAmount + taxAmount - amount) > 0.05) {
    const diff = Number((amount - netAmount).toFixed(2))
    if (diff >= 0) taxAmount = diff
  }
  if (amount === null && netAmount !== null && taxAmount !== null) {
    amount = Number((netAmount + taxAmount).toFixed(2))
  }

  const isTransport = /客运服务|交通运输|旅客运输|打车|出租车|机票|航空运输|铁路电子客票/.test(compact)
  const itemName = lineText.match(/\*[^*\n]+\*([^\s*]+)/)?.[1] || ''

  return {
    number,
    code,
    date,
    type,
    buyerName,
    buyerTaxId,
    sellerName,
    sellerTaxId,
    amount: toYuanString(amount),
    taxAmount: toYuanString(taxAmount),
    ...(isTransport ? { category: '差旅交通' } : {}),
    ...(itemName ? { notes: itemName } : {}),
  }
}

let cachedPdfWorkerSrc: string | null = null

/**
 * 默认使用构建产物内的本地 pdf.worker（局域网/离线部署零外部依赖）。
 * 当配置了构建环境变量 VITE_PDF_WORKER_CDN（例如低带宽公网免费隧道，单响应限速截断无法传完 1.27MB Worker）时，
 * 浏览器直接从 CDN 拉取 Worker 代码并转为同源 Blob URL 加载，避开跨域模块 Worker 限制与隧道大文件限速；失败自动回退本地 Worker。
 */
async function resolvePdfWorkerSrc(): Promise<string> {
  const localWorkerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
  const cdnUrl = String(import.meta.env.VITE_PDF_WORKER_CDN || '').trim()
  if (!cdnUrl) return localWorkerSrc
  if (cachedPdfWorkerSrc) return cachedPdfWorkerSrc
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    const res = await fetch(cdnUrl, { signal: controller.signal, mode: 'cors' })
    clearTimeout(timer)
    if (!res.ok) throw new Error(`CDN HTTP ${res.status}`)
    const code = await res.text()
    if (!code.includes('pdfjs')) throw new Error('CDN 返回内容非 pdf.worker')
    const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    cachedPdfWorkerSrc = blobUrl
    return blobUrl
  } catch {
    return localWorkerSrc
  }
}

async function extractPdf(file: File, onProgress: OcrProgress): Promise<{ text: string; scannedPage?: HTMLCanvasElement }> {
  onProgress('正在读取 PDF 文字层', 12)
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = await resolvePdfWorkerSrc()

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const document = await pdfjs.getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: `${origin}/pdfjs-cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${origin}/pdfjs-standard-fonts/`,
  }).promise

  const texts: string[] = []
  for (let pageNumber = 1; pageNumber <= Math.min(document.numPages, 3); pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const content = await page.getTextContent()
    const items: PdfTextItem[] = []
    for (const item of content.items) {
      if ('str' in item && typeof item.str === 'string' && item.str.trim()) {
        items.push({ str: item.str, x: item.transform[4], y: item.transform[5], w: item.width || 0 })
      }
    }
    texts.push(buildPdfSpatialText(items))
  }
  const text = texts.join('\n')
  const compact = text.replace(/\s/g, '')
  // 质量门：文字层必须包含发票号码和票面货币金额，否则自动回退到页面渲染 + OCR，避免给用户空表单。
  const hasNumber = /发票号码[:：]?\d{8}(\d{12})?/.test(compact) || /\d{20}/.test(compact)
  const hasAmount = /[¥￥]\s*-?\d+\.\d{2}/.test(text) || /价税合计/.test(compact)
  if (hasNumber && hasAmount) return { text }

  onProgress('文字层关键字段不完整，正在转换为图像识别', 25)
  const page = await document.getPage(1)
  const viewport = page.getViewport({ scale: 2 })
  const canvas = window.document.createElement('canvas')
  canvas.width = Math.min(viewport.width, 2400)
  canvas.height = Math.min(viewport.height, 3200)
  const context = canvas.getContext('2d')
  if (!context) return { text: '' }
  const adjustedViewport = page.getViewport({ scale: Math.min(2, canvas.width / viewport.width, canvas.height / viewport.height) })
  await page.render({ canvasContext: context, viewport: adjustedViewport, canvas }).promise
  return { text: '', scannedPage: canvas }
}

function xmlToText(xml: string) {
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  if (document.querySelector('parsererror')) throw new Error('XML 文件格式无法解析')
  // 兼容小写标签、PascalCase 标签及带命名空间前缀的真实数电票 XML
  const byLocalTag = new Map<string, string>()
  for (const el of Array.from(document.getElementsByTagName('*'))) {
    const key = (el.localName || el.tagName.split(':').pop() || '').toLowerCase()
    const value = (el.textContent || '').trim()
    if (value && !byLocalTag.has(key)) byLocalTag.set(key, value)
  }
  const pick = (keys: string[]) => keys.map((k) => byLocalTag.get(k.toLowerCase())).find(Boolean) || ''
  const labelMap: [string, string[]][] = [
    ['发票号码', ['fphm', 'invoiceNumber', 'invoiceNo']],
    ['发票代码', ['fpdm', 'invoiceCode']],
    ['开票日期', ['kprq', 'invoiceDate', 'issueDate']],
    ['购买方名称', ['gmfmc', 'buyerName', 'buyername']],
    ['购买方税号', ['gmfnsrsbh', 'buyerTaxId', 'buyerTaxpayerId']],
    ['销售方名称', ['xsfmc', 'sellerName']],
    ['销售方税号', ['xsfnsrsbh', 'sellerTaxId', 'sellerTaxpayerId']],
    ['价税合计', ['jshj', 'totalTaxIncludedAmount', 'priceTaxTotal']],
    ['合计税额', ['hjse', 'totalTaxAmount']],
    ['合计金额', ['hjje', 'totalAmountExcludingTax']],
    ['发票类型', ['fppz', 'invoiceType']],
  ]
  const lines: string[] = []
  for (const [label, tags] of labelMap) {
    const value = pick(tags)
    if (value) {
      if (label === '购买方名称' || label === '销售方名称') lines.push(`名称：${value}`)
      else if (label === '购买方税号' || label === '销售方税号') lines.push(`统一社会信用代码/纳税人识别号：${value}`)
      else lines.push(`${label}：${value}`)
    }
  }
  lines.push(document.documentElement.textContent || '')
  return lines.join('\n')
}

export async function extractInvoiceFile(file: File, onProgress: OcrProgress): Promise<OcrResult> {
  if (file.size === 0) throw new Error('文件为空，请重新选择')
  if (file.size > MAX_FILE_SIZE) throw new Error('单个文件不能超过 10 MB')
  const extension = file.name.split('.').pop()?.toLowerCase() || ''
  const supported = ['pdf', 'xml', 'ofd', 'jpg', 'jpeg', 'png', 'webp', 'bmp']
  if (!supported.includes(extension)) throw new Error('暂支持 PDF、OFD、XML、JPG、PNG、WebP 和 BMP 文件')

  if (extension === 'ofd') {
    onProgress('正在解包 OFD 电子发票并读取版面文字', 45)
    const { extractOfdTextFromBuffer } = await import('./ofd')
    const text = extractOfdTextFromBuffer(await file.arrayBuffer())
    onProgress('OFD 文字提取完成，正在解析字段', 100)
    return { text, source: 'OFD版面解析' }
  }

  if (extension === 'xml') {
    onProgress('正在解析数电票 XML', 45)
    return { text: xmlToText(await file.text()), source: 'XML解析' }
  }

  const source: OcrResult['source'] = '图片OCR'
  let input: File | HTMLCanvasElement = file
  let text = ''
  if (extension === 'pdf') {
    const result = await extractPdf(file, onProgress)
    if (result.text) {
      onProgress('文字层提取完成，正在解析字段', 100)
      return { text: result.text, source: 'PDF文字层' }
    }
    if (!result.scannedPage) throw new Error('PDF 页面转换失败，请尝试上传清晰图片')
    input = result.scannedPage
  }

  onProgress('首次识别需加载中英文模型，请稍候', 30)
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker(['chi_sim', 'eng'], 1, {
    langPath: 'https://tessdata.projectnaptha.com/4.0.0_fast',
    logger: (message) => {
      if (message.status === 'recognizing text') onProgress('正在识别发票文字', 35 + message.progress * 60)
      else if (message.status.includes('loading')) onProgress('正在加载识别模型', 30 + message.progress * 15)
    },
  })
  try {
    const result = await worker.recognize(input)
    text = result.data.text
    onProgress('识别完成，正在提取字段', 100)
    if (!text.trim()) throw new Error('没有识别到文字，请换一张更清晰的发票')
    return { text, source }
  } finally {
    await worker.terminate()
  }
}

export function emptyInvoiceDraft(settings?: { companyName: string; taxId: string }): InvoiceDraft {
  return {
    number: '', code: '', date: new Date().toISOString().slice(0, 10), type: '电子发票（普通发票）',
    buyerName: settings?.companyName || '', buyerTaxId: settings?.taxId || '', sellerName: '', sellerTaxId: '',
    amount: '', taxAmount: '', category: '其他', fileName: '', notes: '', rawText: '', source: '手工录入',
  }
}
