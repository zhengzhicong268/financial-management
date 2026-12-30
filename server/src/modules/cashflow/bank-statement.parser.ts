import { Readable } from 'node:stream'
import ExcelJS from 'exceljs'
import iconv from 'iconv-lite'

export interface ParsedBankRow {
  tradeDate: string
  summary: string
  counterparty: string
  direction: 'INCOME' | 'EXPENSE'
  amount: number
  amountCents: number
  balanceCents: number | null
  serialNo: string
}

export interface BankParseResult {
  rows: ParsedBankRow[]
  skipped: number
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    if (Array.isArray(obj.richText)) return obj.richText.map((part: { text?: string }) => part.text || '').join('').trim()
    if (obj.result !== undefined) return cellText(obj.result)
    if (obj.text !== undefined) return String(obj.text).trim()
  }
  return String(value).trim()
}

function normalizeDateText(value: unknown, fallbackDate: Date | null): string {
  if (fallbackDate) {
    const y = fallbackDate.getFullYear()
    const m = String(fallbackDate.getMonth() + 1).padStart(2, '0')
    const d = String(fallbackDate.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  const text = String(value || '').trim()
  const m1 = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/.exec(text)
  const m2 = /^(\d{4})(\d{2})(\d{2})/.exec(text)
  const parts = m1 ? [m1[1], m1[2], m1[3]] : m2 ? [m2[1], m2[2], m2[3]] : null
  if (!parts) return ''
  const [y, m, d] = [Number(parts[0]), Number(parts[1]), Number(parts[2])]
  if (m < 1 || m > 12 || d < 1 || d > 31) return ''
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function parseAmountCents(raw: unknown): number {
  const text = cellText(raw).replace(/[¥￥,，\s元]/g, '')
  if (!text) return 0
  const paren = /^\((.+)\)$/.exec(text)
  const value = Number.parseFloat(paren ? paren[1] : text)
  if (!Number.isFinite(value)) return 0
  return Math.round(Math.abs(value) * 100)
}

const HEADER_RULES: [string, RegExp][] = [
  ['date', /交易日期|记账日期|交易时间|起息日期|交易日期时间|^日期$/],
  ['summary', /摘要|用途|附言|交易说明|交易备注/],
  ['counterparty', /对方户名|对方账户名称|对方单位名称|对方单位|对方名称|收款方户名|付款方户名|收款人|付款人/],
  ['income', /收入金额|收入（元）|收入\(|收入$|贷方发生额|贷方金额|^贷方$/],
  ['expense', /支出金额|支出（元）|支出$|借方发生额|借方金额|^借方$/],
  ['direction', /借贷标志|借贷方向|借贷类型|收付方向|收支方向|交易方向/],
  ['amount', /^(交易金额|发生金额|发生额|金额|交易金额（元）|发生额（元）)$/],
  ['balance', /账户余额|^余额$|期末余额/],
  ['serial', /交易流水号|银行流水号|^流水号$|交易参考号|业务参考号|^凭证号$|回单编号/],
]

export function parseBankTable(rawRows: unknown[][]): BankParseResult {
  let headerIndex = -1
  const cols: Record<string, number> = {}

  for (let r = 0; r < Math.min(rawRows.length, 20); r++) {
    const row = rawRows[r] || []
    const localCols: Record<string, number> = {}
    row.forEach((cell, idx) => {
      const text = cellText(cell).replace(/\s+/g, '')
      if (!text || (/账号|卡号/.test(text) && !/^对方账户名称/.test(text))) return
      for (const [key, pattern] of HEADER_RULES) {
        if (localCols[key] === undefined && pattern.test(text)) {
          localCols[key] = idx
          break
        }
      }
    })
    if (localCols.date !== undefined && (localCols.income !== undefined || localCols.expense !== undefined || localCols.amount !== undefined)) {
      headerIndex = r
      Object.assign(cols, localCols)
      break
    }
  }

  if (headerIndex === -1) {
    throw new Error('未识别到银行流水表头：请确保表格包含「交易日期」以及「收入金额/支出金额」「借方/贷方」或「交易金额」列，或先下载标准模板')
  }

  const rows: ParsedBankRow[] = []
  let skipped = 0

  for (let r = headerIndex + 1; r < rawRows.length; r++) {
    const row = rawRows[r] || []
    const hasContent = row.some((cell) => cellText(cell) !== '')
    if (!hasContent) continue

    const rawDate = row[cols.date]
    const tradeDate = normalizeDateText(rawDate, rawDate instanceof Date ? rawDate : null)
    let direction: 'INCOME' | 'EXPENSE' | null = null
    let amountCents = 0

    if (cols.direction !== undefined) {
      const flag = cellText(row[cols.direction])
      if (/借|支|付|出/.test(flag)) direction = 'EXPENSE'
      else if (/贷|收|入/.test(flag)) direction = 'INCOME'
    }

    if (cols.income !== undefined || cols.expense !== undefined) {
      const inc = parseAmountCents(row[cols.income ?? 0])
      const exp = parseAmountCents(row[cols.expense ?? 0])
      if (inc > 0 && exp === 0) { direction = direction || 'INCOME'; amountCents = inc }
      else if (exp > 0 && inc === 0) { direction = direction || 'EXPENSE'; amountCents = exp }
    } else if (cols.amount !== undefined) {
      const rawText = cellText(row[cols.amount]).replace(/,/g, '')
      const signed = Number.parseFloat(rawText)
      amountCents = parseAmountCents(rawText)
      if (!direction && amountCents > 0) direction = signed < 0 ? 'EXPENSE' : 'INCOME'
    }

    if (!tradeDate || !direction || amountCents <= 0) {
      skipped += 1
      continue
    }

    const summary = cols.summary !== undefined ? cellText(row[cols.summary]).slice(0, 200) : ''
    const counterparty = cols.counterparty !== undefined ? cellText(row[cols.counterparty]).slice(0, 120) : ''
    const serialNo = cols.serial !== undefined ? cellText(row[cols.serial]).slice(0, 120) : ''
    const balanceCents = cols.balance !== undefined ? parseAmountCents(row[cols.balance]) || null : null

    rows.push({
      tradeDate, summary, counterparty, direction, amountCents,
      amount: amountCents / 100, balanceCents, serialNo,
    })
  }

  return { rows, skipped }
}

export async function loadBankTable(buffer: Buffer, fileName: string): Promise<unknown[][]> {
  if (!buffer.length) throw new Error('上传的文件为空')
  if (buffer.length > 8 * 1024 * 1024) throw new Error('银行流水文件不能超过 8 MB')
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  const wb = new ExcelJS.Workbook()

  try {
    if (ext === 'csv') {
      const text = iconv.decode(buffer, 'utf8').includes('�') ? iconv.decode(buffer, 'gbk') : iconv.decode(buffer, 'utf8').replace(/^﻿/, '')
      const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) || ''
      const delimiter = firstLine.includes('\t') ? '\t' : (firstLine.split(';').length > firstLine.split(',').length ? ';' : ',')
      const rows: unknown[][] = []
      const stream = Readable.from(Buffer.from(text, 'utf8'))
      await wb.csv.read(stream as never, { parserOptions: { delimiter } } as never)
      const ws = wb.worksheets[0]
      if (!ws) return rows
      ws.eachRow((row) => {
        const values = (row.values as unknown[]).slice(1)
        rows.push(values)
      })
      return rows
    }
    if (ext === 'xls') throw new Error('旧版 .xls 格式请先在 Excel 中另存为 .xlsx 或 .csv 后导入')
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  } catch (error) {
    if (error instanceof Error && error.message.includes('.xls')) throw error
    throw new Error('文件解析失败，请上传 .xlsx 或 .csv 格式的银行流水导出文件')
  }

  const ws = wb.worksheets[0]
  if (!ws) throw new Error('Excel 文件中没有工作表')
  const rows: unknown[][] = []
  ws.eachRow((row) => {
    rows.push((row.values as unknown[]).slice(1))
  })
  return rows
}
