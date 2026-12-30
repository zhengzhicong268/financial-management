import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { randomBytes } from 'node:crypto'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { canViewDepartmentBudget } from '../../common/permissions'
import { centsToYuan } from '../ledger/ledger.rules'
import { yuanToCents } from '../ledger/ledger.schemas'
import {
  assertCanCreateBudgetOverrun,
  assertCanReviewOverrunFinance,
  assertCanReviewOverrunManager,
  isActiveDepartmentManager,
  lockOrCreateDepartmentBudget,
  periodLabelOf,
} from './budget-rules'

type Tx = Prisma.TransactionClient

const STATUS_LABEL: Record<string, string> = {
  PENDING_MANAGER: '待部门管理层确认',
  PENDING_FINANCE: '待财务复核',
  APPROVED: '已通过并生效',
  REJECTED: '已驳回',
  CANCELLED: '已撤回',
}

export interface CreateOverrunInput {
  departmentId: string
  year: number
  month: number
  proposedBudget: number
  reason: string
}

export interface ReviewOverrunInput {
  stage: 'manager' | 'finance'
  approved: boolean
  note?: string
}

@Injectable()
export class BudgetOverrunsService {
  constructor(private readonly prisma: PrismaService) {}

  private async serializeMany(rows: Array<Prisma.BudgetOverrunRequestGetPayload<{ include: { department: { select: { name: true; active: true } } } }>>, auth: AuthContext) {
    const userIds = [...new Set(rows.flatMap((r) => [r.managerReviewedById, r.financeReviewedById].filter((id): id is string => Boolean(id))))]
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } }) : []
    const nameMap = new Map(users.map((u) => [u.id, u.displayName]))
    return rows.map((row) => {
      const pending = row.status === 'PENDING_MANAGER' || row.status === 'PENDING_FINANCE'
      return {
        id: row.id,
        code: row.code,
        departmentId: row.departmentId,
        departmentName: row.department.name,
        year: row.year,
        month: row.month,
        periodLabel: periodLabelOf(row.year, row.month),
        currentBudget: centsToYuan(row.currentBudgetCents),
        proposedBudget: centsToYuan(row.proposedBudgetCents),
        appliedPreviousBudget: row.appliedPreviousBudgetCents === null ? null : centsToYuan(row.appliedPreviousBudgetCents),
        appliedBudget: row.appliedBudgetCents === null ? null : centsToYuan(row.appliedBudgetCents),
        reason: row.reason,
        status: row.status,
        statusLabel: STATUS_LABEL[row.status] || row.status,
        applicantUserId: row.applicantUserId,
        applicantName: row.applicantName,
        managerReviewNote: row.managerReviewNote,
        managerReviewedAt: row.managerReviewedAt?.toISOString() || null,
        managerReviewerName: row.managerReviewedById ? nameMap.get(row.managerReviewedById) || null : null,
        financeReviewNote: row.financeReviewNote,
        financeReviewedAt: row.financeReviewedAt?.toISOString() || null,
        financeReviewerName: row.financeReviewedById ? nameMap.get(row.financeReviewedById) || null : null,
        appliedAt: row.appliedAt?.toISOString() || null,
        createdAt: row.createdAt.toISOString(),
        canManagerReview: row.status === 'PENDING_MANAGER' && row.department.active && Boolean(auth.isDepartmentManager && auth.departmentId === row.departmentId) && auth.userId !== row.applicantUserId,
        canFinanceReview: row.status === 'PENDING_FINANCE' && auth.role === 'finance',
        canCancel: pending && row.applicantUserId === auth.userId,
      }
    })
  }

  private readonly includeDept = { department: { select: { name: true, active: true } } } as const

  private async assertViewAccess(auth: AuthContext) {
    if (!canViewDepartmentBudget(auth)) {
      throw new ForbiddenException({ code: 'BUDGET_VIEW_FORBIDDEN', message: '当前身份没有查看超预算申请的权限' })
    }
    if (auth.role !== 'finance' && auth.role !== 'boss') {
      if (!(await isActiveDepartmentManager(auth, this.prisma))) {
        throw new ForbiddenException({ code: 'BUDGET_VIEW_FORBIDDEN', message: '所属部门已停用或不存在，暂不可查看超预算申请' })
      }
    }
  }

  async list(auth: AuthContext, query: { year?: number }) {
    await this.assertViewAccess(auth)
    const isGlobal = auth.role === 'finance' || auth.role === 'boss'
    const rows = await this.prisma.budgetOverrunRequest.findMany({
      where: {
        companyId: auth.companyId,
        ...(query.year !== undefined ? { year: query.year } : {}),
        ...(isGlobal ? {} : { OR: [{ departmentId: auth.departmentId || '' }, { applicantUserId: auth.userId }] }),
      },
      include: this.includeDept,
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    return this.serializeMany(rows, auth)
  }

  private async notify(tx: Tx, companyId: string, recipientIds: Iterable<string>, title: string, body: string, departmentId: string, year: number, month: number) {
    const uniqueIds = [...new Set(recipientIds)]
    if (!uniqueIds.length) return
    await tx.notification.createMany({
      data: uniqueIds.map((recipientUserId) => ({
        companyId, recipientUserId, title, body, link: `/budgets?year=${year}&month=${month}`, category: 'BUDGET', departmentId,
      })),
    })
  }

  private async managerAndFinanceIds(tx: Tx, companyId: string, departmentId: string, excludeUserId?: string) {
    const rows = await tx.membership.findMany({
      where: {
        companyId,
        status: 'ACTIVE',
        OR: [
          { role: 'FINANCE' },
          { departmentId, isDepartmentManager: true },
        ],
      },
      select: { userId: true },
    })
    return [...new Set(rows.map((r) => r.userId))].filter((id) => id !== excludeUserId)
  }

  async create(auth: AuthContext, input: CreateOverrunInput, requestId?: string) {
    assertCanCreateBudgetOverrun(auth, input.departmentId)
    const department = await this.prisma.department.findFirst({ where: { id: input.departmentId, companyId: auth.companyId, active: true } })
    if (!department) throw new BadRequestException({ code: 'DEPARTMENT_NOT_FOUND', message: '部门不存在或已停用' })
    const proposedBudgetCents = yuanToCents(input.proposedBudget)
    const reason = input.reason.trim()
    const code = `YS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(4).toString('hex').toUpperCase()}`
    const label = periodLabelOf(input.year, input.month)

    const created = await this.prisma.$transaction(async (tx) => {
      const currentRow = await tx.departmentBudget.findUnique({
        where: { companyId_departmentId_year_month: { companyId: auth.companyId, departmentId: input.departmentId, year: input.year, month: input.month } },
      })
      const currentBudgetCents = currentRow?.budgetCents ?? 0n
      if (proposedBudgetCents <= currentBudgetCents) {
        throw new BadRequestException({ code: 'BUDGET_PROPOSAL_NOT_INCREASE', message: '申请调整后的预算额度需高于当前预算额度' })
      }
      const open = await tx.budgetOverrunRequest.findFirst({
        where: { companyId: auth.companyId, departmentId: input.departmentId, year: input.year, month: input.month, status: { in: ['PENDING_MANAGER', 'PENDING_FINANCE'] } },
        select: { id: true },
      })
      if (open) throw new ConflictException({ code: 'BUDGET_OVERRUN_IN_PROGRESS', message: '该部门当前周期已有一笔待审批的超预算申请，请先处理或撤回' })

      const row = await tx.budgetOverrunRequest.create({
        data: {
          code, companyId: auth.companyId, departmentId: input.departmentId, year: input.year, month: input.month,
          currentBudgetCents, proposedBudgetCents, reason, applicantUserId: auth.userId, applicantName: auth.name,
        },
        include: this.includeDept,
      })
      await tx.auditLog.create({
        data: {
          companyId: auth.companyId, actorUserId: auth.userId, action: 'budget_overrun.create', entityType: 'BudgetOverrunRequest', entityId: row.id,
          afterJson: toJsonValue({ code, department: department.name, year: input.year, month: input.month, currentBudget: centsToYuan(currentBudgetCents), proposedBudget: input.proposedBudget, reason }),
          requestId: requestId || null,
        },
      })
      const reviewerIds = await this.managerAndFinanceIds(tx, auth.companyId, department.id, auth.userId)
      await this.notify(
        tx, auth.companyId, reviewerIds,
        `待确认：${department.name}超预算申请（${label}）`,
        `${auth.name} 申请将预算由 ¥${centsToYuan(currentBudgetCents).toFixed(2)} 调整为 ¥${input.proposedBudget.toFixed(2)}。原因：${reason.slice(0, 100)}`,
        department.id, input.year, input.month,
      )
      return row
    })
    return (await this.serializeMany([created], auth))[0]
  }

  async review(auth: AuthContext, id: string, input: ReviewOverrunInput, requestId?: string) {
    const note = (input.note || '').trim()
    if (!input.approved && !note) throw new BadRequestException({ code: 'REVIEW_NOTE_REQUIRED', message: '驳回申请时必须填写审批意见' })

    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "budget_overrun_requests" WHERE "id" = ${id}::uuid AND "companyId" = ${auth.companyId}::uuid FOR UPDATE`,
      )
      if (!locked.length) throw new NotFoundException({ code: 'BUDGET_OVERRUN_NOT_FOUND', message: '超预算申请不存在' })
      const req = await tx.budgetOverrunRequest.findUniqueOrThrow({ where: { id }, include: this.includeDept })
      const label = periodLabelOf(req.year, req.month)
      const link = { departmentId: req.departmentId, year: req.year, month: req.month }

      if (input.stage === 'manager') {
        assertCanReviewOverrunManager(auth, req)
        if (!req.department.active) throw new ForbiddenException({ code: 'DEPARTMENT_INACTIVE', message: '已停用部门的申请不能继续审批' })
        if (req.status !== 'PENDING_MANAGER') throw new ConflictException({ code: 'BUDGET_OVERRUN_STATE_CONFLICT', message: '该申请不在待部门管理层确认状态（可能已被处理）' })
        const row = await tx.budgetOverrunRequest.update({
          where: { id: req.id },
          data: {
            status: input.approved ? 'PENDING_FINANCE' : 'REJECTED',
            managerReviewedById: auth.userId, managerReviewedAt: new Date(), managerReviewNote: note,
          },
          include: this.includeDept,
        })
        await tx.auditLog.create({
          data: {
            companyId: auth.companyId, actorUserId: auth.userId, action: input.approved ? 'budget_overrun.manager_approve' : 'budget_overrun.manager_reject',
            entityType: 'BudgetOverrunRequest', entityId: req.id, afterJson: toJsonValue({ status: row.status, note }), requestId: requestId || null,
          },
        })
        const title = input.approved ? `超预算申请已确认，待财务复核：${req.department.name}` : `超预算申请被部门管理层驳回：${req.department.name}`
        await this.notify(
          tx, auth.companyId, [req.applicantUserId], title,
          `${req.department.name} ${label}预算申请调整为 ¥${centsToYuan(req.proposedBudgetCents).toFixed(2)}${note ? ` · 审批意见：${note}` : ''}`,
          link.departmentId, link.year, link.month,
        )
        return row
      }

      assertCanReviewOverrunFinance(auth)
      if (req.status !== 'PENDING_FINANCE') throw new ConflictException({ code: 'BUDGET_OVERRUN_STATE_CONFLICT', message: '该申请不在待财务复核状态（可能已被处理）' })

      if (!input.approved) {
        const row = await tx.budgetOverrunRequest.update({
          where: { id: req.id },
          data: { status: 'REJECTED', financeReviewedById: auth.userId, financeReviewedAt: new Date(), financeReviewNote: note },
          include: this.includeDept,
        })
        await tx.auditLog.create({
          data: {
            companyId: auth.companyId, actorUserId: auth.userId, action: 'budget_overrun.finance_reject',
            entityType: 'BudgetOverrunRequest', entityId: req.id, afterJson: toJsonValue({ status: row.status, note }), requestId: requestId || null,
          },
        })
        await this.notify(
          tx, auth.companyId, [req.applicantUserId], `超预算申请未通过财务复核：${req.department.name}`,
          `${req.department.name} ${label}预算申请 ¥${centsToYuan(req.proposedBudgetCents).toFixed(2)} 未通过复核${note ? ` · 原因：${note}` : ''}`,
          link.departmentId, link.year, link.month,
        )
        return row
      }

      const budgetRow = await lockOrCreateDepartmentBudget(tx, auth.companyId, req.departmentId, req.year, req.month, auth.userId)
      await tx.departmentBudget.update({ where: { id: budgetRow.id }, data: { budgetCents: req.proposedBudgetCents, updatedById: auth.userId } })
      const row = await tx.budgetOverrunRequest.update({
        where: { id: req.id },
        data: {
          status: 'APPROVED',
          financeReviewedById: auth.userId, financeReviewedAt: new Date(), financeReviewNote: note,
          appliedPreviousBudgetCents: budgetRow.budgetCents, appliedBudgetCents: req.proposedBudgetCents, appliedAt: new Date(),
        },
        include: this.includeDept,
      })
      await tx.auditLog.create({
        data: {
          companyId: auth.companyId, actorUserId: auth.userId, action: 'department_budget.update',
          entityType: 'DepartmentBudget', entityId: budgetRow.id,
          beforeJson: toJsonValue({ budget: centsToYuan(budgetRow.budgetCents), year: req.year, month: req.month }),
          afterJson: toJsonValue({ budget: centsToYuan(req.proposedBudgetCents), year: req.year, month: req.month, viaOverrunRequest: req.code }),
          requestId: requestId || null,
        },
      })
      await tx.auditLog.create({
        data: {
          companyId: auth.companyId, actorUserId: auth.userId, action: 'budget_overrun.approve',
          entityType: 'BudgetOverrunRequest', entityId: req.id,
          beforeJson: toJsonValue({ status: req.status, budget: centsToYuan(budgetRow.budgetCents) }),
          afterJson: toJsonValue({ status: row.status, appliedPreviousBudget: centsToYuan(budgetRow.budgetCents), appliedBudget: centsToYuan(req.proposedBudgetCents), note }),
          requestId: requestId || null,
        },
      })
      const recipients = await this.managerAndFinanceIds(tx, auth.companyId, req.departmentId)
      recipients.push(req.applicantUserId)
      await this.notify(
        tx, auth.companyId, recipients, `超预算申请已通过并生效：${req.department.name}`,
        `${req.department.name} ${label}预算已由 ¥${centsToYuan(budgetRow.budgetCents).toFixed(2)} 调整为 ¥${centsToYuan(req.proposedBudgetCents).toFixed(2)}（复核人：${auth.name}）`,
        link.departmentId, link.year, link.month,
      )
      return row
    })
    return (await this.serializeMany([updated], auth))[0]
  }

  async cancel(auth: AuthContext, id: string, requestId?: string) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "budget_overrun_requests" WHERE "id" = ${id}::uuid AND "companyId" = ${auth.companyId}::uuid FOR UPDATE`,
      )
      if (!locked.length) throw new NotFoundException({ code: 'BUDGET_OVERRUN_NOT_FOUND', message: '超预算申请不存在' })
      const req = await tx.budgetOverrunRequest.findUniqueOrThrow({ where: { id } })
      if (req.applicantUserId !== auth.userId) throw new ForbiddenException({ code: 'BUDGET_OVERRUN_CANCEL_FORBIDDEN', message: '只能撤回本人提交的申请' })
      if (req.status !== 'PENDING_MANAGER' && req.status !== 'PENDING_FINANCE') {
        throw new ConflictException({ code: 'BUDGET_OVERRUN_STATE_CONFLICT', message: '已审批结束或已撤回的申请不能再次撤回' })
      }
      const row = await tx.budgetOverrunRequest.update({ where: { id: req.id }, data: { status: 'CANCELLED' }, include: this.includeDept })
      await tx.auditLog.create({
        data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'budget_overrun.cancel', entityType: 'BudgetOverrunRequest', entityId: req.id, beforeJson: toJsonValue({ status: req.status }), afterJson: toJsonValue({ status: 'CANCELLED' }), requestId: requestId || null },
      })
      return row
    })
    return (await this.serializeMany([updated], auth))[0]
  }
}
