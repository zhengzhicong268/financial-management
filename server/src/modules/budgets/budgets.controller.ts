import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { BudgetsService } from './budgets.service'
import { BudgetOverrunsService } from './budget-overruns.service'
import { BudgetAnalyticsService } from './budget-analytics.service'

const overviewSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(0).max(12).optional(),
})
const centsCheck = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6
const upsertSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(0).max(12),
  budget: z.number().finite().min(0).max(1_000_000_000).refine(centsCheck, '预算最多两位小数'),
  warnPct: z.number().int().min(10).max(100).optional(),
  hardBlock: z.boolean().optional(),
})
const createOverrunSchema = z.object({
  departmentId: z.string().uuid(),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(0).max(12),
  proposedBudget: z.number().finite().min(0.01).max(1_000_000_000).refine(centsCheck, '预算最多两位小数'),
  reason: z.string().trim().min(2, '请填写申请原因（至少 2 个字）').max(500),
})
const reviewOverrunSchema = z.object({
  stage: z.enum(['manager', 'finance']),
  approved: z.boolean(),
  note: z.string().trim().max(300).default(''),
})

@Controller('budgets')
export class BudgetsController {
  constructor(
    private readonly budgets: BudgetsService,
    private readonly overruns: BudgetOverrunsService,
    private readonly analytics: BudgetAnalyticsService,
  ) {}

  @Get('trend')
  trend(@CurrentAuth() auth: AuthContext, @Query() query: unknown) {
    return this.analytics.trend(auth, parseWithSchema(overviewSchema, query))
  }

  @Get('export')
  async exportWorkbook(@CurrentAuth() auth: AuthContext, @Query() query: unknown, @Res() reply: FastifyReply) {
    const parsed = parseWithSchema(overviewSchema, query)
    const { buffer, fileName } = await this.analytics.exportWorkbook(auth, parsed)
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Length', String(buffer.length))
    reply.header('Content-Disposition', `attachment; filename="budget.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`)
    reply.header('Cache-Control', 'private, no-store')
    reply.send(buffer)
  }

  @Get()
  overview(@CurrentAuth() auth: AuthContext, @Query() query: unknown) {
    return this.budgets.overview(auth, parseWithSchema(overviewSchema, query))
  }

  @Put('departments/:departmentId')
  @Roles('finance', 'boss')
  upsert(@CurrentAuth() auth: AuthContext, @Param('departmentId') departmentId: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.budgets.upsertDepartmentBudget(auth, departmentId, parseWithSchema(upsertSchema, body), req.requestId)
  }

  @Get('overruns')
  listOverruns(@CurrentAuth() auth: AuthContext, @Query() query: unknown) {
    const parsed = parseWithSchema(z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }), query)
    return this.overruns.list(auth, parsed)
  }

  @Post('overruns')
  createOverrun(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.overruns.create(auth, parseWithSchema(createOverrunSchema, body), req.requestId)
  }

  @Post('overruns/:id/review')
  @HttpCode(200)
  reviewOverrun(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.overruns.review(auth, id, parseWithSchema(reviewOverrunSchema, body), req.requestId)
  }

  @Post('overruns/:id/cancel')
  @HttpCode(200)
  cancelOverrun(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.overruns.cancel(auth, id, req.requestId)
  }
}
