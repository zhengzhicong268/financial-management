import { Injectable } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'

export interface ApprovalRuleInput {
  enabled: boolean
  thresholdAmount: number
  forbidSelfApproval: boolean
}

function serialize(row: { enabled: boolean; thresholdCents: bigint; forbidSelfApproval: boolean; updatedAt: Date } | null) {
  return {
    enabled: row?.enabled ?? false,
    thresholdAmount: row ? Number(row.thresholdCents) / 100 : 500,
    forbidSelfApproval: row?.forbidSelfApproval ?? false,
    updatedAt: row ? row.updatedAt.toISOString() : null,
  }
}

@Injectable()
export class ApprovalRulesService {
  constructor(private readonly prisma: PrismaService) {}

  async get(auth: AuthContext) {
    const row = await this.prisma.approvalRule.findUnique({ where: { companyId: auth.companyId } })
    return serialize(row)
  }

  async save(auth: AuthContext, input: ApprovalRuleInput, requestId?: string) {
    const thresholdCents = BigInt(Math.round(input.thresholdAmount * 100))
    const row = await this.prisma.approvalRule.upsert({
      where: { companyId: auth.companyId },
      create: { companyId: auth.companyId, enabled: input.enabled, thresholdCents, forbidSelfApproval: input.forbidSelfApproval, updatedById: auth.userId },
      update: { enabled: input.enabled, thresholdCents, forbidSelfApproval: input.forbidSelfApproval, updatedById: auth.userId },
    })
    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId,
        actorUserId: auth.userId,
        action: 'approval_rule.update',
        entityType: 'ApprovalRule',
        entityId: row.id,
        afterJson: toJsonValue(serialize(row)),
        requestId: requestId || null,
      },
    })
    return serialize(row)
  }
}
