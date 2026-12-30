import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { CashFlowService } from './cashflow.service'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
const moneySchema = z.number().finite().positive('金额必须大于 0').max(100_000_000)
const createSchema = z.object({
  direction: z.enum(['INCOME', 'EXPENSE']),
  amount: moneySchema,
  entryDate: dateSchema,
  category: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1, '请填写摘要').max(120),
  counterparty: z.string().trim().max(120).default(''),
  notes: z.string().trim().max(500).default(''),
})
const updateSchema = createSchema.partial().refine((v) => Object.values(v).some((x) => x !== undefined), '至少提供一个修改字段')

@Controller('cashflow')
@Roles('finance', 'boss', 'admin')
export class CashFlowController {
  constructor(private readonly cashflow: CashFlowService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query('month') month?: string) {
    const validMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : undefined
    return this.cashflow.list(auth, validMonth)
  }

  @Post()
  @Roles('finance', 'boss')
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.cashflow.create(auth, parseWithSchema(createSchema, body), req.requestId)
  }

  @Patch(':id')
  @Roles('finance', 'boss')
  update(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.cashflow.update(auth, id, parseWithSchema(updateSchema, body), req.requestId)
  }

  @Delete(':id')
  @Roles('finance', 'boss')
  remove(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.cashflow.remove(auth, id, req.requestId)
  }
}
