import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { PayrollService } from './payroll.service'

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, '期间格式应为 YYYY-MM')
const nonNegMoney = z.number().finite().min(0).max(100_000_000)
const profileSchema = z.object({
  employeeType: z.enum(['REGULAR', 'LABOR']).default('REGULAR'),
  baseSalary: nonNegMoney,
  socialBase: nonNegMoney.optional(),
  housingBase: nonNegMoney.optional(),
  extraDeduction: nonNegMoney.optional(),
  otherDeduction: nonNegMoney.optional(),
  notes: z.string().max(300).default(''),
})
const configSchema = z.object({
  pensionRateBp: z.number().int().min(0).max(5000),
  medicalRateBp: z.number().int().min(0).max(5000),
  medicalFixed: nonNegMoney.max(10000),
  unemploymentRateBp: z.number().int().min(0).max(5000),
  housingFundRateBp: z.number().int().min(0).max(5000),
  companyHousingFundRateBp: z.number().int().min(0).max(5000),
})
const calculateSchema = z.object({
  period: periodSchema,
  userIds: z.array(z.string().uuid()).max(200).optional(),
  overrides: z.record(z.string(), nonNegMoney).optional(),
})
const statusSchema = z.object({
  action: z.enum(['PAID', 'UNDO_PAID', 'CANCEL']),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

@Controller('payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('rates')
  getRates(@CurrentAuth() auth: AuthContext) { return this.payroll.getRatesPublic(auth) }

  @Get('my-profile')
  myProfile(@CurrentAuth() auth: AuthContext) { return this.payroll.myProfile(auth) }

  @Get('my')
  myRecords(@CurrentAuth() auth: AuthContext, @Query('year') year?: string) {
    const validYear = year && /^\d{4}$/.test(year) ? year : undefined
    return this.payroll.myRecords(auth, validYear)
  }

  @Get('config')
  @Roles('finance', 'boss')
  getConfig(@CurrentAuth() auth: AuthContext) { return this.payroll.getConfig(auth) }

  @Put('config')
  @Roles('finance', 'boss')
  updateConfig(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.payroll.updateConfig(auth, parseWithSchema(configSchema, body), req.requestId)
  }

  @Get('profiles')
  @Roles('finance', 'boss')
  listProfiles(@CurrentAuth() auth: AuthContext) { return this.payroll.listProfiles(auth) }

  @Put('profiles/:userId')
  @Roles('finance', 'boss')
  upsertProfile(@CurrentAuth() auth: AuthContext, @Param('userId') userId: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.payroll.upsertProfile(auth, userId, parseWithSchema(profileSchema, body), req.requestId)
  }

  @Get('records')
  @Roles('finance', 'boss')
  listRecords(@CurrentAuth() auth: AuthContext, @Query('period') period?: string) {
    return this.payroll.listRecords(auth, period && periodSchema.safeParse(period).success ? period : undefined)
  }

  @Post('calculate')
  @Roles('finance', 'boss')
  calculateMonth(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.payroll.calculateMonth(auth, parseWithSchema(calculateSchema, body), req.requestId)
  }

  @Post(':id/status')
  @HttpCode(200)
  @Roles('finance', 'boss')
  updateStatus(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(statusSchema, body)
    return this.payroll.updateRecordStatus(auth, id, input.action, input.paymentDate, req.requestId)
  }

  @Get('export-workbook')
  @Roles('finance', 'boss')
  async exportWorkbook(@CurrentAuth() auth: AuthContext, @Query('period') period: string | undefined, @Res() reply: FastifyReply) {
    const validPeriod = period && periodSchema.safeParse(period).success ? period : new Date().toISOString().slice(0, 7)
    const buffer = await this.payroll.exportWorkbook(auth, validPeriod)
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Length', String(buffer.length))
    reply.header('Content-Disposition', `attachment; filename="payroll.xlsx"; filename*=UTF-8''${encodeURIComponent(`工资发放与工资条_${validPeriod}.xlsx`)}`)
    reply.header('Cache-Control', 'private, no-store')
    reply.send(buffer)
  }
}
