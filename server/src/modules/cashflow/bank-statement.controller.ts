import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Query, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { BankStatementService } from './bank-statement.service'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '交易日期格式应为 YYYY-MM-DD')
const importSchema = z.object({
  fileName: z.string().trim().min(1).max(200).default('银行流水.xlsx'),
  rows: z.array(z.object({
    tradeDate: dateSchema,
    summary: z.string().max(200).default(''),
    counterparty: z.string().max(120).default(''),
    direction: z.enum(['INCOME', 'EXPENSE']),
    amount: z.number().finite().positive('金额必须大于 0').max(100_000_000),
    balance: z.number().finite().nonnegative().nullable().optional(),
    serialNo: z.string().max(120).optional(),
    selectedEntryId: z.string().uuid().nullable().optional(),
  })).min(1, '请至少选择一行要导入的银行流水').max(1000, '单次最多导入 1000 行'),
})
const reconcileSchema = z.object({ entryId: z.string().uuid().nullable() })

@Controller('cashflow/bank-statements')
export class BankStatementController {
  constructor(private readonly service: BankStatementService) {}

  @Get('template')
  @Roles('finance', 'boss', 'admin')
  async template(@Res() reply: FastifyReply) {
    const buffer = await this.service.template()
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Length', String(buffer.length))
    reply.header('Content-Disposition', `attachment; filename="bank-statement-template.xlsx"; filename*=UTF-8''${encodeURIComponent('银行流水导入模板.xlsx')}`)
    reply.header('Cache-Control', 'no-store')
    reply.send(buffer)
  }

  @Get()
  @Roles('finance', 'boss', 'admin')
  list(@CurrentAuth() auth: AuthContext, @Query('month') month?: string, @Query('status') status?: string) {
    const safeStatus = status === 'MATCHED' || status === 'UNMATCHED' ? status : undefined
    return this.service.list(auth, month, safeStatus)
  }

  @Post('preview')
  @Roles('finance', 'boss')
  async preview(@CurrentAuth() auth: AuthContext, @Req() req: FastifyRequest) {
    let part
    try {
      part = await req.file()
    } catch {
      throw new BadRequestException({ code: 'MULTIPART_ERROR', message: '请使用 multipart/form-data 字段 file 上传银行流水文件' })
    }
    if (!part) throw new BadRequestException({ code: 'FILE_REQUIRED', message: '请选择银行流水 .xlsx 或 .csv 文件' })
    const buffer = await part.toBuffer()
    if (part.file.truncated) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: '银行流水文件过大（上限 8 MB）' })
    return this.service.preview(auth, buffer, part.filename)
  }

  @Post('import')
  @Roles('finance', 'boss')
  importRows(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(importSchema, body)
    return this.service.importRows(auth, input.fileName, input.rows, req.requestId)
  }

  @Post(':id/reconcile')
  @Roles('finance', 'boss')
  reconcile(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(reconcileSchema, body)
    return this.service.reconcile(auth, id, input.entryId, req.requestId)
  }

  @Delete(':id')
  @Roles('finance', 'boss')
  remove(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.service.remove(auth, id, req.requestId)
  }
}
