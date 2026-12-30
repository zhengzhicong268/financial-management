import { Body, Controller, Get, Put, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { ApprovalRulesService } from './approval-rules.service'

const ruleSchema = z.object({
  enabled: z.boolean(),
  thresholdAmount: z.number().finite('审批金额阈值无效').min(0, '审批金额阈值不能小于 0').max(100_000_000, '审批金额阈值过大'),
  forbidSelfApproval: z.boolean(),
})

@Controller('approval-rules')
@Roles('finance', 'boss')
export class ApprovalRulesController {
  constructor(private readonly service: ApprovalRulesService) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext) {
    return this.service.get(auth)
  }

  @Put()
  save(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.save(auth, parseWithSchema(ruleSchema, body), req.requestId)
  }
}
