import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { AccountRequestStatus } from '@prisma/client'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { Public, Roles } from '../../common/auth.decorators'
import { parseWithSchema } from '../../common/http'
import { passwordPolicySchema } from '../../common/password-policy'
import type { ApiRole, AuthContext } from '../../common/auth.types'
import { AccountRequestsService } from './account-requests.service'

const submitSchema = z.object({
  username: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/, '登录账号需以字母开头，使用 3～32 位字母、数字、点、下划线或短横线'),
  name: z.string().trim().min(1).max(60),
  password: passwordPolicySchema,
  inviteCode: z.string().trim().min(6, '请填写公司邀请码（可向人事或老板索取）').max(32),
  note: z.string().trim().max(200).optional().default(''),
})

const approveSchema = z.object({
  role: z.enum(['employee', 'finance', 'boss', 'hr', 'admin']).optional().default('employee'),
})

const rejectSchema = z.object({
  reason: z.string().trim().max(200).optional().default(''),
})

const listStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED'])

@Controller('account-requests')
export class AccountRequestsController {
  constructor(private readonly requests: AccountRequestsService) {}

  @Public()
  @Post()
  async submit(@Body() body: unknown) {
    return this.requests.submit(parseWithSchema(submitSchema, body))
  }

  @Public()
  @Get('status')
  status(@Query('username') username?: string) {
    const input = parseWithSchema(z.object({ username: z.string().trim().min(1, '请输入申请时使用的登录账号').max(64) }), { username })
    return this.requests.statusOf(input.username)
  }

  @Get()
  @Roles('hr', 'admin')
  list(@CurrentAuth() auth: AuthContext, @Query('status') status?: string) {
    const parsedStatus = status ? parseWithSchema(listStatusSchema, status) as AccountRequestStatus : undefined
    return this.requests.list(auth, parsedStatus)
  }

  @Post(':id/approve')
  @Roles('hr', 'admin')
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(approveSchema, body ?? {})
    return this.requests.approve(auth, id, input.role as ApiRole, req.requestId)
  }

  @Post(':id/reject')
  @Roles('hr', 'admin')
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(rejectSchema, body ?? {})
    return this.requests.reject(auth, id, input.reason, req.requestId)
  }
}
