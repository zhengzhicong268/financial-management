import { Body, Controller, Get, Param, Post } from '@nestjs/common'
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
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.repairs.create(auth, parseWithSchema(createSchema, body))
  }

  @Post(':id/review')
  @Roles('finance', 'boss')
  review(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const input = parseWithSchema(reviewSchema, body)
    return this.repairs.review(auth, id, input.approved, input.note)
  }
}
