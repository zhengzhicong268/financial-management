import { Body, Controller, Get, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Public, Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import { passwordPolicySchema } from '../../common/password-policy'
import type { AuthContext } from '../../common/auth.types'
import { CompaniesService } from './companies.service'

const registerCompanySchema = z.object({
  companyName: z.string().trim().min(2, '企业名称至少 2 个字').max(100),
  taxId: z.string().trim().max(20).optional(),
  username: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/, '登录账号需以字母开头，使用 3～32 位字母、数字、点、下划线或短横线'),
  name: z.string().trim().min(1, '请填写创始人真实姓名').max(60),
  password: passwordPolicySchema,
})

@Controller('companies')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Public()
  @Get('public-config')
  publicConfig() {
    return this.companies.publicConfig()
  }

  @Public()
  @Post('register')
  register(@Body() body: unknown) {
    return this.companies.registerCompany(parseWithSchema(registerCompanySchema, body))
  }

  @Get('current/invite-code')
  @Roles('hr', 'boss', 'admin')
  inviteCode(@CurrentAuth() auth: AuthContext) {
    return this.companies.getInviteCode(auth)
  }

  @Post('current/invite-code/reset')
  @Roles('hr', 'boss', 'admin')
  resetInviteCode(@CurrentAuth() auth: AuthContext, @Req() req: FastifyRequest) {
    return this.companies.resetInviteCode(auth, req.requestId)
  }
}
