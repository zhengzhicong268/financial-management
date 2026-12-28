import type { InvoiceDraft, OcrResult } from '@/types'

export type OcrProgress = (message: string, progress: number) => void

const MAX_FILE_SIZE = 10 * 1024 * 1024

function cleanLine(value: string) {
  return value.replace(/[|:：]/g, '').trim().replace(/\s+/g, ' ')
}

function firstMatch(text: string, expressions: RegExp[]) {
  for (const expression of expressions) {
    const match = text.match(expression)
    if (match?.[1]) return cleanLine(match[1])
  }
  return ''
}

function moneyMatch(text: string, expressions: RegExp[]) {
  const value = firstMatch(text, expressions).replace(/[¥￥,\s]/g, '')
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed.toFixed(2) : ''
}

export function parseInvoiceText(text: string): Partial<InvoiceDraft> {
  const normalized = text.replace(/\r/g, '').replace(/[：]/g, ':')
  const compact = normalized.replace(/[ \t]/g, '')
  const number = firstMatch(compact, [/发票号码[:：]?\s*(\d{20}|\d{8})/i, /票据号码[:：]?\s*(\d{20}|\d{8})/i])
  const code = firstMatch(compact, [/发票代码[:：]?\s*(\d{10}|\d{12})/i])
  const rawDate = firstMatch(compact, [/开票日期[:：]?\s*(\d{4}年\d{1,2}月\d{1,2}日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/])
  const date = rawDate.replace(/[年月]/g, '-').replace(/日/g, '').replace(/[/.]/g, '-').split('-').map((part, index) => index ? part.padStart(2, '0') : part).join('-')

  const names = [...compact.matchAll(/名\s*称[:：]\s*([^\n]+)/g)].map((match) => cleanLine(match[1]))
  const taxIds = [...compact.matchAll(/(?:统一社会信用代码\/)?纳税人识别号[:：]\s*([0-9A-Z]{15,20})/gi)].map((match) => match[1].toUpperCase())
  const buyerName = firstMatch(compact, [/购买方(?:信息)?[\s\S]{0,100}?名\s*称[:：]\s*([^\n]+)/]) || names[0] || ''
  const sellerName = firstMatch(compact, [/销售方(?:信息)?[\s\S]{0,100}?名\s*称[:：]\s*([^\n]+)/]) || names[1] || ''
  const buyerTaxId = firstMatch(compact, [/购买方(?:信息)?[\s\S]{0,180}?(?:统一社会信用代码\/)?纳税人识别号[:：]\s*([0-9A-Z]{15,20})/i]) || taxIds[0] || ''
  const sellerTaxId = firstMatch(compact, [/销售方(?:信息)?[\s\S]{0,180}?(?:统一社会信用代码\/)?纳税人识别号[:：]\s*([0-9A-Z]{15,20})/i]) || taxIds[1] || ''

  let type = '其他发票'
  if (/航空运输电子客票/.test(compact)) type = '航空运输电子客票行程单'
  else if (/铁路电子客票/.test(compact)) type = '铁路电子客票'
  else if (/增值税专用发票/.test(compact)) type = '电子发票（增值税专用发票）'
  else if (/普通发票/.test(compact)) type = '电子发票（普通发票）'
  else if (/出租车/.test(compact)) type = '出租车发票'

  return {
    number,
    code,
    date,
    type,
    buyerName,
    buyerTaxId,
    sellerName,
    sellerTaxId,
    amount: moneyMatch(compact, [/价税合计[（(]小写[）)]?[^\d-]{0,16}[¥￥]?(-?[\d,]+\.\d{2})/, /价税合计[^\d-]{0,24}(-?[\d,]+\.\d{2})/, /价税合计[:：]?\s*[¥￥]?(-?[\d,]+\.\d{2})/, /合计[（(]小写[）)]?[^\d-]{0,16}[¥￥]?(-?[\d,]+\.\d{2})/]),
    taxAmount: moneyMatch(compact, [/合计税额[:：]?\s*[¥￥]?(-?[\d,]+\.\d{2})/, /税额合计[:：]?\s*[¥￥]?(-?[\d,]+\.\d{2})/]),
  }
}

async function extractPdf(file: File, onProgress: OcrProgress): Promise<{ text: string; scannedPage?: HTMLCanvasElement }> {
  onProgress('正在读取 PDF 文字层', 12)
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
  const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
  const texts: string[] = []
  for (let pageNumber = 1; pageNumber <= Math.min(document.numPages, 3); pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const content = await page.getTextContent()
    texts.push(content.items.map((item) => 'str' in item ? item.str : '').join('\n'))
  }
  const text = texts.join('\n')
  if (text.replace(/\s/g, '').length >= 60) return { text }
  onProgress('PDF 没有可用文字层，正在转换页面', 25)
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
  const labelMap: Record<string, string> = {
    fphm: '发票号码', fpdm: '发票代码', kprq: '开票日期', gmfmc: '购买方名称', gmfnsrsbh: '购买方纳税人识别号',
    xsfmc: '销售方名称', xsfnsrsbh: '销售方纳税人识别号', jshj: '价税合计', hjse: '合计税额', hjje: '合计金额',
  }
  const lines: string[] = []
  for (const [tag, label] of Object.entries(labelMap)) {
    const element = document.getElementsByTagName(tag)[0]
    if (element?.textContent) lines.push(`${label}：${element.textContent}`)
  }
  lines.push(document.documentElement.textContent || '')
  return lines.join('\n')
}

export async function extractInvoiceFile(file: File, onProgress: OcrProgress): Promise<OcrResult> {
  if (file.size === 0) throw new Error('文件为空，请重新选择')
  if (file.size > MAX_FILE_SIZE) throw new Error('单个文件不能超过 10 MB')
  const extension = file.name.split('.').pop()?.toLowerCase() || ''
  const supported = ['pdf', 'xml', 'jpg', 'jpeg', 'png', 'webp', 'bmp']
  if (!supported.includes(extension)) throw new Error('暂支持 PDF、XML、JPG、PNG、WebP 和 BMP 文件')

  if (extension === 'xml') {
    onProgress('正在解析数电票 XML', 45)
    return { text: xmlToText(await file.text()), source: 'XML解析' }
  }

  const source: OcrResult['source'] = '图片OCR'
  let input: File | HTMLCanvasElement = file
  let text = ''
  if (extension === 'pdf') {
    const result = await extractPdf(file, onProgress)
    if (result.text) return { text: result.text, source: 'PDF文字层' }
    if (!result.scannedPage) throw new Error('PDF 页面转换失败，请尝试上传清晰图片')
    input = result.scannedPage
  }

  onProgress('首次识别需加载中英文模型，请稍候', 30)
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker(['chi_sim', 'eng'], 1, {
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
