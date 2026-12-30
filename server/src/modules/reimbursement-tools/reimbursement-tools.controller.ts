import { BadRequestException, Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import { dateToUtcMidnight } from '../ledger/ledger.schemas'
import type { AuthContext } from '../../common/auth.types'
import { ReimbursementToolsService } from './reimbursement-tools.service'

const idsSchema = z.object({
  ids: z.array(z.string().uuid('单据 ID 格式不正确')).min(1, '请至少勾选一张报销单').max(100, '单次最多选择 100 张报销单'),
})

const batchPaymentSchema = idsSchema.extend({
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '打款日期格式应为 YYYY-MM-DD').refine((value) => {
    const d = dateToUtcMidnight(value)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
  }, '打款日期不存在'),
  paymentMethod: z.string().trim().min(1, '请填写付款方式').max(40),
  transactionReference: z.string().trim().max(120).default(''),
  note: z.string().max(500).default(''),
})

function sendBinary(reply: FastifyReply, buffer: Buffer, contentType: string, fileName: string) {
  const asciiFallback = fileName.endsWith('.zip') ? 'reimbursement-files.zip' : 'reimbursement-export.xlsx'
  reply.header('Content-Type', contentType)
  reply.header('Content-Length', String(buffer.length))
  reply.header('Content-Disposition', `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`)
  reply.header('X-Content-Type-Options', 'nosniff')
  reply.header('Cache-Control', 'private, no-store')
  reply.send(buffer)
}

@Controller('reimbursements')
export class ReimbursementToolsController {
  constructor(private readonly tools: ReimbursementToolsService) {}

  @Post('export-sheet')
  @HttpCode(200)
  async exportSheet(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Res() reply: FastifyReply) {
    const input = parseWithSchema(idsSchema, body)
    const result = await this.tools.exportSheet(auth, input.ids)
    const day = new Date().toISOString().slice(0, 10)
    sendBinary(reply, result.buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `报销单签字归档_${day}.xlsx`)
  }

  @Post('batch-payment')
  @Roles('finance')
  batchPayment(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.tools.batchPayment(auth, parseWithSchema(batchPaymentSchema, body), req.requestId)
  }

  @Post('download-zip')
  @HttpCode(200)
  async downloadZip(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Res() reply: FastifyReply) {
    const input = parseWithSchema(idsSchema, body)
    const result = await this.tools.downloadZip(auth, input.ids)
    sendBinary(reply, result.buffer, 'application/zip', `报销发票原件_${new Date().toISOString().slice(0, 10)}.zip`)
  }

  @Get('expense-import-template')
  async expenseImportTemplate(@Res() reply: FastifyReply) {
    const buffer = await this.tools.expenseImportTemplate()
    sendBinary(reply, buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '费用批量导入模板.xlsx')
  }

  @Post('import-expenses')
  @Roles('employee', 'finance', 'boss', 'hr')
  async importExpenses(@CurrentAuth() auth: AuthContext, @Req() req: FastifyRequest) {
    let part
    try {
      part = await req.file()
    } catch {
      throw new BadRequestException({ code: 'MULTIPART_ERROR', message: '请使用 multipart/form-data 字段 file 上传 Excel 文件' })
    }
    if (!part) throw new BadRequestException({ code: 'FILE_REQUIRED', message: '请选择要导入的 .xlsx 文件' })
    if (!part.filename.toLowerCase().endsWith('.xlsx')) {
      throw new BadRequestException({ code: 'IMPORT_TYPE_INVALID', message: '仅支持 .xlsx 格式的 Excel 模板（不支持旧版 .xls）' })
    }
    try {
      const buffer = await part.toBuffer()
      if (part.file.truncated) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Excel 文件过大' })
      return await this.tools.importExpenses(auth, buffer, req.requestId)
    } catch (error) {
      if (error instanceof BadRequestException) throw error
      throw new BadRequestException({ code: 'IMPORT_READ_FAILED', message: '读取导入文件失败' })
    }
  }
}
