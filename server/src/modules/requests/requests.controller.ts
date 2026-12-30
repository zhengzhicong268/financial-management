import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { RequestsService } from './requests.service'

const createSchema = z.object({
  type: z.enum(['LOAN', 'PURCHASE', 'PAYMENT']),
  title: z.string().trim().min(1, '请填写申请事项').max(120),
  amount: z.number().finite().positive('申请金额必须大于 0').max(100_000_000),
  reason: z.string().trim().max(1000).default(''),
  plannedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '计划日期格式应为 YYYY-MM-DD').optional(),
})
const reviewSchema = z.object({ approved: z.boolean(), note: z.string().trim().max(500).default('') })
const linkSchema = z.object({ expenseIds: z.array(z.string().uuid()).max(100) })

@Controller('requests')
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) { return this.requests.list(auth) }

  @Post()
  @Roles('employee', 'finance', 'boss', 'hr')
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.requests.create(auth, parseWithSchema(createSchema, body), req.requestId)
  }

  @Post(':id/review')
  @HttpCode(200)
  @Roles('finance', 'boss')
  review(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(reviewSchema, body)
    return this.requests.review(auth, id, input.approved, input.note, req.requestId)
  }

  @Patch(':id/expenses')
  linkExpenses(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.requests.linkExpenses(auth, id, parseWithSchema(linkSchema, body).expenseIds, req.requestId)
  }

  @Post(':id/settle')
  @HttpCode(200)
  settle(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.requests.settle(auth, id, req.requestId)
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.requests.cancel(auth, id, req.requestId)
  }
}
