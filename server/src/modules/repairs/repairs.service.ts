import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import type { RepairType } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'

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

  async create(auth: AuthContext, input: CreateRepairInput) {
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
      },
    })
    return result
  }

  async review(auth: AuthContext, id: string, approved: boolean, note: string | undefined) {
    if (!approved && !note?.trim()) throw new BadRequestException({ code: 'REVIEW_NOTE_REQUIRED', message: '驳回修正工单时必须填写复核意见' })
    const existing = await this.prisma.dataRepairCase.findFirst({ where: { id, companyId: auth.companyId, status: 'PENDING_REVIEW' } })
    if (!existing) throw new NotFoundException({ code: 'REPAIR_CASE_NOT_FOUND', message: '待复核工单不存在或已被处理' })

    const updated = await this.prisma.dataRepairCase.update({
      where: { id },
      data: {
        status: approved ? 'APPROVED' : 'REJECTED',
        reviewedById: auth.userId,
        reviewNote: note?.trim() || null,
        reviewedAt: new Date(),
      },
    })
    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId, actorUserId: auth.userId, action: approved ? 'repair_case.approve' : 'repair_case.reject',
        entityType: 'DataRepairCase', entityId: id, beforeJson: toJsonValue({ status: existing.status }),
        afterJson: toJsonValue({ status: updated.status, note: note?.trim() || null }),
      },
    })
    return updated
  }
}
