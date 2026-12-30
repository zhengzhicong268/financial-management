import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import type { RepairType } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { buildPlan, RepairPreconditionError, runRepairPlanInTx } from './repair-executor'

export interface CreateRepairInput {
  type: RepairType
  targetEntityId: string
  reason: string
  proposedChanges: Record<string, unknown>
}

@Injectable()
export class RepairsService {
  constructor(private readonly prisma: PrismaService) {}

  list(auth: AuthContext) {
    return this.prisma.dataRepairCase.findMany({
      where: { companyId: auth.companyId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
  }

  async create(auth: AuthContext, input: CreateRepairInput, requestId?: string) {
    const result = await this.prisma.dataRepairCase.create({
      data: {
        companyId: auth.companyId,
        type: input.type,
        targetEntityId: input.targetEntityId,
        reason: input.reason.trim(),
        proposedChanges: toJsonValue(input.proposedChanges),
        requestedById: auth.userId,
      },
    })
    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId, actorUserId: auth.userId, action: 'repair_case.create',
        entityType: 'DataRepairCase', entityId: result.id,
        afterJson: toJsonValue({ type: input.type, targetEntityId: input.targetEntityId, reason: input.reason.trim(), proposedChanges: input.proposedChanges }),
        requestId: requestId || null,
      },
    })
    return result
  }

  async review(auth: AuthContext, id: string, approved: boolean, note: string | undefined, requestId?: string) {
    if (!approved && !note?.trim()) throw new BadRequestException({ code: 'REVIEW_NOTE_REQUIRED', message: '驳回修正工单时必须填写复核意见' })
    // 原子条件更新防并发重复复核：只有 PENDING_REVIEW 才能迁移到 APPROVED/REJECTED
    const result = await this.prisma.$transaction(async (tx) => {
      const updatedCount = await tx.dataRepairCase.updateMany({
        where: { id, companyId: auth.companyId, status: 'PENDING_REVIEW' },
        data: {
          status: approved ? 'APPROVED' : 'REJECTED',
          reviewedById: auth.userId,
          reviewNote: note?.trim() || null,
          reviewedAt: new Date(),
        },
      })
      if (updatedCount.count !== 1) throw new NotFoundException({ code: 'REPAIR_CASE_NOT_FOUND', message: '待复核工单不存在或已被处理' })
      const updated = await tx.dataRepairCase.findUniqueOrThrow({ where: { id } })
      await tx.auditLog.create({
        data: {
          companyId: auth.companyId, actorUserId: auth.userId, action: approved ? 'repair_case.approve' : 'repair_case.reject',
          entityType: 'DataRepairCase', entityId: id, beforeJson: toJsonValue({ status: 'PENDING_REVIEW' }),
          afterJson: toJsonValue({ status: updated.status, note: note?.trim() || null }), requestId: requestId || null,
        },
      })
      return updated
    })
    return result
  }

  async preview(auth: AuthContext, id: string) {
    const ticket = await this.prisma.dataRepairCase.findFirst({ where: { id, companyId: auth.companyId } })
    if (!ticket) throw new NotFoundException({ code: 'REPAIR_CASE_NOT_FOUND', message: '工单不存在' })
    const plan = await buildPlan(this.prisma, ticket)
    const statusBlockers = ticket.status === 'APPROVED'
      ? []
      : [ticket.status === 'EXECUTED' ? '工单已执行，不能重复执行' : `工单当前状态为 ${ticket.status}，需先由财务或 BOSS 复核通过（APPROVED）后才能执行`]
    const blockers = [...statusBlockers, ...plan.blockers]
    return {
      id: ticket.id,
      type: ticket.type,
      status: ticket.status,
      action: plan.action,
      summary: plan.summary,
      executable: blockers.length === 0,
      blockers,
      beforeSnapshot: plan.beforeSnapshot,
      afterPreview: plan.afterPreview,
    }
  }

  async execute(auth: AuthContext, id: string, requestId?: string) {
    // 生产规则：执行器只能由财务或 BOSS 触发；admin 不能复核也不能直接改账
    if (!['finance', 'boss'].includes(auth.role)) {
      throw new ForbiddenException({ code: 'REPAIR_EXECUTE_FORBIDDEN', message: '只有财务或 BOSS 角色可以执行已复核通过的账务修正工单' })
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        // 先锁工单行，防止同一工单并发执行或「复核与执行竞态」；锁内重新读取最新状态保证幂等
        const locked = await tx.$queryRawUnsafe('SELECT "id" FROM "data_repair_cases" WHERE "id" = $1::uuid AND "companyId" = $2::uuid FOR UPDATE', id, auth.companyId)
        if (!Array.isArray(locked) || locked.length === 0) throw new NotFoundException({ code: 'REPAIR_CASE_NOT_FOUND', message: '工单不存在' })
        const ticket = await tx.dataRepairCase.findUniqueOrThrow({ where: { id } })
        if (ticket.status === 'EXECUTED') throw new ConflictException({ code: 'REPAIR_ALREADY_EXECUTED', message: '该工单已执行完成，系统禁止重复改账（幂等保护）' })
        if (ticket.status !== 'APPROVED') throw new ConflictException({ code: 'REPAIR_NOT_APPROVED', message: '只有财务或 BOSS 复核通过（APPROVED）的工单才能执行账务修正' })

        const result = await runRepairPlanInTx(tx, { userId: auth.userId, name: auth.name, companyId: auth.companyId }, ticket, requestId)
        const updated = await tx.dataRepairCase.update({
          where: { id },
          data: {
            status: 'EXECUTED',
            executedById: auth.userId,
            executedAt: new Date(),
            beforeSnapshot: toJsonValue(result.beforeSnapshot),
            afterSnapshot: toJsonValue(result.afterSnapshot),
          },
        })
        await tx.auditLog.create({
          data: {
            companyId: auth.companyId, actorUserId: auth.userId, action: 'repair_case.execute',
            entityType: 'DataRepairCase', entityId: id,
            beforeJson: toJsonValue({ status: ticket.status }),
            afterJson: toJsonValue({ status: 'EXECUTED', summary: result.summary, beforeSnapshot: result.beforeSnapshot, afterSnapshot: result.afterSnapshot }),
            requestId: requestId || null,
          },
        })
        return updated
      })
    } catch (error) {
      if (error instanceof RepairPreconditionError) {
        throw new ConflictException({ code: 'REPAIR_PRECONDITION_FAILED', message: `事务已回滚未改账：${error.message}` })
      }
      throw error
    }
  }

  async cancel(auth: AuthContext, id: string, note: string | undefined, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const updatedCount = await tx.dataRepairCase.updateMany({
        where: { id, companyId: auth.companyId, status: { in: ['PENDING_REVIEW', 'APPROVED'] } },
        data: { status: 'CANCELLED', reviewNote: note?.trim() || '人工取消工单' },
      })
      if (updatedCount.count !== 1) throw new ConflictException({ code: 'REPAIR_CANNOT_CANCEL', message: '该工单不存在或已执行/结束，无法取消' })
      await tx.auditLog.create({
        data: {
          companyId: auth.companyId, actorUserId: auth.userId, action: 'repair_case.cancel',
          entityType: 'DataRepairCase', entityId: id,
          afterJson: toJsonValue({ status: 'CANCELLED', note: note?.trim() || null }), requestId: requestId || null,
        },
      })
      return tx.dataRepairCase.findUniqueOrThrow({ where: { id } })
    })
  }
}
