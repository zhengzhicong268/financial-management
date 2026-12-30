import { unzipSync } from 'fflate'

interface PositionedText {
  x: number
  y: number
  text: string
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCodePoint(Number(num)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

function readAttr(openTag: string, attr: string): string {
  const m = new RegExp(`${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(openTag)
  return m ? m[1] ?? m[2] ?? '' : ''
}

function extractTagValues(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'gi')
  const out: string[] = []
  for (const m of xml.matchAll(re)) {
    const text = decodeXmlEntities(m[1].replace(/<[^>]+>/g, ''))
    if (text) out.push(text)
  }
  return out
}

export function parseOfdContentXmlToLines(xml: string): string[] {
  const objects: PositionedText[] = []
  const objRe = /<(?:[\w-]+:)?TextObject\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?TextObject>/gi
  for (const m of xml.matchAll(objRe)) {
    const text = extractTagValues(m[1], 'TextCode').join('')
    if (!text) continue
    const openTag = /^<[^>]+>/.exec(m[0])?.[0] || ''
    const x = Number.parseFloat(readAttr(openTag, 'X') || '0')
    const y = Number.parseFloat(readAttr(openTag, 'Y') || '0')
    objects.push({ x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0, text })
  }

  if (objects.length === 0) {
    return extractTagValues(xml, 'TextCode')
  }

  objects.sort((a, b) => (Math.abs(a.y - b.y) > 2.5 ? a.y - b.y : a.x - b.x))
  const rows: { y: number; items: PositionedText[] }[] = []
  for (const item of objects) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(item.y - last.y) <= 2.5) {
      last.items.push(item)
    } else {
      rows.push({ y: item.y, items: [item] })
    }
  }
  return rows
    .map((row) => row.items.sort((a, b) => a.x - b.x).map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

const STRUCTURED_TAGS: [string, string[]][] = [
  ['发票号码', ['fphm', 'invoiceNumber', '发票号码']],
  ['发票代码', ['fpdm', 'invoiceCode']],
  ['开票日期', ['kprq', 'invoiceDate', 'issueDate']],
  ['购买方名称', ['gmfmc', 'buyerName']],
  ['统一社会信用代码/纳税人识别号', ['gmfnsrsbh', 'buyerTaxId']],
  ['销售方名称', ['xsfmc', 'sellerName']],
  ['统一社会信用代码/纳税人识别号', ['xsfnsrsbh', 'sellerTaxId']],
  ['价税合计', ['jshj', 'totalTaxIncludedAmount']],
  ['合计税额', ['hjse', 'totalTaxAmount']],
  ['合计金额', ['hjje', 'totalAmountExcludingTax']],
]

export function parseStructuredInvoiceXml(xml: string): string[] {
  if (!/<(?:[\w-]+:)?(?:fphm|invoiceNumber|发票号码|invoice\b|einvoice\b)/i.test(xml)) return []
  if (/Content\.xml|\/Pages\//i.test(xml) && !/<(?:[\w-]+:)?fphm\b/i.test(xml)) return []
  const lines: string[] = []
  for (const [label, tags] of STRUCTURED_TAGS) {
    for (const tag of tags) {
      const values = extractTagValues(xml, tag)
      if (values.length) {
        lines.push(`${label}：${values[0]}`)
        break
      }
    }
  }
  return lines
}

export function parseOfdPackage(unpacked: Record<string, Uint8Array>): string {
  const structuredLines: string[] = []
  const pageLines: string[] = []
  const otherTextLines: string[] = []
  const decoder = new TextDecoder('utf-8')

  const entries = Object.entries(unpacked)
    .filter(([name]) => /\.xml$/i.test(name) && !/\.sign$/i.test(name))
    .sort(([a], [b]) => a.localeCompare(b))

  for (const [name, bytes] of entries) {
    const normalizedPath = name.replace(/\\/g, '/')
    if (/\/Signs?\//i.test(normalizedPath) || /Signature/i.test(normalizedPath)) continue
    const xml = decoder.decode(bytes)
    if (/<(?:[\w-]+:)?TextObject\b|<(?:[\w-]+:)?TextCode\b/i.test(xml)) {
      const lines = parseOfdContentXmlToLines(xml)
      if (/\/Pages\/Page_/i.test(normalizedPath)) pageLines.push(...lines)
      else otherTextLines.push(...lines)
      continue
    }
    structuredLines.push(...parseStructuredInvoiceXml(xml))
  }

  const combined = [...structuredLines, ...pageLines, ...otherTextLines].join('\n').trim()
  if (!combined) throw new Error('OFD 文件中未读取到票面文字，请确认是标准电子发票 OFD 原件')
  return combined
}

export function extractOfdTextFromBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('文件不是有效的 OFD（OFD 本质是 ZIP 包，缺少 PK 文件头）')
  }
  let unpacked: Record<string, Uint8Array>
  try {
    unpacked = unzipSync(bytes)
  } catch {
    throw new Error('OFD 压缩包解压失败，文件可能已损坏')
  }
  let totalUncompressed = 0
  for (const value of Object.values(unpacked)) {
    totalUncompressed += value.byteLength
    if (totalUncompressed > 150 * 1024 * 1024) throw new Error('OFD 解压后体积过大，无法在本机浏览器解析')
  }
  return parseOfdPackage(unpacked)
}
