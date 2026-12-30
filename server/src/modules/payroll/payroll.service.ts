import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import ExcelJS from 'exceljs'
import type { Prisma } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { dateToUtcMidnight, yuanToCents } from '../ledger/ledger.schemas'
import { calcMonthlyPayroll, DEFAULT_PAYROLL_RATES, type PayrollRates } from './payroll-calc'

export interface ProfileInput {
  employeeType: 'REGULAR' | 'LABOR'
  baseSalary: number
  socialBase?: number
  housingBase?: number
  extraDeduction?: number
  otherDeduction?: number
  notes?: string
}

export interface CalculateMonthInput {
  period: string
  userIds?: string[]
  overrides?: Record<string, number>
}

export interface ConfigInput {
  pensionRateBp: number
  medicalRateBp: number
  medicalFixed: number
  unemploymentRateBp: number
  housingFundRateBp: number
  companyHousingFundRateBp: number
}

const toYuan = (cents: bigint | number) => Number(cents) / 100

@Injectable()
export class PayrollService {
  constructor(private readonly prisma: PrismaService) {}

  private async loadRates(companyId: string): Promise<PayrollRates> {
    const cfg = await this.prisma.payrollConfig.findUnique({ where: { companyId } })
    if (!cfg) return DEFAULT_PAYROLL_RATES
    return {
      pensionRateBp: cfg.pensionRateBp, medicalRateBp: cfg.medicalRateBp, medicalFixedCents: cfg.medicalFixedCents,
      unemploymentRateBp: cfg.unemploymentRateBp, housingFundRateBp: cfg.housingFundRateBp,
      companyHousingFundRateBp: cfg.companyHousingFundRateBp,
    }
  }

  async getConfig(auth: AuthContext) {
    const cfg = await this.prisma.payrollConfig.findUnique({ where: { companyId: auth.companyId } })
    const r = cfg || DEFAULT_PAYROLL_RATES
    return {
      pensionRateBp: r.pensionRateBp, medicalRateBp: r.medicalRateBp,
      medicalFixed: Number(r.medicalFixedCents) / 100, unemploymentRateBp: r.unemploymentRateBp,
      housingFundRateBp: r.housingFundRateBp, companyHousingFundRateBp: r.companyHousingFundRateBp,
    }
  }

  async getRatesPublic(auth: AuthContext) {
    return this.loadRates(auth.companyId)
  }

  async updateConfig(auth: AuthContext, input: ConfigInput, requestId?: string) {
    const data = {
      pensionRateBp: input.pensionRateBp, medicalRateBp: input.medicalRateBp, medicalFixedCents: Math.round(input.medicalFixed * 100),
      unemploymentRateBp: input.unemploymentRateBp, housingFundRateBp: input.housingFundRateBp,
      companyHousingFundRateBp: input.companyHousingFundRateBp,
    }
    const row = await this.prisma.payrollConfig.upsert({ where: { companyId: auth.companyId }, create: { companyId: auth.companyId, ...data }, update: data })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'payroll.config.update', entityType: 'PayrollConfig', entityId: auth.companyId, afterJson: toJsonValue(data), requestId: requestId || null },
    })
    return this.getConfig(auth)
  }

  private profileToJson(p: NonNullable<Awaited<ReturnType<PrismaService['employeeSalaryProfile']['findUnique']>>>) {
    return {
      employeeType: p.employeeType as 'REGULAR' | 'LABOR',
      baseSalary: toYuan(p.baseSalaryCents), socialBase: toYuan(p.socialBaseCents), housingBase: toYuan(p.housingBaseCents),
      extraDeduction: toYuan(p.extraDeductionCents), otherDeduction: toYuan(p.otherDeductionCents), notes: p.notes,
    }
  }

  async listProfiles(auth: AuthContext) {
    const [memberships, profiles] = await Promise.all([
      this.prisma.membership.findMany({ where: { companyId: auth.companyId, status: 'ACTIVE', role: { not: 'ADMIN' } }, include: { user: { select: { id: true, displayName: true } } }, orderBy: { joinedAt: 'asc' } }),
      this.prisma.employeeSalaryProfile.findMany({ where: { companyId: auth.companyId } }),
    ])
    const memberIds = new Set(memberships.map((m) => m.user.id))
    const byUser = new Map(profiles.filter((p) => memberIds.has(p.userId)).map((p) => [p.userId, p]))
    return memberships.map((m) => {
      const p = byUser.get(m.user.id)
      return { userId: m.user.id, name: m.user.displayName, role: m.role.toLowerCase(), profile: p ? this.profileToJson(p) : null }
    })
  }

  async myProfile(auth: AuthContext) {
    if (auth.role === 'admin') return { profile: null }
    const p = await this.prisma.employeeSalaryProfile.findUnique({ where: { companyId_userId: { companyId: auth.companyId, userId: auth.userId } } })
    return { profile: p ? this.profileToJson(p) : null }
  }

  async upsertProfile(auth: AuthContext, targetUserId: string, input: ProfileInput, requestId?: string) {
    const membership = await this.prisma.membership.findFirst({ where: { companyId: auth.companyId, userId: targetUserId, status: 'ACTIVE' } })
    if (!membership) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: '该成员不在当前公司在职名单中' })
    if (membership.role === 'ADMIN') throw new BadRequestException({ code: 'ADMIN_NOT_IN_PAYROLL', message: 'admin 为系统维护与开发测试账号，不纳入员工薪资档案与薪酬核算' })
    const base = input.baseSalary
    const socialBase = input.socialBase ?? base
    const housingBase = input.housingBase ?? base
    const data = {
      employeeType: input.employeeType, baseSalaryCents: yuanToCents(base),
      socialBaseCents: yuanToCents(socialBase), housingBaseCents: yuanToCents(housingBase),
      extraDeductionCents: yuanToCents(input.extraDeduction || 0), otherDeductionCents: yuanToCents(input.otherDeduction || 0),
      notes: (input.notes || '').trim(),
    }
    const row = await this.prisma.employeeSalaryProfile.upsert({
      where: { companyId_userId: { companyId: auth.companyId, userId: targetUserId } },
      create: { companyId: auth.companyId, userId: targetUserId, ...data },
      update: data,
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'payroll.profile.upsert', entityType: 'EmployeeSalaryProfile', entityId: row.id, afterJson: toJsonValue({ targetUserId, baseSalary: input.baseSalary, employeeType: input.employeeType }), requestId: requestId || null },
    })
    return { userId: targetUserId, profile: this.profileToJson(row) }
  }

  private recordToJson(r: NonNullable<Awaited<ReturnType<PrismaService['payrollRecord']['findUnique']>>>) {
    return {
      id: r.id, userId: r.userId, name: r.employeeNameSnapshot, period: r.period, employeeType: r.employeeType,
      gross: toYuan(r.grossCents), pension: toYuan(r.pensionCents), medical: toYuan(r.medicalCents),
      unemployment: toYuan(r.unemploymentCents), socialInsurance: toYuan(r.socialInsuranceCents),
      housingFund: toYuan(r.housingFundCents), extraDeduction: toYuan(r.extraDeductionCents),
      otherDeduction: toYuan(r.otherDeductionCents), cumulativeIncome: toYuan(r.cumulativeIncomeCents),
      cumulativeDeduction: toYuan(r.cumulativeDeductionCents), taxableIncome: toYuan(r.taxableIncomeCents),
      tax: toYuan(r.taxCents), net: toYuan(r.netCents), companyHousingFund: toYuan(r.companyHousingFundCents),
      status: r.status, statusLabel: r.status === 'PAID' ? '已发放' : r.status === 'CANCELLED' ? '已作废' : '核算中',
      paymentDate: r.paymentDate ? r.paymentDate.toISOString().slice(0, 10) : '',
    }
  }

  private async nonAdminUserIds(companyId: string) {
    const admins = await this.prisma.membership.findMany({ where: { companyId, role: 'ADMIN' }, select: { userId: true } })
    return admins.map((a) => a.userId)
  }

  async listRecords(auth: AuthContext, period?: string) {
    const adminIds = await this.nonAdminUserIds(auth.companyId)
    const rows = await this.prisma.payrollRecord.findMany({
      where: { companyId: auth.companyId, status: { not: 'CANCELLED' }, ...(adminIds.length ? { userId: { notIn: adminIds } } : {}), ...(period ? { period } : {}) },
      orderBy: [{ period: 'desc' }, { createdAt: 'asc' }],
    })
    return rows.map((r) => this.recordToJson(r))
  }

  async myRecords(auth: AuthContext, year?: string) {
    if (auth.role === 'admin') return []
    const rows = await this.prisma.payrollRecord.findMany({
      where: { companyId: auth.companyId, userId: auth.userId, status: { not: 'CANCELLED' }, ...(year ? { period: { startsWith: `${year}-` } } : {}) },
      orderBy: { period: 'desc' },
      take: 36,
    })
    return rows.map((r) => this.recordToJson(r))
  }

  async calculateMonth(auth: AuthContext, input: CalculateMonthInput, requestId?: string) {
    const year = input.period.slice(0, 4)
    const adminRows = await this.prisma.membership.findMany({ where: { companyId: auth.companyId, role: 'ADMIN' }, select: { userId: true } })
    const adminIds = new Set(adminRows.map((m) => m.userId))
    const [rates, allProfiles] = await Promise.all([
      this.loadRates(auth.companyId),
      this.prisma.employeeSalaryProfile.findMany({ where: { companyId: auth.companyId } }),
    ])
    const profiles = allProfiles.filter((p) => !adminIds.has(p.userId))
    const targetProfiles = input.userIds?.length ? profiles.filter((p) => input.userIds!.includes(p.userId)) : profiles.filter((p) => p.baseSalaryCents > 0n)
    const userIds = targetProfiles.map((p) => p.userId)
    const memberships = await this.prisma.membership.findMany({
      where: { companyId: auth.companyId, userId: { in: userIds } },
      include: { user: { select: { id: true, displayName: true } } },
    })
    const nameMap = new Map(memberships.map((m) => [m.user.id, m.user.displayName]))
    const priorRecords = await this.prisma.payrollRecord.findMany({
      where: { companyId: auth.companyId, userId: { in: userIds }, status: { not: 'CANCELLED' }, period: { lt: input.period, gte: `${year}-01` } },
    })
    const priorByUser = new Map<string, typeof priorRecords>()
    for (const rec of priorRecords) {
      const list = priorByUser.get(rec.userId) || []
      list.push(rec)
      priorByUser.set(rec.userId, list)
    }

    const updatedIds: string[] = []
    const skipped: Array<{ userId: string; name: string; reason: string }> = []
    await this.prisma.$transaction(async (tx) => {
      for (const p of targetProfiles) {
        const name = nameMap.get(p.userId) || '员工'
        const existing = await tx.payrollRecord.findUnique({ where: { companyId_userId_period: { companyId: auth.companyId, userId: p.userId, period: input.period } } })
        if (existing && existing.status === 'PAID') {
          skipped.push({ userId: p.userId, name, reason: '该月工资已发放，如需调整请先「撤销发放」再重新核算' })
          continue
        }
        const prior = priorByUser.get(p.userId) || []
        const overrideYuan = input.overrides?.[p.userId]
        const grossCents = overrideYuan !== undefined ? Math.round(overrideYuan * 100) : Number(p.baseSalaryCents)
        const socialBaseCents = Number(p.socialBaseCents) || grossCents
        const housingBaseCents = Number(p.housingBaseCents) || grossCents
        const r = calcMonthlyPayroll({
          employeeType: p.employeeType as 'REGULAR' | 'LABOR',
          grossCents, socialBaseCents, housingBaseCents,
          extraDeductionCents: Number(p.extraDeductionCents), otherDeductionCents: Number(p.otherDeductionCents),
          priorGrossCents: prior.reduce((s, x) => s + Number(x.grossCents), 0),
          priorTaxPaidCents: prior.reduce((s, x) => s + Number(x.taxCents), 0),
          priorDeductionsCents: prior.reduce((s, x) => s + Number(x.socialInsuranceCents) + Number(x.housingFundCents) + Number(x.extraDeductionCents), 0),
          priorMonthsCount: prior.length,
        }, rates)

        const centsData = {
          employeeNameSnapshot: name, employeeType: p.employeeType, grossCents: BigInt(grossCents),
          pensionCents: BigInt(r.pensionCents), medicalCents: BigInt(r.medicalCents), unemploymentCents: BigInt(r.unemploymentCents),
          socialInsuranceCents: BigInt(r.socialInsuranceCents), housingFundCents: BigInt(r.housingFundCents),
          extraDeductionCents: BigInt(r.extraDeductionCents), otherDeductionCents: BigInt(r.otherDeductionCents),
          cumulativeIncomeCents: BigInt(r.cumulativeIncomeCents), cumulativeDeductionCents: BigInt(r.cumulativeDeductionCents),
          taxableIncomeCents: BigInt(r.taxableIncomeCents), taxCents: BigInt(r.taxCents), netCents: BigInt(r.netCents),
          companyHousingFundCents: BigInt(r.companyHousingFundCents), status: 'DRAFT', paymentDate: null, paidAt: null,
        }
        const saved = await tx.payrollRecord.upsert({
          where: { companyId_userId_period: { companyId: auth.companyId, userId: p.userId, period: input.period } },
          create: { companyId: auth.companyId, userId: p.userId, period: input.period, createdById: auth.userId, ...centsData },
          update: { ...centsData, updatedAt: new Date() },
        })
        updatedIds.push(saved.id)
      }
      await tx.auditLog.create({
        data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'payroll.calculate_month', entityType: 'PayrollRecord', entityId: `period-${input.period}`, afterJson: toJsonValue({ period: input.period, updatedIds, skipped }), requestId: requestId || null },
      })
    })
    const records = await this.prisma.payrollRecord.findMany({ where: { id: { in: updatedIds } } })
    return { updatedCount: updatedIds.length, skipped, records: records.map((r) => this.recordToJson(r)) }
  }

  async updateRecordStatus(auth: AuthContext, id: string, action: 'PAID' | 'UNDO_PAID' | 'CANCEL', paymentDate?: string, requestId?: string) {
    const r = await this.prisma.payrollRecord.findFirst({ where: { id, companyId: auth.companyId } })
    if (!r) throw new NotFoundException({ code: 'PAYROLL_NOT_FOUND', message: '工资记录不存在' })

    if (action === 'PAID' && r.status !== 'PAID') {
      if (r.status === 'CANCELLED') throw new ConflictException({ code: 'PAYROLL_CANCELLED', message: '已作废工资记录不能标记发放，请重新核算生成' })
      const dateStr = paymentDate || new Date().toISOString().slice(0, 10)
      await this.prisma.$transaction(async (tx) => {
        await tx.payrollRecord.update({ where: { id }, data: { status: 'PAID', paidAt: new Date(), paymentDate: dateToUtcMidnight(dateStr) } })
        // 工资实发计入公司现金流支出（与报销打款一致的自动入账，重复发放用 upsert 防重）
        await tx.cashFlowEntry.upsert({
          where: { companyId_sourceType_sourceId: { companyId: auth.companyId, sourceType: 'PAYROLL', sourceId: r.id } },
          create: {
            companyId: auth.companyId, direction: 'EXPENSE', amountCents: r.netCents, entryDate: dateToUtcMidnight(dateStr),
            category: '工资薪酬', title: `${r.period} 工资实发（${r.employeeNameSnapshot}）`, counterparty: r.employeeNameSnapshot,
            sourceType: 'PAYROLL', sourceId: r.id, createdById: auth.userId,
          },
          update: { deletedAt: null, amountCents: r.netCents, entryDate: dateToUtcMidnight(dateStr) },
        })
        await tx.notification.create({
          data: { companyId: auth.companyId, recipientUserId: r.userId, title: `${r.period} 工资已发放`, body: `税前 ¥${toYuan(r.grossCents).toFixed(2)}，个税 ¥${toYuan(r.taxCents).toFixed(2)}，实发 ¥${toYuan(r.netCents).toFixed(2)}`, link: '/payroll' },
        })
      })
    } else if (action === 'UNDO_PAID' && r.status === 'PAID') {
      await this.prisma.$transaction(async (tx) => {
        await tx.payrollRecord.update({ where: { id }, data: { status: 'DRAFT', paidAt: null, paymentDate: null } })
        await tx.cashFlowEntry.updateMany({ where: { companyId: auth.companyId, sourceType: 'PAYROLL', sourceId: r.id }, data: { deletedAt: new Date() } })
      })
    } else if (action === 'CANCEL' && r.status !== 'CANCELLED') {
      await this.prisma.$transaction(async (tx) => {
        await tx.payrollRecord.update({ where: { id }, data: { status: 'CANCELLED', paidAt: null } })
        await tx.cashFlowEntry.updateMany({ where: { companyId: auth.companyId, sourceType: 'PAYROLL', sourceId: r.id }, data: { deletedAt: new Date() } })
      })
    }
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: `payroll.record.${action.toLowerCase()}`, entityType: 'PayrollRecord', entityId: id, beforeJson: toJsonValue({ status: r.status }), afterJson: toJsonValue({ status: action }), requestId: requestId || null },
    })
    const updated = await this.prisma.payrollRecord.findUniqueOrThrow({ where: { id } })
    return this.recordToJson(updated)
  }

  async exportWorkbook(auth: AuthContext, period: string) {
    const adminIds = await this.nonAdminUserIds(auth.companyId)
    const rows = await this.prisma.payrollRecord.findMany({
      where: { companyId: auth.companyId, period, status: { in: ['DRAFT', 'PAID'] }, ...(adminIds.length ? { userId: { notIn: adminIds } } : {}) },
      orderBy: { employeeNameSnapshot: 'asc' },
    })
    const wb = new ExcelJS.Workbook()
    wb.creator = '明晰财务'
    const bank = wb.addWorksheet('银行代发模板')
    bank.getColumn(1).width = 18; bank.getColumn(2).width = 18; bank.getColumn(3).width = 28
    bank.getRow(1).values = ['户名', '实发金额（元）', '备注']
    bank.getRow(1).font = { bold: true }
    let totalNet = 0
    rows.forEach((r, i) => {
      totalNet += toYuan(r.netCents)
      const row = bank.getRow(i + 2)
      row.values = [r.employeeNameSnapshot, toYuan(r.netCents), `${period} 工资`]
      row.getCell(2).numFmt = '#,##0.00'
    })
    const sumRow = bank.getRow(rows.length + 2)
    sumRow.getCell(1).value = '合计'; sumRow.getCell(1).font = { bold: true }
    sumRow.getCell(2).value = Math.round(totalNet * 100) / 100; sumRow.getCell(2).numFmt = '#,##0.00'; sumRow.getCell(2).font = { bold: true }

    const detail = wb.addWorksheet('工资条明细')
    const headers = ['姓名', '发放月份', '类型', '税前金额', '养老个人', '医疗个人', '失业个人', '个人社保合计', '个人公积金', '专项附加扣除', '其他扣款', '累计应纳税所得额', '本月个税', '实发工资', '公司公积金参考', '状态']
    detail.getRow(1).values = headers
    detail.getRow(1).font = { bold: true }
    detail.columns.forEach((c, idx) => { c.width = idx === 0 || idx === 2 ? 16 : 13 })
    rows.forEach((r, i) => {
      const j = this.recordToJson(r)
      detail.getRow(i + 2).values = [j.name, j.period, j.employeeType === 'LABOR' ? '劳务报酬' : '正式工', j.gross, j.pension, j.medical, j.unemployment, j.socialInsurance, j.housingFund, j.extraDeduction, j.otherDeduction, j.taxableIncome, j.tax, j.net, j.companyHousingFund, j.statusLabel]
    })
    return Buffer.from(await wb.xlsx.writeBuffer())
  }
}
