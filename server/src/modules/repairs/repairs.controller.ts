import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { Roles } from '../../common/auth.decorators'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { RepairsService } from './repairs.service'

const createSchema = z.object({
  type: z.enum(['DUPLICATE_INVOICE', 'DUPLICATE_EXPENSE', 'EXPENSE_OWNERSHIP', 'PAYMENT_REGISTRATION_ERROR', 'OTHER_LEDGER_ERROR']),
  targetEntityId: z.string().min(1).max(100),
  reason: z.string().trim().min(8).max(1000),
  proposedChanges: z.record(z.string(), z.unknown()),
})
const reviewSchema = z.object({
  approved: z.boolean(),
  note: z.string().max(1000).optional(),
})
const cancelSchema = z.object({
  reason: z.string().trim().max(500).optional(),
})

@Controller('data-repairs')
export class RepairsController {
  constructor(private readonly repairs: RepairsService) {}

  @Get()
  @Roles('admin', 'finance', 'boss')
  list(@CurrentAuth() auth: AuthContext) {
    return this.repairs.list(auth)
  }

  @Post()
  @Roles('admin')
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.repairs.create(auth, parseWithSchema(createSchema, body), req.requestId)
  }

  @Post(':id/review')
  @Roles('finance', 'boss')
  review(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(reviewSchema, body)
    return this.repairs.review(auth, id, input.approved, input.note, req.requestId)
  }

  @Get(':id/preview')
  @Roles('admin', 'finance', 'boss')
  preview(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.repairs.preview(auth, id)
  }

  @Post(':id/execute')
  @Roles('finance', 'boss')
  execute(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.repairs.execute(auth, id, req.requestId)
  }

  @Post(':id/cancel')
  @Roles('admin', 'finance', 'boss')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(cancelSchema, body ?? {})
    return this.repairs.cancel(auth, id, input.reason, req.requestId)
  }
}
