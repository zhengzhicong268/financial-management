import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { NotificationsService } from './notifications.service'

const readSchema = z.object({ ids: z.array(z.string().uuid()).max(100).optional() })
const feedbackSchema = z.object({ content: z.string().trim().min(5, '请至少填写 5 个字的问题或建议描述').max(2000), pagePath: z.string().max(120).default('') })
const replySchema = z.object({ reply: z.string().trim().min(1, '请填写回复内容').max(1000) })

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  my(@CurrentAuth() auth: AuthContext) { return this.service.myNotifications(auth) }

  @Post('read')
  markRead(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.service.markRead(auth, parseWithSchema(readSchema, body).ids)
  }
}

@Controller('feedback')
export class FeedbackController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) { return this.service.listFeedback(auth) }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(feedbackSchema, body)
    return this.service.createFeedback(auth, input.content, input.pagePath, req.requestId)
  }

  @Post(':id/reply')
  @Roles('admin', 'boss')
  reply(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.service.replyFeedback(auth, id, parseWithSchema(replySchema, body).reply, req.requestId)
  }
}
