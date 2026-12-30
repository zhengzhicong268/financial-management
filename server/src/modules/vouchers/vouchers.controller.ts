import { Body, Controller, Get, Put, Query, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import { shanghaiDate } from '../ledger/ledger.rules'
import type { AuthContext } from '../../common/auth.types'
import { VouchersService } from './vouchers.service'

const configSchema = z.object({
  bankSubject: z.string().trim().min(1, '请填写银行存款科目').max(100),
  incomeSubject: z.string().trim().min(1, '请填写收入科目').max(100),
  taxSubject: z.string().trim().min(1, '请填写进项税额科目').max(100),
  salarySubject: z.string().trim().min(1, '请填写工资费用科目').max(100),
  withholdingSubject: z.string().trim().min(1, '请填写代扣款科目').max(100),
  separateTax: z.boolean(),
  categoryMap: z.record(z.string().trim().min(1).max(40), z.string().trim().min(1).max(100)).refine((obj) => Object.keys(obj).length <= 50, '科目映射类别数量过多'),
})

@Controller('vouchers')
@Roles('finance', 'boss')
export class VouchersController {
  constructor(private readonly service: VouchersService) {}

  @Get('config')
  getConfig(@CurrentAuth() auth: AuthContext) {
    return this.service.getConfig(auth)
  }

  @Put('config')
  @Roles('finance')
  saveConfig(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.saveConfig(auth, parseWithSchema(configSchema, body), req.requestId)
  }

  @Get('preview')
  preview(@CurrentAuth() auth: AuthContext, @Query('month') month?: string) {
    const validMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : shanghaiDate(new Date()).slice(0, 7)
    return this.service.preview(auth, validMonth)
  }

  @Get('export')
  async export(@CurrentAuth() auth: AuthContext, @Query('month') month: string | undefined, @Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const validMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : shanghaiDate(new Date()).slice(0, 7)
    const buffer = await this.service.exportWorkbook(auth, validMonth, req.requestId)
    const name = `记账凭证_${validMonth}.xlsx`
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Length', String(buffer.length))
    reply.header('Content-Disposition', `attachment; filename="vouchers-${validMonth}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`)
    reply.header('Cache-Control', 'no-store')
    reply.send(buffer)
  }
}
