import { BadRequestException, Injectable } from '@nestjs/common'
import ExcelJS from 'exceljs'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { dateToUtcMidnight } from '../ledger/ledger.schemas'
import { shanghaiDate } from '../ledger/ledger.rules'
import { buildVouchers, mergeSubjectConfig, type VoucherSourceBundle, type VoucherSubjectConfig } from './voucher.builder'

export interface VoucherConfigInput {
  bankSubject: string
  incomeSubject: string
  taxSubject: string
  salarySubject: string
  withholdingSubject: string
  separateTax: boolean
  categoryMap: Record<string, string>
}

@Injectable()
export class VouchersService {
  constructor(private readonly prisma: PrismaService) {}

  async getConfig(auth: AuthContext) {
    const row = await this.prisma.voucherConfig.findUnique({ where: { companyId: auth.companyId } })
    return {
      config: mergeSubjectConfig(row as unknown as Partial<VoucherSubjectConfig> | null),
      updatedAt: row ? row.updatedAt.toISOString() : null,
      canEdit: auth.role === 'finance',
    }
  }

  async saveConfig(auth: AuthContext, input: VoucherConfigInput, requestId?: string) {
    const merged = mergeSubjectConfig(input)
    const row = await this.prisma.voucherConfig.upsert({
      where: { companyId: auth.companyId },
      create: {
        companyId: auth.companyId, bankSubject: merged.bankSubject, incomeSubject: merged.incomeSubject,
        taxSubject: merged.taxSubject, salarySubject: merged.salarySubject, withholdingSubject: merged.withholdingSubject,
        separateTax: merged.separateTax, categoryMap: toJsonValue(merged.categoryMap), updatedById: auth.userId,
      },
      update: {
        bankSubject: merged.bankSubject, incomeSubject: merged.incomeSubject,
        taxSubject: merged.taxSubject, salarySubject: merged.salarySubject, withholdingSubject: merged.withholdingSubject,
        separateTax: merged.separateTax, categoryMap: toJsonValue(merged.categoryMap), updatedById: auth.userId,
      },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'voucher.config_update', entityType: 'VoucherConfig', entityId: row.id, afterJson: toJsonValue({ separateTax: merged.separateTax, categoryMap: merged.categoryMap }), requestId: requestId || null },
    })
    return { config: mergeSubjectConfig(row as unknown as Partial<VoucherSubjectConfig>), updatedAt: row.updatedAt.toISOString(), canEdit: true }
  }

  private async loadBundle(companyId: string, month: string): Promise<VoucherSourceBundle> {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException({ code: 'VOUCHER_MONTH_INVALID', message: '月份格式应为 YYYY-MM' })
    const start = dateToUtcMidnight(`${month}-01`)
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1))

    const [payments, plans, partners, payrolls, manualFlows] = await Promise.all([
      this.prisma.paymentRegistration.findMany({
        where: { voidedAt: null, paymentDate: { gte: start, lt: next }, reimbursement: { companyId, status: 'REIMBURSED' } },
        include: {
          reimbursement: {
            select: {
              code: true,
              items: {
                where: { releasedAt: null },
                include: { expense: { include: { invoice: { select: { taxAmountCents: true, amountCents: true } } } } },
              },
            },
          },
        },
        orderBy: { paymentDate: 'asc' },
      }),
      this.prisma.paymentPlan.findMany({
        where: {
          companyId, status: 'PAID',
          OR: [{ paymentDate: { gte: start, lt: next } }, { paymentDate: null, paidAt: { gte: start, lt: next } }],
        },
      }),
      this.prisma.businessPartner.findMany({ where: { companyId, deletedAt: null }, select: { id: true, category: true } }),
      this.prisma.payrollRecord.findMany({
        where: { companyId, status: 'PAID', paymentDate: { gte: start, lt: next } },
        orderBy: { paymentDate: 'asc' },
      }),
      this.prisma.cashFlowEntry.findMany({
        where: { companyId, deletedAt: null, sourceType: 'MANUAL', entryDate: { gte: start, lt: next } },
        orderBy: { entryDate: 'asc' },
      }),
    ])

    const partnerCategory = new Map(partners.map((p) => [p.id, p.category]))

    return {
      reimbursements: payments.map((p) => ({
        paymentDate: p.paymentDate.toISOString().slice(0, 10),
        paymentRef: p.reimbursement.code,
        paymentCents: Number(p.amountCents),
        items: p.reimbursement.items.map((item) => {
          const inv = item.expense.invoice
          const amountCents = Number(item.amountCentsSnapshot)
          const invTax = inv ? Number(inv.taxAmountCents) : 0
          const invAmount = inv ? Number(inv.amountCents) : 0
          const taxCents = invTax > 0 && invAmount > 0 ? Math.min(amountCents, Math.round((invTax * amountCents) / invAmount)) : 0
          return { title: item.expense.title, category: item.expense.category || '其他', amountCents, taxCents }
        }),
      })),
      paymentPlans: plans.map((p) => {
        const dateStr = p.paymentDate ? p.paymentDate.toISOString().slice(0, 10) : p.paidAt ? shanghaiDate(p.paidAt) : ''
        return {
          paymentDate: dateStr, code: p.code, title: p.title, partnerName: p.partnerName,
          category: (p.partnerId && partnerCategory.get(p.partnerId)) || '其他', amountCents: Number(p.amountCents),
        }
      }).filter((p) => p.paymentDate),
      payrolls: payrolls.map((w) => ({
        paymentDate: w.paymentDate ? w.paymentDate.toISOString().slice(0, 10) : month + '-01',
        period: w.period, employeeName: w.employeeNameSnapshot,
        grossCents: Number(w.grossCents), netCents: Number(w.netCents),
      })),
      manualFlows: manualFlows.map((f) => ({
        entryDate: f.entryDate.toISOString().slice(0, 10), title: f.title, category: f.category || '其他',
        direction: f.direction as 'INCOME' | 'EXPENSE', amountCents: Number(f.amountCents), counterparty: f.counterparty,
      })),
    }
  }

  async preview(auth: AuthContext, month: string) {
    const config = mergeSubjectConfig((await this.prisma.voucherConfig.findUnique({ where: { companyId: auth.companyId } })) as unknown as Partial<VoucherSubjectConfig> | null)
    const bundle = await this.loadBundle(auth.companyId, month)
    return { month, config, ...buildVouchers(bundle, config, month) }
  }

  async exportWorkbook(auth: AuthContext, month: string, requestId?: string) {
    const preview = await this.preview(auth, month)
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('记账凭证分录', { views: [{ state: 'frozen', ySplit: 1 }] })
    ws.columns = [
      { header: '凭证字号', key: 'voucherNo', width: 16 },
      { header: '凭证日期', key: 'date', width: 13 },
      { header: '分录行号', key: 'lineNo', width: 10 },
      { header: '摘要', key: 'summary', width: 36 },
      { header: '科目编码', key: 'subjectCode', width: 14 },
      { header: '科目名称', key: 'subjectName', width: 30 },
      { header: '借方金额', key: 'debit', width: 15 },
      { header: '贷方金额', key: 'credit', width: 15 },
      { header: '来源单据', key: 'sourceLabel', width: 12 },
      { header: '来源单号', key: 'sourceRef', width: 20 },
    ]
    ws.getRow(1).font = { bold: true }
    for (const row of preview.entries) {
      const r = ws.addRow(row)
      r.getCell(5).numFmt = '@'
      r.getCell(7).numFmt = '#,##0.00'
      r.getCell(8).numFmt = '#,##0.00'
    }

    const sum = wb.addWorksheet('科目汇总与平衡校验')
    sum.getColumn(1).width = 32
    sum.getColumn(2).width = 34
    sum.getColumn(3).width = 16
    sum.getColumn(4).width = 16
    sum.getColumn(5).width = 16
    sum.addRow(['明晰财务 · 记账凭证导出汇总与平衡校验', '', '', '', '']).font = { bold: true, size: 13 }
    sum.addRow(['会计期间', month])
    sum.addRow(['企业名称', auth.companyName])
    sum.addRow(['凭证张数', preview.summary.voucherCount])
    sum.addRow(['分录行数', preview.summary.entryCount])
    const totalRow = sum.addRow(['借方合计（元）', preview.summary.totalDebit, '贷方合计（元）', preview.summary.totalCredit])
    totalRow.getCell(2).numFmt = '#,##0.00'
    totalRow.getCell(4).numFmt = '#,##0.00'
    const checkRow = sum.addRow(['借贷平衡状态', preview.summary.balanced ? '借贷平衡（差额 0.00）' : `借贷不平衡（差额 ${preview.summary.diff}）`])
    checkRow.getCell(2).font = { bold: true, color: { argb: preview.summary.balanced ? 'FF176344' : 'FFBE123C' } }
    sum.addRow(['口径说明', '仅汇总本月已打款报销单、已付款对公计划、已发放工资与手工收支；未打款报销与草稿不入凭证，自动现金流不重复计入。'])
    sum.addRow([])

    const headerRow = sum.addRow(['科目编码', '科目名称', '借方发生额', '贷方发生额', '净发生额（借-贷）'])
    headerRow.font = { bold: true }
    for (const item of preview.subjectTotals) {
      const r = sum.addRow([item.subjectCode, item.subjectName, item.debit, item.credit, item.net])
      r.getCell(1).numFmt = '@'
      r.getCell(3).numFmt = '#,##0.00'
      r.getCell(4).numFmt = '#,##0.00'
      r.getCell(5).numFmt = '#,##0.00'
    }
    const foot = sum.addRow(['合计', '', preview.summary.totalDebit, preview.summary.totalCredit, preview.summary.totalDebit - preview.summary.totalCredit])
    foot.font = { bold: true }
    foot.getCell(3).numFmt = '#,##0.00'
    foot.getCell(4).numFmt = '#,##0.00'
    foot.getCell(5).numFmt = '#,##0.00'

    if (preview.warnings.length) {
      sum.addRow([])
      sum.addRow(['提示与核对事项']).font = { bold: true }
      for (const w of preview.warnings) sum.addRow(['提示', w])
    }

    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId, actorUserId: auth.userId, action: 'voucher.export', entityType: 'Company', entityId: auth.companyId,
        afterJson: toJsonValue({ month, voucherCount: preview.summary.voucherCount, totalDebitCents: Math.round(preview.summary.totalDebit * 100) }),
        requestId: requestId || null,
      },
    })
    return Buffer.from(await wb.xlsx.writeBuffer())
  }
}
