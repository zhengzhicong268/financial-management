import fs from 'node:fs'
import { Body, Controller, Get, Patch, Post, Query, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { Roles } from '../../common/auth.decorators'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { BackupService } from './backup.service'

const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  intervalHours: z.number().int('间隔小时必须是整数').min(1).max(168).optional(),
  keep: z.number().int('保留份数必须是整数').min(1).max(100).optional(),
  outputDir: z.string().trim().min(1).max(240).optional(),
})

@Controller('backup')
@Roles('finance', 'boss', 'admin')
export class BackupController {
  constructor(private readonly backups: BackupService) {}

  @Get('status')
  status() {
    return this.backups.status()
  }

  @Patch('settings')
  updateSettings(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.backups.updateSettings(auth, parseWithSchema(settingsSchema, body), req.requestId)
  }

  @Post('run-now')
  runNow(@CurrentAuth() auth: AuthContext, @Req() req: FastifyRequest) {
    return this.backups.runNow(auth, req.requestId)
  }

  @Get('download')
  async download(@Query('file') file: string | undefined, @Res() reply: FastifyReply) {
    const current = await this.backups.status()
    const target = this.backups.getArchiveDownload(current.settings.outputDir, file || '')
    reply.header('Content-Type', 'application/gzip')
    reply.header('Content-Length', String(target.size))
    reply.header('Content-Disposition', `attachment; filename="${target.fileName}"`)
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cache-Control', 'private, no-store')
    reply.send(fs.createReadStream(target.full))
  }
}
