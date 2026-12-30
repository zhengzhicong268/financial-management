import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common'
import ExcelJS from 'exceljs'
import AdmZip from 'adm-zip'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import { toJsonValue } from '../../common/json'
import type { AuthContext } from '../../common/auth.types'
import { LedgerService } from '../ledger/ledger.service'
import { AttachmentsService } from '../attachments/attachments.service'
import { toFrontStatus, dateOnlyString } from '../ledger/ledger.rules'

export interface BatchPaymentInput {
  ids: string[]
  paymentDate: string
  paymentMethod: string
  transactionReference?: string
  note?: string
}

const CATEGORIES = ['办公用品', '差旅交通', '业务招待', '软件服务', '市场推广', '房租物业', '通讯网络', '其他']
const PAYMENT_METHODS = ['公司银行卡', '员工垫付', '现金', '其他']

const EXPENSE_TEMPLATE_HEADERS = ['费用日期', '报销人姓名', '费用用途', '金额（元）', '类别', '付款方式', '供应商/商户', '发票号码（选填）', '备注'] as const

const EXPORT_HEADERS = ['序号', '报销单号', '申请日期', '报销人', '费用类别', '事由', '金额（元）', '发票号码', '开票日期', '状态', '打款日期', '银行流水号']
const EXPORT_WIDTHS = [6, 20, 12, 10, 14, 22, 13, 24, 12, 10, 12, 20]

function errorMessage(error: unknown): string {
  if (error instanceof HttpException) {
    const resp = error.getResponse()
    if (typeof resp === 'object' && resp !== null && 'message' in resp) {
      const msg = (resp as { message: unknown }).message
      if (typeof msg === 'string') return msg
    }
    return error.message
  }
  return error instanceof Error ? error.message : String(error)
}

function safeZipSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 80) || '未命名'
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value)
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) return value.richText.map((part) => part.text || '').join('').trim()
    if ('result' in value && value.result !== undefined) return cellText(value.result as ExcelJS.CellValue)
    if ('text' in value && typeof value.text === 'string') return value.text.trim()
  }
  return ''
}

function normalizeDateCell(value: ExcelJS.CellValue): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10)
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    // Excel 日期序列号（1900 日期系统，含闰年偏移修正）
    const ms = Math.round((value - 25569) * 86400 * 1000)
    return new Date(ms).toISOString().slice(0, 10)
  }
  const raw = cellText(value).replace(/[年月]/g, '-').replace(/日/g, '').replace(/\//g, '-').trim()
  const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/)
  if (!match) return null
  const date = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`
  const parsed = new Date(`${date}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null
}

const batchInclude = {
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      expense: {
        include: {
          invoice: {
            include: {
              attachments: { include: { attachment: true }, orderBy: { sortOrder: 'asc' as const } },
            },
          },
        },
      },
    },
  },
  paymentRegistrations: { where: { voidedAt: null }, orderBy: { confirmedAt: 'desc' as const }, take: 1 },
} satisfies Prisma.ReimbursementInclude

type BatchReimbursementRow = Prisma.ReimbursementGetPayload<{ include: typeof batchInclude }>

@Injectable()
export class ReimbursementToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly attachments: AttachmentsService,
  ) {}

  private visibleScope(auth: AuthContext) {
    return ['finance', 'boss', 'admin'].includes(auth.role) ? {} : { applicantUserId: auth.userId }
  }

  private async loadAuthorizedRows(auth: AuthContext, ids: string[]): Promise<BatchReimbursementRow[]> {
    const uniqueIds = [...new Set(ids)]
    const rows = await this.prisma.reimbursement.findMany({
      where: { id: { in: uniqueIds }, companyId: auth.companyId, status: { not: 'CANCELLED' }, ...this.visibleScope(auth) },
      include: batchInclude,
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    return uniqueIds.map((id) => byId.get(id)).filter((row): row is BatchReimbursementRow => Boolean(row))
  }

  async exportSheet(auth: AuthContext, ids: string[]) {
    const rows = await this.loadAuthorizedRows(auth, ids)
    if (!rows.length) throw new NotFoundException({ code: 'EXPORT_EMPTY', message: '未找到可导出的报销单（请确认勾选了单据且有权限查看）' })

    const wb = new ExcelJS.Workbook()
    wb.creator = '明晰财务'
    const ws = wb.addWorksheet('报销单', { pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } })
    EXPORT_WIDTHS.forEach((width, index) => { ws.getColumn(index + 1).width = width })

    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' },
    }
    ws.mergeCells(1, 1, 1, EXPORT_HEADERS.length)
    ws.getCell(1, 1).value = '报销单'
    ws.getCell(1, 1).font = { name: '微软雅黑', size: 18, bold: true }
    ws.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getRow(1).height = 32

    ws.mergeCells(2, 1, 2, EXPORT_HEADERS.length)
    ws.getCell(2, 1).value = `企业名称：${auth.companyName}　　制表时间：${new Date().toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })}　　单据张数：${rows.length} 张`
    ws.getCell(2, 1).font = { name: '微软雅黑', size: 10, color: { argb: 'FF555555' } }
    ws.getRow(2).height = 20

    const headerRow = ws.getRow(3)
    headerRow.values = EXPORT_HEADERS
    headerRow.height = 24
    headerRow.eachCell((cell) => {
      cell.font = { name: '微软雅黑', size: 10, bold: true }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      cell.border = thinBorder
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F0EB' } }
    })

    let totalCents = 0n
    let rIndex = 4
    for (const [order, r] of rows.entries()) {
      totalCents += r.totalAmountCents
      const expenses = r.items.map((item) => item.expense)
      const categories = [...new Set(expenses.map((e) => e.category).filter(Boolean))].join('、')
      const invoices = expenses.map((e) => e.invoice).filter((inv): inv is NonNullable<typeof inv> => Boolean(inv && !inv.deletedAt))
      const numbers = [...new Set(invoices.map((inv) => inv.invoiceNumber))].join('、') || '无票'
      const dates = [...new Set(invoices.map((inv) => dateOnlyString(inv.invoiceDate)))].join('、') || ''
      const pay = r.paymentRegistrations[0]
      const row = ws.getRow(rIndex)
      row.values = [
        order + 1,
        r.code,
        dateOnlyString(r.createdAt),
        r.claimantNameSnapshot,
        categories || '—',
        r.title,
        Number(r.totalAmountCents) / 100,
        numbers,
        dates,
        toFrontStatus(r.status) || '',
        pay ? dateOnlyString(pay.paymentDate) : '',
        pay?.transactionReference || '',
      ]
      row.height = 22
      row.eachCell((cell, col) => {
        cell.font = { name: '微软雅黑', size: 10 }
        cell.border = thinBorder
        cell.alignment = { horizontal: col === 6 ? 'left' : col === 7 ? 'right' : 'center', vertical: 'middle', wrapText: true }
        if (col === 7) cell.numFmt = '#,##0.00'
      })
      rIndex += 1
    }

    const totalRow = ws.getRow(rIndex)
    totalRow.height = 24
    totalRow.eachCell({ includeEmpty: true }, (cell) => { cell.border = thinBorder; cell.font = { name: '微软雅黑', size: 10, bold: true } })
    totalRow.getCell(1).value = '合计（人民币）'
    ws.mergeCells(rIndex, 1, rIndex, 6)
    totalRow.getCell(1).alignment = { horizontal: 'right', vertical: 'middle' }
    totalRow.getCell(7).value = Number(totalCents) / 100
    totalRow.getCell(7).numFmt = '#,##0.00'
    totalRow.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' }

    rIndex += 2
    const signRow = ws.getRow(rIndex)
    ws.mergeCells(rIndex, 1, rIndex, EXPORT_HEADERS.length)
    signRow.getCell(1).value = '报销人（签字）：                  审核（签字）：                  审批（签字）：                  出纳（签字）：'
    signRow.getCell(1).font = { name: '微软雅黑', size: 11, bold: true }
    signRow.getCell(1).alignment = { horizontal: 'left', vertical: 'middle' }
    signRow.height = 40

    const buffer = Buffer.from(await wb.xlsx.writeBuffer())
    return { buffer, count: rows.length }
  }

  async batchPayment(auth: AuthContext, input: BatchPaymentInput, requestId?: string) {
    if (auth.role !== 'finance') throw new BadRequestException({ code: 'PAYMENT_FORBIDDEN', message: '只有财务角色可以批量登记打款' })
    const ids = [...new Set(input.ids)].slice(0, 50)
    const batchTag = `bp-${randomUUID().slice(0, 8)}`
    const succeeded: Array<{ id: string; code: string; claimant: string; amount: number }> = []
    const failed: Array<{ id: string; code: string; reason: string }> = []

    for (const id of ids) {
      try {
        const item = await this.ledger.recordPayment(auth, id, {
          paymentDate: input.paymentDate,
          paymentMethod: input.paymentMethod,
          transactionReference: input.transactionReference || '',
          note: input.note || '批量线下打款登记',
        }, `${batchTag}:${id}`.slice(0, 120), requestId)
        succeeded.push({ id: item.id, code: item.code, claimant: item.claimant, amount: item.totalAmount })
      } catch (error) {
        const existing = await this.prisma.reimbursement.findFirst({ where: { id, companyId: auth.companyId }, select: { code: true } })
        failed.push({ id, code: existing?.code || id.slice(0, 8), reason: errorMessage(error) })
      }
    }

    const succeededAmountCents = succeeded.reduce((sum, item) => sum + Math.round(item.amount * 100), 0)
    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId,
        actorUserId: auth.userId,
        action: 'reimbursement.payment.batch',
        entityType: 'Reimbursement',
        entityId: `batch-${randomUUID().slice(0, 8)}`,
        afterJson: toJsonValue({ paymentDate: input.paymentDate, paymentMethod: input.paymentMethod, succeededIds: succeeded.map((s) => s.id), failed, succeededAmountCents }),
        requestId: requestId || null,
      },
    })
    return {
      succeeded,
      failed,
      summary: { requested: ids.length, succeededCount: succeeded.length, failedCount: failed.length, succeededAmount: succeededAmountCents / 100 },
    }
  }

  async downloadZip(auth: AuthContext, ids: string[]) {
    const rows = await this.loadAuthorizedRows(auth, ids)
    if (!rows.length) throw new NotFoundException({ code: 'ZIP_EMPTY', message: '未找到可下载的报销单' })

    const zip = new AdmZip()
    const manifestLines = ['报销单号,报销人,发票号码,压缩包内路径']
    let fileCount = 0
    for (const r of rows) {
      const folder = `${safeZipSegment(r.code)}-${safeZipSegment(r.claimantNameSnapshot)}`
      const usedNames = new Set<string>()
      const seenAttachments = new Set<string>()
      for (const item of r.items) {
        const inv = item.expense.invoice
        if (!inv || inv.deletedAt) continue
        for (const link of inv.attachments) {
          const att = link.attachment
          if (att.deletedAt || att.uploadStatus !== 'uploaded' || seenAttachments.has(att.id)) continue
          seenAttachments.add(att.id)
          try {
            const file = await this.attachments.getAuthorizedFile(auth, att.id)
            let entryName = safeZipSegment(file.fileName)
            let seq = 2
            while (usedNames.has(entryName)) {
              const dot = entryName.lastIndexOf('.')
              entryName = dot > 0 ? `${safeZipSegment(file.fileName).slice(0, dot)}-${seq}${safeZipSegment(file.fileName).slice(dot)}` : `${entryName}-${seq}`
              seq += 1
            }
            usedNames.add(entryName)
            const relPath = `${folder}/${entryName}`
            zip.addFile(relPath, file.buffer)
            manifestLines.push(`${r.code},${r.claimantNameSnapshot},${inv.invoiceNumber},${relPath}`)
            fileCount += 1
          } catch { /* 单个附件缺失或权限受限时跳过，不阻断整批打包 */ }
        }
      }
    }

    if (!fileCount) throw new NotFoundException({ code: 'NO_INVOICE_FILES', message: '所选报销单下没有可下载的发票原件附件' })
    zip.addFile('报销发票清单.csv', Buffer.from(`﻿${manifestLines.join('\r\n')}`, 'utf8'))
    return { buffer: zip.toBuffer(), fileCount, reimbursementCount: rows.length }
  }

  async expenseImportTemplate() {
    const wb = new ExcelJS.Workbook()
    wb.creator = '明晰财务'
    const ws = wb.addWorksheet('费用批量导入模板')
    const widths = [14, 14, 28, 14, 14, 14, 24, 24, 28]
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
    const header = ws.getRow(1)
    header.values = [...EXPENSE_TEMPLATE_HEADERS]
    header.height = 26
    header.eachCell((cell) => {
      cell.font = { name: '微软雅黑', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B5E40' } }
      cell.alignment = { horizontal: 'center', vertical: 'middle' }
    })
    ws.views = [{ state: 'frozen', ySplit: 1 }]
    ws.getColumn(1).numFmt = '@'
    ws.getColumn(8).numFmt = '@'

    const guide = wb.addWorksheet('填写说明')
    guide.getColumn(1).width = 22
    guide.getColumn(2).width = 88
    const guideRows = [
      ['字段', '填写规则'],
      ['费用日期（必填）', '格式 YYYY-MM-DD，例如 2026-12-30；也支持 Excel 日期单元格。'],
      ['报销人姓名（选填）', '留空默认导入为本人费用。财务/BOSS 可填同事姓名代录；普通员工只能留空或填本人。同名成员需改用本人账号录入。'],
      ['费用用途（必填）', '一句话说明开支内容，1–120 字。'],
      ['金额（元）（必填）', '大于 0 的数字，最多两位小数，例如 74.95。'],
      ['类别（选填）', `可选：${CATEGORIES.join('、')}。不填默认「其他」，自定义类别不超过 40 字。`],
      ['付款方式（选填）', `建议：${PAYMENT_METHODS.join('、')}。不填默认「员工垫付」。`],
      ['发票号码（选填）', '填写系统中已存在的发票号码（8 位或 20 位），导入时会自动关联该发票；未在发票库中找到该行会报错跳过。'],
      ['导入结果说明', '导入生成的是「未报销费用」记录（不会直接提交审批）。导入完成后到「报销管理 → 新建报销单」勾选这些费用合并提单。'],
      ['填写示例（位于填写说明页，不影响导入）', '2026-12-30 | （留空） | 客户拜访交通费 | 58.00 | 差旅交通 | 员工垫付 | 示例出行科技有限公司 | （留空） | 交通费用报销'],
    ]
    guideRows.forEach((vals, idx) => {
      const row = guide.getRow(idx + 1)
      row.values = vals
      row.getCell(1).font = { name: '微软雅黑', bold: true, size: 10 }
      row.getCell(2).font = { name: '微软雅黑', size: 10 }
      row.getCell(2).alignment = { wrapText: true, vertical: 'top' }
    })
    return Buffer.from(await wb.xlsx.writeBuffer())
  }

  async importExpenses(auth: AuthContext, buffer: Buffer, requestId?: string) {
    if (!buffer.length || buffer.length > 3 * 1024 * 1024) {
      throw new BadRequestException({ code: 'IMPORT_SIZE_INVALID', message: '导入文件为空或超过 3 MB 限制' })
    }
    const wb = new ExcelJS.Workbook()
    try {
      await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    } catch {
      throw new BadRequestException({ code: 'IMPORT_PARSE_FAILED', message: 'Excel 文件解析失败，请上传 .xlsx 格式的标准模板' })
    }
    const ws = wb.worksheets[0]
    if (!ws) throw new BadRequestException({ code: 'IMPORT_NO_SHEET', message: 'Excel 中没有工作表' })

    const colMap = new Map<string, number>()
    const headerRow = ws.getRow(1)
    headerRow.eachCell((cell, col) => { colMap.set(cellText(cell.value), col) })
    for (const required of ['费用日期', '费用用途', '金额（元）']) {
      if (!colMap.has(required)) throw new BadRequestException({ code: 'IMPORT_HEADER_MISSING', message: `模板缺少必需列「${required}」，请先下载标准模板` })
    }

    const memberships = await this.prisma.membership.findMany({
      where: { companyId: auth.companyId, status: 'ACTIVE' },
      include: { user: { select: { id: true, displayName: true } } },
    })
    const byName = new Map<string, string[]>()
    for (const m of memberships) {
      const list = byName.get(m.user.displayName) || []
      list.push(m.user.id)
      byName.set(m.user.displayName, list)
    }

    const invoices = await this.prisma.invoice.findMany({
      where: { companyId: auth.companyId, deletedAt: null },
      select: { id: true, invoiceNumber: true },
    })
    const invoiceByNumber = new Map<string, string>()
    for (const inv of invoices) if (!invoiceByNumber.has(inv.invoiceNumber)) invoiceByNumber.set(inv.invoiceNumber, inv.id)

    const results: Array<{ rowNumber: number; ok: boolean; title: string; ownerLabel: string; message: string }> = []
    let dataRowCount = 0

    for (let r = 2; r <= ws.rowCount && dataRowCount < 300; r += 1) {
      const row = ws.getRow(r)
      const get = (header: string) => cellText(row.getCell(colMap.get(header) || 0).value)
      const rawAll = row.actualCellCount
      if (rawAll === 0 || !get('费用用途') && !get('金额（元）') && !cellText(row.getCell(colMap.get('费用日期') || 1).value)) continue
      dataRowCount += 1

      const date = normalizeDateCell(row.getCell(colMap.get('费用日期')!).value)
      const title = get('费用用途')
      const rawOwner = get('报销人姓名')
      const amountText = get('金额（元）').replace(/[,¥￥\s]/g, '')
      const amount = Number(amountText)
      let invoiceId: string | undefined
      const invoiceNumber = get('发票号码（选填）').replace(/\s/g, '')
      const category = get('类别') || '其他'
      const paymentMethod = get('付款方式') || '员工垫付'
      const vendor = get('供应商/商户')
      const notes = get('备注')

      const fail = (message: string) => results.push({ rowNumber: r, ok: false, title: title || `第 ${r} 行`, ownerLabel: rawOwner || auth.name, message })
      if (!date) { fail('费用日期格式不正确或日期不存在，应为 YYYY-MM-DD'); continue }
      if (!title || title.length > 120) { fail('费用用途不能为空且不能超过 120 字'); continue }
      if (!amountText || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
        fail(`金额「${get('金额（元）')}」无效：需为大于 0 且最多两位小数的数字`); continue
      }
      if (category.length > 40 || paymentMethod.length > 40) { fail('类别或付款方式文字过长（不超过 40 字）'); continue }

      let ownerUserId: string | undefined
      if (rawOwner && rawOwner !== auth.name) {
        if (!['finance', 'boss'].includes(auth.role)) {
          fail(`当前角色只能导入本人名下的费用，不能为「${rawOwner}」代录`); continue
        }
        const matches = byName.get(rawOwner) || []
        if (!matches.length) { fail(`报销人「${rawOwner}」不在当前公司在职成员名单中`); continue }
        if (matches.length > 1) { fail(`存在多名同名成员「${rawOwner}」，为避免归错人请由本人账号导入`); continue }
        ownerUserId = matches[0]
      }

      if (invoiceNumber) {
        const foundId = invoiceByNumber.get(invoiceNumber)
        if (!foundId) { fail(`发票号码 ${invoiceNumber} 未在发票库中找到，请先在发票管理上传识别`); continue }
        invoiceId = foundId
      }

      try {
        await this.ledger.createExpense(auth, {
          date,
          title,
          amount,
          category,
          paymentMethod,
          vendor,
          invoiceId,
          notes,
          ...(ownerUserId ? { ownerUserId } : {}),
        }, requestId)
        results.push({ rowNumber: r, ok: true, title, ownerLabel: rawOwner || auth.name, message: '已导入为未报销费用' })
      } catch (error) {
        fail(errorMessage(error))
      }
    }

    const createdCount = results.filter((r) => r.ok).length
    const failedCount = results.length - createdCount
    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId,
        actorUserId: auth.userId,
        action: 'expense.import.batch',
        entityType: 'Expense',
        entityId: `import-${randomUUID().slice(0, 8)}`,
        afterJson: toJsonValue({ createdCount, failedCount, failures: results.filter((r) => !r.ok).slice(0, 50) }),
        requestId: requestId || null,
      },
    })
    return { createdCount, failedCount, results }
  }
}
