import { ForbiddenException, Injectable } from '@nestjs/common'
import ExcelJS from 'exceljs'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { canViewDepartmentBudget } from '../../common/permissions'
import { centsToYuan } from '../ledger/ledger.rules'
import { budgetPeriodRange, budgetUsage } from './budgets.service'

export function pctChange(current: number, previous: number): number | null {
  if (!(previous > 0)) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

export interface BudgetTrendInput {
  year?: number
  month?: number
}

function focusWindow(year: number, month: number) {
  const focusMonth = month >= 1 && month <= 12 ? month : 12
  const prevMonthRange = focusMonth === 1
    ? { start: new Date(Date.UTC(year - 1, 11, 1)), end: new Date(Date.UTC(year, 0, 1)) }
    : budgetPeriodRange(year, focusMonth - 1)
  return {
    focusMonth,
    focusRange: budgetPeriodRange(year, focusMonth),
    prevMonthRange,
    prevYearMonthRange: budgetPeriodRange(year - 1, focusMonth),
    prevYearRange: { start: new Date(Date.UTC(year - 1, 0, 1)), end: new Date(Date.UTC(year, 0, 1)) },
  }
}

@Injectable()
export class BudgetAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  private async activeScopeDepartments(auth: AuthContext) {
    if (!canViewDepartmentBudget(auth)) {
      throw new ForbiddenException({ code: 'BUDGET_VIEW_FORBIDDEN', message: '当前身份没有查看预算的权限' })
    }
    const isGlobal = auth.role === 'finance' || auth.role === 'boss'
    const departments = await this.prisma.department.findMany({
      where: { companyId: auth.companyId, active: true, ...(isGlobal ? {} : { id: auth.departmentId || '' }) },
      orderBy: { createdAt: 'asc' },
    })
    if (!isGlobal && departments.length === 0) {
      throw new ForbiddenException({ code: 'BUDGET_VIEW_FORBIDDEN', message: '所属部门已停用或不存在，暂不可查看预算' })
    }
    return { isGlobal, departments }
  }

  async trend(auth: AuthContext, input: BudgetTrendInput) {
    const { isGlobal, departments } = await this.activeScopeDepartments(auth)
    const now = new Date()
    const year = input.year ?? now.getFullYear()
    const month = input.month ?? (now.getMonth() + 1)
    const { focusMonth, prevMonthRange, prevYearMonthRange, prevYearRange } = focusWindow(year, month)
    const yearStart = new Date(Date.UTC(year, 0, 1))
    const yearEnd = new Date(Date.UTC(year + 1, 0, 1))
    const departmentIds = departments.map((d) => d.id)

    const sumsWhere = (extra: object) => ({ companyId: auth.companyId, deletedAt: null, ...extra })

    const [budgetRows, companyRecord, monthDayRows, prevMonthGroups, prevYearMonthGroups, prevYearGroups] = await Promise.all([
      this.prisma.departmentBudget.findMany({ where: { companyId: auth.companyId, year, departmentId: { in: departmentIds } } }),
      isGlobal ? this.prisma.company.findUnique({ where: { id: auth.companyId } }) : Promise.resolve(null),
      this.prisma.expense.groupBy({
        by: ['departmentId', 'expenseDate'],
        where: sumsWhere({ expenseDate: { gte: yearStart, lt: yearEnd } }),
        _sum: { amountCents: true },
      }),
      this.prisma.expense.groupBy({ by: ['departmentId'], where: sumsWhere({ expenseDate: { gte: prevMonthRange.start, lt: prevMonthRange.end } }), _sum: { amountCents: true } }),
      this.prisma.expense.groupBy({ by: ['departmentId'], where: sumsWhere({ expenseDate: { gte: prevYearMonthRange.start, lt: prevYearMonthRange.end } }), _sum: { amountCents: true } }),
      this.prisma.expense.groupBy({ by: ['departmentId'], where: sumsWhere({ expenseDate: { gte: prevYearRange.start, lt: prevYearRange.end } }), _sum: { amountCents: true } }),
    ])

    const budgetMap = new Map<string, number>()
    for (const row of budgetRows) budgetMap.set(`${row.departmentId}:${row.month}`, centsToYuan(row.budgetCents))

    const deptMonthlyCents = new Map<string, number[]>()
    const companyMonthCents = new Map<number, number>()
    for (const row of monthDayRows) {
      const m = row.expenseDate.getUTCMonth() + 1
      const cents = Number(row._sum.amountCents || 0n)
      companyMonthCents.set(m, (companyMonthCents.get(m) || 0) + cents)
      if (row.departmentId && departmentIds.includes(row.departmentId)) {
        if (!deptMonthlyCents.has(row.departmentId)) deptMonthlyCents.set(row.departmentId, Array(12).fill(0))
        deptMonthlyCents.get(row.departmentId)![m - 1] += cents
      }
    }

    const sumGroupsFor = (groups: Array<{ departmentId: string | null; _sum: { amountCents: bigint | null } }>, deptId?: string) =>
      centsToYuan(groups
        .filter((g) => deptId === undefined || g.departmentId === deptId)
        .reduce((sum, g) => sum + (g._sum.amountCents || 0n), 0n))

    let companyView: ReturnType<typeof buildSeries> | null = null
    if (isGlobal && companyRecord) {
      const monthlyBudget = centsToYuan(companyRecord.monthlyBudgetCents)
      companyView = buildSeries({
        monthlyBudgets: Array.from({ length: 12 }, () => monthlyBudget),
        monthlySpent: Array.from({ length: 12 }, (_, i) => (companyMonthCents.get(i + 1) || 0) / 100),
        annualBudget: centsToYuan(companyRecord.annualBudgetCents),
        focusMonth,
        prevMonthSpent: sumGroupsFor(prevMonthGroups),
        prevYearMonthSpent: sumGroupsFor(prevYearMonthGroups),
        prevYearSpent: sumGroupsFor(prevYearGroups),
      })
    }

    const departmentViews = departments.map((department) => {
      const centsPerMonth = deptMonthlyCents.get(department.id) || Array(12).fill(0)
      return {
        departmentId: department.id,
        departmentName: department.name,
        ...buildSeries({
          monthlyBudgets: Array.from({ length: 12 }, (_, i) => budgetMap.get(`${department.id}:${i + 1}`) ?? 0),
          monthlySpent: centsPerMonth.map((c) => c / 100),
          annualBudget: budgetMap.get(`${department.id}:0`) ?? 0,
          focusMonth,
          prevMonthSpent: sumGroupsFor(prevMonthGroups, department.id),
          prevYearMonthSpent: sumGroupsFor(prevYearMonthGroups, department.id),
          prevYearSpent: sumGroupsFor(prevYearGroups, department.id),
        }),
      }
    })

    return {
      scope: isGlobal ? ('company' as const) : ('department' as const),
      canEdit: isGlobal,
      year,
      month,
      focusMonth,
      focusLabel: `${year} 年 ${focusMonth} 月`,
      ...(companyView ? { company: companyView } : {}),
      departments: departmentViews,
    }
  }

  async exportWorkbook(auth: AuthContext, input: BudgetTrendInput) {
    const data = await this.trend(auth, input)
    const isGlobal = data.scope === 'company'
    const wb = new ExcelJS.Workbook()
    wb.creator = auth.name
    wb.created = new Date()

    const headerFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5EFE8' } }
    const styleHeader = (ws: ExcelJS.Worksheet) => {
      ws.getRow(1).font = { bold: true }
      ws.getRow(1).fill = headerFill
      ws.getRow(1).alignment = { vertical: 'middle', horizontal: 'center' }
      ws.getRow(1).height = 24
    }

    const summary = wb.addWorksheet('预算执行汇总')
    summary.columns = [
      { header: '范围', key: 'scope', width: 10 },
      { header: '名称', key: 'name', width: 22 },
      { header: '年度预算（元）', key: 'annualBudget', width: 16 },
      { header: '年度费用（元）', key: 'annualSpent', width: 16 },
      { header: '上年费用（元）', key: 'prevYearSpent', width: 16 },
      { header: '年度同比（%）', key: 'annualYoy', width: 14 },
      { header: `${data.focusMonth}月预算（元）`, key: 'monthBudget', width: 16 },
      { header: `${data.focusMonth}月费用（元）`, key: 'monthSpent', width: 16 },
      { header: '上月费用（元）', key: 'prevMonthSpent', width: 16 },
      { header: '环比（%）', key: 'mom', width: 12 },
      { header: '去年同期费用（元）', key: 'prevYearMonthSpent', width: 18 },
      { header: '同比（%）', key: 'yoy', width: 12 },
      { header: '当月使用率（%）', key: 'usagePct', width: 16 },
    ]
    styleHeader(summary)
    const pushSummaryRow = (scopeLabel: string, name: string, item: ReturnType<typeof buildSeries>) => {
      summary.addRow({
        scope: scopeLabel,
        name,
        annualBudget: item.annual.budget,
        annualSpent: item.annual.spent,
        prevYearSpent: item.annual.prevYearSpent,
        annualYoy: item.annual.yoyPct,
        monthBudget: item.focus.budget,
        monthSpent: item.focus.spent,
        prevMonthSpent: item.focus.prevMonthSpent,
        mom: item.focus.momPct,
        prevYearMonthSpent: item.focus.prevYearMonthSpent,
        yoy: item.focus.yoyPct,
        usagePct: item.focus.usagePct,
      })
    }
    if (data.company) pushSummaryRow('公司', '公司整体汇总', data.company)
    for (const dept of data.departments) pushSummaryRow('部门', dept.departmentName, dept)

    const detail = wb.addWorksheet('月度趋势明细')
    detail.columns = [
      { header: '范围', key: 'scope', width: 10 },
      { header: '名称', key: 'name', width: 22 },
      { header: '月份', key: 'month', width: 10 },
      { header: '月度预算（元）', key: 'budget', width: 16 },
      { header: '月度费用（元）', key: 'spent', width: 16 },
      { header: '剩余额度（元）', key: 'remaining', width: 16 },
      { header: '使用率（%）', key: 'usagePct', width: 14 },
      { header: '执行状态', key: 'status', width: 14 },
    ]
    styleHeader(detail)
    const pushMonthly = (scopeLabel: string, name: string, monthly: ReturnType<typeof buildSeries>['monthly']) => {
      for (const row of monthly) {
        detail.addRow({
          scope: scopeLabel, name, month: `${row.month} 月`, budget: row.budget, spent: row.spent, remaining: row.remaining, usagePct: row.usagePct,
          status: !row.hasBudget ? '未设置预算' : row.overBudget ? '超出预算' : '预算内',
        })
      }
    }
    if (data.company) pushMonthly('公司', '公司整体汇总', data.company.monthly)
    for (const dept of data.departments) pushMonthly('部门', dept.departmentName, dept.monthly)

    for (const ws of [summary, detail]) {
      ws.views = [{ state: 'frozen', ySplit: 1 }]
      ws.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return
        row.eachCell((cell) => {
          if (typeof cell.value === 'number') cell.numFmt = '#,##0.00'
        })
      })
    }

    const buffer = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer)
    const periodSuffix = data.month === 0 ? '年度' : `${data.month}月`
    return {
      buffer,
      fileName: isGlobal ? `预算执行报表_${data.year}年${periodSuffix}.xlsx` : `部门预算执行_${data.departments[0]?.departmentName || ''}_${data.year}年${periodSuffix}.xlsx`,
    }
  }
}

function buildSeries(args: {
  monthlyBudgets: number[]
  monthlySpent: number[]
  annualBudget: number
  focusMonth: number
  prevMonthSpent: number
  prevYearMonthSpent: number
  prevYearSpent: number
}) {
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const budget = args.monthlyBudgets[i]
    const spent = args.monthlySpent[i]
    return { month: i + 1, budget, spent, ...budgetUsage(budget, spent) }
  })
  const yearSpent = monthly.reduce((sum, row) => sum + row.spent, 0)
  const annual = { budget: args.annualBudget, spent: yearSpent, ...budgetUsage(args.annualBudget, yearSpent), prevYearSpent: args.prevYearSpent, yoyPct: pctChange(yearSpent, args.prevYearSpent) }
  const focusRow = monthly[args.focusMonth - 1]
  const focus = {
    ...focusRow,
    prevMonthSpent: args.prevMonthSpent,
    prevYearMonthSpent: args.prevYearMonthSpent,
    momPct: pctChange(focusRow.spent, args.prevMonthSpent),
    yoyPct: pctChange(focusRow.spent, args.prevYearMonthSpent),
  }
  return { monthly, annual, focus }
}
