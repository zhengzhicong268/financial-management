import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import type { AuthContext } from '../../common/auth.types'
import { AttachmentsService } from './attachments.service'

@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post()
  @Roles('employee', 'finance', 'boss', 'hr')
  async upload(@CurrentAuth() auth: AuthContext, @Req() req: FastifyRequest) {
    let part
    try {
      part = await req.file()
    } catch {
      throw new BadRequestException({ code: 'MULTIPART_ERROR', message: '上传请求格式不正确，请使用 multipart/form-data 字段 file' })
    }
    if (!part) throw new BadRequestException({ code: 'FILE_REQUIRED', message: '请选择要上传的发票文件' })
    try {
      const buffer = await part.toBuffer()
      if (part.file.truncated) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: '单个附件不能超过 10 MB' })
      return await this.attachments.upload(auth, { filename: part.filename, mimetype: part.mimetype, buffer }, req.requestId)
    } catch (error) {
      if (error instanceof BadRequestException) throw error
      throw new BadRequestException({ code: 'FILE_READ_ERROR', message: '文件读取失败或超过 10 MB 大小限制' })
    }
  }

  @Get(':id')
  async download(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('download') downloadFlag: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const file = await this.attachments.getAuthorizedFile(auth, id)
    const isXml = file.mimeType === 'application/xml'
    const disposition = downloadFlag === '1' || isXml || file.mimeType === 'application/ofd' ? 'attachment' : 'inline'
    const asciiFallback = `attachment.${file.fileName.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') || 'bin'}`
    reply.header('Content-Type', file.mimeType)
    reply.header('Content-Length', String(file.byteSize))
    reply.header('Content-Disposition', `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`)
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cache-Control', 'private, no-store')
    reply.send(file.buffer)
  }
}
