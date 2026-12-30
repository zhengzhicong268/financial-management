import { Body, Controller, Get, Param, Put, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { BudgetsService } from './budgets.service'

const overviewSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(0).max(12).optional(),
})
const centsCheck = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6
const upsertSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(0).max(12),
  budget: z.number().finite().min(0).max(1_000_000_000).refine(centsCheck, '预算最多两位小数'),
})

@Controller('budgets')
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @Get()
  overview(@CurrentAuth() auth: AuthContext, @Query() query: unknown) {
    return this.budgets.overview(auth, parseWithSchema(overviewSchema, query))
  }

  @Put('departments/:departmentId')
  @Roles('finance', 'boss')
  upsert(@CurrentAuth() auth: AuthContext, @Param('departmentId') departmentId: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.budgets.upsertDepartmentBudget(auth, departmentId, parseWithSchema(upsertSchema, body), req.requestId)
  }
}
