import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { Roles } from '../../common/auth.decorators'
import { parseWithSchema } from '../../common/http'
import { CurrentAuth } from '../../common/current-auth.decorator'
import type { AuthContext } from '../../common/auth.types'
import { LedgerService } from './ledger.service'
import {
  createExpenseSchema,
  createInvoiceSchema,
  createReimbursementSchema,
  recordPaymentSchema,
  rejectReimbursementSchema,
  updateExpenseSchema,
  updateInvoiceSchema,
  updateSettingsSchema,
} from './ledger.schemas'

const BUSINESS_ROLES = ['employee', 'finance', 'boss', 'hr'] as const

@Controller('company/settings')
export class CompanySettingsController {
  constructor(private readonly ledger: LedgerService) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext) {
    return this.ledger.getSettings(auth)
  }

  @Patch()
  @Roles('finance', 'boss', 'admin')
  update(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.ledger.updateSettings(auth, parseWithSchema(updateSettingsSchema, body), req.requestId)
  }
}

@Controller('invoices')
export class InvoicesController {
  constructor(private readonly ledger: LedgerService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return this.ledger.listInvoices(auth)
  }

  @Post()
  @Roles(...BUSINESS_ROLES)
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.ledger.createInvoice(auth, parseWithSchema(createInvoiceSchema, body), req.requestId)
  }

  @Patch(':id')
  @Roles(...BUSINESS_ROLES)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.ledger.updateInvoice(auth, id, parseWithSchema(updateInvoiceSchema, body), req.requestId)
  }

  @Delete(':id')
  @Roles(...BUSINESS_ROLES)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    return this.ledger.deleteInvoice(auth, id, req.requestId)
  }
}

@Controller('expenses')
export class ExpensesController {
  constructor(private readonly ledger: LedgerService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return this.ledger.listExpenses(auth)
  }

  @Post()
  @Roles(...BUSINESS_ROLES)
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.ledger.createExpense(auth, parseWithSchema(createExpenseSchema, body), req.requestId)
  }

  @Patch(':id')
  @Roles(...BUSINESS_ROLES)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.ledger.updateExpense(auth, id, parseWithSchema(updateExpenseSchema, body), req.requestId)
  }

  @Delete(':id')
  @Roles(...BUSINESS_ROLES)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    return this.ledger.deleteExpense(auth, id, req.requestId)
  }
}

@Controller('reimbursements')
export class ReimbursementsController {
  constructor(private readonly ledger: LedgerService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return this.ledger.listReimbursements(auth)
  }

  @Get('stats')
  stats(@CurrentAuth() auth: AuthContext, @Query('month') month?: string) {
    return this.ledger.reimbursementStats(auth, month && /^\d{4}-\d{2}$/.test(month) ? month : undefined)
  }

  @Post()
  @Roles(...BUSINESS_ROLES)
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.ledger.createReimbursement(auth, parseWithSchema(createReimbursementSchema, body), req.requestId)
  }

  @Post(':id/advance')
  @Roles(...BUSINESS_ROLES)
  advance(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    return this.ledger.advanceReimbursement(auth, id, req.requestId)
  }

  @Post(':id/reject')
  @Roles('finance', 'boss')
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(rejectReimbursementSchema, body)
    return this.ledger.rejectReimbursement(auth, id, input.reason, req.requestId)
  }

  @Post(':id/payment')
  @Roles('finance')
  payment(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: FastifyRequest,
  ) {
    return this.ledger.recordPayment(auth, id, parseWithSchema(recordPaymentSchema, body), idempotencyKey?.slice(0, 120), req.requestId)
  }

  @Delete(':id')
  @Roles(...BUSINESS_ROLES)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    return this.ledger.deleteReimbursement(auth, id, req.requestId)
  }
}
