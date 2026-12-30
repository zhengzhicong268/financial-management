import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { canEditDepartmentBudget, canViewDepartmentBudget } from '../../common/permissions'
import { centsToYuan } from '../ledger/ledger.rules'
import { yuanToCents } from '../ledger/ledger.schemas'
import { toJsonValue } from '../../common/json'
import { budgetPeriodRange, periodLabelOf } from './budget-rules'

export { budgetPeriodRange }

export interface BudgetPeriodInput {
  year?: number
  month?: number
}

export interface DepartmentBudgetUpsertInput {
  year: number
  month: number
  budget: number
  warnPct?: number
  hardBlock?: boolean
}

export function budgetUsage(budget: number, spent: number) {
  return {
    remaining: budget > 0 ? Math.max(budget - spent, 0) : 0,
    usagePct: budget > 0 ? Math.min(999, Math.round((spent / budget) * 1000) / 10) : 0,
    overBudget: budget > 0 && spent > budget,
    hasBudget: budget > 0,
  }
}

@Injectable()
export class BudgetsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(auth: AuthContext, input: BudgetPeriodInput) {
    const canEdit = canEditDepartmentBudget(auth)
    if (!canViewDepartmentBudget(auth)) throw new ForbiddenException({ code: 'BUDGET_VIEW_FORBIDDEN', message: '当前身份没有查看预算的权限' })
    const now = new Date()
    const year = input.year ?? now.getFullYear()
    const month = input.month ?? (now.getMonth() + 1)
    const { start, end } = budgetPeriodRange(year, month)
    const departmentWhere = canEdit ? { companyId: auth.companyId, active: true } : { companyId: auth.companyId, active: true, id: auth.departmentId || '' }
    const [departments, company] = await Promise.all([
      this.prisma.department.findMany({ where: departmentWhere, orderBy: { createdAt: 'asc' } }),
      canEdit ? this.prisma.company.findUniqueOrThrow({ where: { id: auth.companyId } }) : Promise.resolve(null),
    ])
    if (!canEdit && departments.length === 0) throw new ForbiddenException({ code: 'BUDGET_VIEW_FORBIDDEN', message: '所属部门已停用或不存在，暂不可查看部门预算' })
    const departmentIds = departments.map((item) => item.id)
    const [budgets, spentRows] = await Promise.all([
      this.prisma.departmentBudget.findMany({ where: { companyId: auth.companyId, year, month, departmentId: { in: departmentIds } } }),
      this.prisma.expense.groupBy({
        by: ['departmentId'],
        where: { companyId: auth.companyId, deletedAt: null, departmentId: { in: departmentIds }, expenseDate: { gte: start, lt: end } },
        _sum: { amountCents: true },
      }),
    ])
    const budgetMap = new Map(budgets.map((item) => [item.departmentId, item]))
    const spentMap = new Map(spentRows.map((item) => [item.departmentId, item._sum.amountCents ? Number(item._sum.amountCents) / 100 : 0]))
    const departmentViews = departments.map((department) => {
      const row = budgetMap.get(department.id)
      const budget = row ? Number(row.budgetCents) / 100 : 0
      const spent = spentMap.get(department.id) ?? 0
      const warnPct = row?.warnPct ?? 80
      return {
        departmentId: department.id, departmentName: department.name, budget, spent, warnPct,
        hardBlock: row?.hardBlock ?? false,
        warning: budget > 0 && spent * 100 >= budget * warnPct,
        ...budgetUsage(budget, spent),
      }
    })

    let companyView: { monthlyBudget: number; annualBudget: number; budget: number; spent: number; remaining: number; usagePct: number; overBudget: boolean; hasBudget: boolean } | null = null
    if (canEdit && company) {
      const monthlyBudget = centsToYuan(company.monthlyBudgetCents)
      const annualBudget = centsToYuan(company.annualBudgetCents)
      const budget = month === 0 ? annualBudget : monthlyBudget
      const spentAggregate = await this.prisma.expense.aggregate({
        where: { companyId: auth.companyId, deletedAt: null, expenseDate: { gte: start, lt: end } },
        _sum: { amountCents: true },
      })
      const spent = centsToYuan(spentAggregate._sum.amountCents || 0n)
      companyView = { monthlyBudget, annualBudget, budget, spent, ...budgetUsage(budget, spent) }
    }

    return {
      scope: canEdit ? 'company' : 'department',
      canEdit,
      period: { year, month, label: month === 0 ? `${year} 年度` : `${year} 年 ${month} 月` },
      ...(companyView ? { company: companyView } : {}),
      departments: departmentViews,
    }
  }

  async upsertDepartmentBudget(auth: AuthContext, departmentId: string, input: DepartmentBudgetUpsertInput, requestId?: string) {
    const department = await this.prisma.department.findFirst({ where: { id: departmentId, companyId: auth.companyId } })
    if (!department) throw new BadRequestException({ code: 'DEPARTMENT_NOT_FOUND', message: '部门不存在或不属于当前公司' })
    if (!department.active) throw new BadRequestException({ code: 'DEPARTMENT_INACTIVE', message: '已停用部门不能新增或修改预算，请先恢复部门' })
    const budgetCents = yuanToCents(input.budget)
    const where = { companyId_departmentId_year_month: { companyId: auth.companyId, departmentId, year: input.year, month: input.month } }
    const before = await this.prisma.departmentBudget.findUnique({ where })
    const row = await this.prisma.departmentBudget.upsert({
      where,
      create: {
        companyId: auth.companyId, departmentId, year: input.year, month: input.month, budgetCents, updatedById: auth.userId,
        warnPct: input.warnPct ?? 80, hardBlock: input.hardBlock ?? false,
      },
      update: {
        budgetCents, updatedById: auth.userId,
        ...(input.warnPct !== undefined ? { warnPct: input.warnPct } : {}),
        ...(input.hardBlock !== undefined ? { hardBlock: input.hardBlock } : {}),
      },
    })
    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId, actorUserId: auth.userId, action: before ? 'department_budget.update' : 'department_budget.create',
        entityType: 'DepartmentBudget', entityId: row.id,
        beforeJson: before ? toJsonValue({ year: before.year, month: before.month, budget: centsToYuan(before.budgetCents), warnPct: before.warnPct, hardBlock: before.hardBlock }) : undefined,
        afterJson: toJsonValue({ department: department.name, year: row.year, month: row.month, label: periodLabelOf(row.year, row.month), budget: input.budget, warnPct: row.warnPct, hardBlock: row.hardBlock }), requestId: requestId || null,
      },
    })
    return { id: row.id, departmentId, departmentName: department.name, year: row.year, month: row.month, budget: centsToYuan(row.budgetCents), warnPct: row.warnPct, hardBlock: row.hardBlock }
  }
}
