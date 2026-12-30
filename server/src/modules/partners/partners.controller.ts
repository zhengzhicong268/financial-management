import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { PartnersService } from './partners.service'
import { PaymentPlansService } from './payment-plans.service'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
const partnerSchema = z.object({
  type: z.enum(['SUPPLIER', 'CUSTOMER']).default('SUPPLIER'),
  name: z.string().trim().min(2, '单位名称至少 2 个字').max(120),
  taxId: z.string().trim().max(25).optional(),
  contactName: z.string().trim().max(60).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  bankName: z.string().trim().max(120).optional(),
  bankAccount: z.string().trim().max(60).optional(),
  category: z.string().trim().min(1).max(40).optional(),
  notes: z.string().max(500).optional(),
  enabled: z.boolean().optional(),
})
const partnerUpdateSchema = partnerSchema.partial().refine((v) => Object.values(v).some((x) => x !== undefined), '至少提供一个修改字段')
const batchImportSchema = z.object({ items: z.array(partnerSchema).min(1).max(200) })

const planCreateSchema = z.object({
  partnerId: z.string().uuid().nullable().optional(),
  partnerName: z.string().trim().max(120).optional(),
  invoiceId: z.string().uuid().nullable().optional(),
  title: z.string().trim().max(120).optional(),
  amount: z.number().finite().positive('付款金额必须大于 0').max(100_000_000).optional(),
  plannedDate: dateSchema,
  notes: z.string().max(500).optional(),
})
const planUpdateSchema = planCreateSchema.partial().refine((v) => Object.values(v).some((x) => x !== undefined), '至少提供一个修改字段')
const confirmPaymentSchema = z.object({
  paymentDate: dateSchema.optional(),
  paymentMethod: z.string().trim().min(1).max(40).default('银行转账'),
  paymentReference: z.string().trim().max(100).default(''),
  notes: z.string().max(200).optional(),
})
const cancelSchema = z.object({ reason: z.string().trim().max(200).default('') })

@Controller('business-partners')
@Roles('finance', 'boss')
export class BusinessPartnersController {
  constructor(private readonly service: PartnersService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query('type') type?: string, @Query('keyword') keyword?: string) {
    return this.service.list(auth, type, keyword)
  }

  @Get('invoice-candidates')
  candidates(@CurrentAuth() auth: AuthContext) {
    return this.service.invoiceCandidates(auth)
  }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.create(auth, parseWithSchema(partnerSchema, body), req.requestId)
  }

  @Post('batch-import')
  batchImport(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(batchImportSchema, body)
    return this.service.batchImport(auth, input.items, req.requestId)
  }

  @Patch(':id')
  update(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.update(auth, id, parseWithSchema(partnerUpdateSchema, body), req.requestId)
  }

  @Delete(':id')
  remove(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.service.remove(auth, id, req.requestId)
  }
}

@Controller('payment-plans')
@Roles('finance', 'boss')
export class PaymentPlansController {
  constructor(private readonly service: PaymentPlansService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query('status') status?: string) {
    const allowed = ['PENDING', 'OVERDUE', 'PAID', 'CANCELLED']
    return this.service.list(auth, status && allowed.includes(status) ? status : undefined)
  }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.create(auth, parseWithSchema(planCreateSchema, body), req.requestId)
  }

  @Patch(':id')
  update(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.update(auth, id, parseWithSchema(planUpdateSchema, body), req.requestId)
  }

  @Post(':id/confirm-payment')
  @Roles('finance')
  confirmPayment(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.confirmPayment(auth, id, parseWithSchema(confirmPaymentSchema, body), req.requestId)
  }

  @Post(':id/undo-payment')
  @Roles('finance')
  undoPayment(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.service.undoPayment(auth, id, req.requestId)
  }

  @Post(':id/cancel')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(cancelSchema, body || {})
    return this.service.cancel(auth, id, input.reason, req.requestId)
  }
}
