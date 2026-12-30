import { ConflictException, ForbiddenException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'

type Tx = Prisma.TransactionClient

export function budgetPeriodRange(year: number, month: number): { start: Date; end: Date } {
  if (month === 0) return { start: new Date(Date.UTC(year, 0, 1)), end: new Date(Date.UTC(year + 1, 0, 1)) }
  return { start: new Date(Date.UTC(year, month - 1, 1)), end: new Date(Date.UTC(year, month, 1)) }
}

export function periodLabelOf(year: number, month: number) {
  return month === 0 ? `${year} 年度` : `${year} 年 ${month} 月`
}

export async function lockDepartmentBudgets(tx: Tx, companyId: string, departmentId: string, year: number, months: number[]) {
  const uniqueMonths = [...new Set(months)].sort((a, b) => a - b)
  if (!uniqueMonths.length) return []
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "department_budgets" WHERE "companyId" = ${companyId}::uuid AND "departmentId" = ${departmentId}::uuid AND "year" = ${year} AND "month" IN (${Prisma.join(uniqueMonths)}) ORDER BY "month" ASC FOR UPDATE`,
  )
  return tx.departmentBudget.findMany({
    where: { companyId, departmentId, year, month: { in: uniqueMonths } },
    orderBy: { month: 'asc' },
  })
}

export async function lockOrCreateDepartmentBudget(tx: Tx, companyId: string, departmentId: string, year: number, month: number, updatedById: string) {
  await tx.$executeRaw(
    Prisma.sql`INSERT INTO "department_budgets" ("id", "companyId", "departmentId", "year", "month", "budgetCents", "updatedById", "createdAt", "updatedAt") VALUES (gen_random_uuid(), ${companyId}::uuid, ${departmentId}::uuid, ${year}, ${month}, 0, ${updatedById}::uuid, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT ("companyId", "departmentId", "year", "month") DO NOTHING`,
  )
  const rows = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT "id" FROM "department_budgets" WHERE "companyId" = ${companyId}::uuid AND "departmentId" = ${departmentId}::uuid AND "year" = ${year} AND "month" = ${month} FOR UPDATE`,
  )
  const id = rows[0]?.id
  if (!id) throw new Error('锁定部门预算失败')
  return tx.departmentBudget.findUniqueOrThrow({ where: { id } })
}

interface DepartmentBudgetContext {
  departmentId: string
  departmentName: string
  year: number
  budgets: Array<{ id: string; month: number; budgetCents: bigint; warnPct: number; hardBlock: boolean }>
  spentByMonth: Map<number, bigint>
}

export async function lockAndLoadDepartmentBudgetContext(
  tx: Tx,
  companyId: string,
  departmentId: string | null,
  expenseDate: Date,
): Promise<DepartmentBudgetContext | null> {
  if (!departmentId) return null
  const department = await tx.department.findFirst({ where: { id: departmentId, companyId, active: true } })
  if (!department) return null
  const year = expenseDate.getUTCFullYear()
  const month = expenseDate.getUTCMonth() + 1
  const budgets = await lockDepartmentBudgets(tx, companyId, departmentId, year, [0, month])
  const spentByMonth = new Map<number, bigint>()
  for (const budget of budgets) {
    const { start, end } = budgetPeriodRange(year, budget.month)
    const agg = await tx.expense.aggregate({
      where: { companyId, departmentId, deletedAt: null, expenseDate: { gte: start, lt: end } },
      _sum: { amountCents: true },
    })
    spentByMonth.set(budget.month, agg._sum.amountCents || 0n)
  }
  return {
    departmentId,
    departmentName: department.name,
    year,
    budgets,
    spentByMonth,
  }
}

export async function emitDepartmentBudgetWarnings(tx: Tx, companyId: string, context: DepartmentBudgetContext) {
  const recipients = await tx.membership.findMany({
    where: {
      companyId,
      status: 'ACTIVE',
      OR: [
        { role: { in: ['FINANCE', 'BOSS'] } },
        { departmentId: context.departmentId, isDepartmentManager: true },
      ],
    },
    select: { userId: true },
  })
  const recipientIds = [...new Set(recipients.map((item) => item.userId))]
  if (!recipientIds.length) return

  for (const row of context.budgets) {
    if (row.budgetCents <= 0n) continue
    const spent = context.spentByMonth.get(row.month) || 0n
    const threshold = (row.budgetCents * BigInt(row.warnPct)) / 100n
    const isOver = spent > row.budgetCents
    if (!isOver && spent < threshold) continue
    const label = periodLabelOf(context.year, row.month)
    const title = isOver ? `部门预算超支提醒：${context.departmentName}（${label}）` : `部门预算预警：${context.departmentName}（${label}）`
    const existing = await tx.notification.findFirst({ where: { companyId, category: 'BUDGET', departmentId: context.departmentId, title }, select: { id: true } })
    if (existing) continue
    const budgetYuan = (Number(row.budgetCents) / 100).toFixed(2)
    const spentYuan = (Number(spent) / 100).toFixed(2)
    const usagePct = (Number((spent * 1000n) / row.budgetCents) / 10).toFixed(1)
    const body = isOver
      ? `部门费用 ¥${spentYuan}，预算 ¥${budgetYuan}，已超出 ¥${((Number(spent - row.budgetCents)) / 100).toFixed(2)}（使用 ${usagePct}%）。可前往预算管理发起超预算申请。`
      : `部门费用 ¥${spentYuan}，预算 ¥${budgetYuan}，已达预警线 ${row.warnPct}%（当前 ${usagePct}%），剩余 ¥${(Number(row.budgetCents - spent) / 100).toFixed(2)}。`
    await tx.notification.createMany({
      data: recipientIds.map((recipientUserId) => ({
        companyId,
        recipientUserId,
        title,
        body,
        link: `/budgets?year=${context.year}&month=${row.month}`,
        category: 'BUDGET',
        departmentId: context.departmentId,
      })),
    })
  }
}

export async function enforceDepartmentBudgetAfterWrite(
  tx: Tx,
  companyId: string,
  departmentId: string | null,
  expenseDate: Date,
) {
  const context = await lockAndLoadDepartmentBudgetContext(tx, companyId, departmentId, expenseDate)
  if (!context) return
  for (const row of context.budgets) {
    const spent = context.spentByMonth.get(row.month) || 0n
    if (row.hardBlock && row.budgetCents > 0n && spent > row.budgetCents) {
      throw new ConflictException({
        code: 'DEPARTMENT_BUDGET_EXCEEDED',
        message: `部门「${context.departmentName}」${periodLabelOf(context.year, row.month)}费用已超出预算额度并开启硬拦截，本次操作未保存，请联系部门管理层或财务申请调整预算`,
      })
    }
  }
  await emitDepartmentBudgetWarnings(tx, companyId, context)
}

export function canCreateBudgetOverrun(actor: AuthContext, departmentId: string): boolean {
  if (actor.role === 'finance' || actor.role === 'boss') return true
  return Boolean(actor.isDepartmentManager && actor.departmentId === departmentId)
}

export function assertCanCreateBudgetOverrun(actor: AuthContext, departmentId: string) {
  if (!canCreateBudgetOverrun(actor, departmentId)) {
    throw new ForbiddenException({ code: 'BUDGET_OVERRUN_CREATE_FORBIDDEN', message: '只有部门管理层或财务、BOSS 可以发起超预算申请' })
  }
}

export function assertCanReviewOverrunManager(actor: AuthContext, request: { departmentId: string; applicantUserId: string }) {
  if (!(actor.isDepartmentManager && actor.departmentId === request.departmentId)) {
    throw new ForbiddenException({ code: 'BUDGET_OVERRUN_MANAGER_ONLY', message: '只有本部门的部门管理层可以确认该超预算申请' })
  }
  if (actor.userId === request.applicantUserId) {
    throw new ForbiddenException({ code: 'BUDGET_OVERRUN_SELF_REVIEW', message: '申请人不能确认本人发起的超预算申请，请由其他部门管理层确认' })
  }
}

export function assertCanReviewOverrunFinance(actor: AuthContext) {
  if (actor.role !== 'finance') {
    throw new ForbiddenException({ code: 'BUDGET_OVERRUN_FINANCE_ONLY', message: '只有财务角色可以执行超预算复核' })
  }
}

export function canViewBudgetOverrun(actor: AuthContext, request: { departmentId: string; applicantUserId: string }): boolean {
  if (actor.role === 'finance' || actor.role === 'boss') return true
  if (request.applicantUserId === actor.userId) return true
  return Boolean(actor.isDepartmentManager && actor.departmentId === request.departmentId)
}

export async function isActiveDepartmentManager(auth: AuthContext, prisma: PrismaService): Promise<boolean> {
  if (!auth.isDepartmentManager || !auth.departmentId) return false
  const dept = await prisma.department.findFirst({ where: { id: auth.departmentId, companyId: auth.companyId, active: true }, select: { id: true } })
  return Boolean(dept)
}
