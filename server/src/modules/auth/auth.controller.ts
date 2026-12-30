import { Body, Controller, ForbiddenException, Get, Headers, Ip, Post, Req, Res } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { Public, Roles } from '../../common/auth.decorators'
import { parseWithSchema } from '../../common/http'
import { passwordPolicySchema } from '../../common/password-policy'
import type { AuthContext } from '../../common/auth.types'
import { AuthService } from './auth.service'

const loginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  companyId: z.string().uuid().optional(),
})

const bootstrapSchema = z.object({
  companyName: z.string().trim().min(2).max(100),
  taxId: z.string().trim().max(20).optional(),
  username: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/),
  name: z.string().trim().min(1).max(60),
  password: passwordPolicySchema,
})

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordPolicySchema,
})

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly config: ConfigService) {}

  @Public()
  @Post('login')
  async login(@Body() body: unknown, @Ip() ip: string, @Headers('user-agent') userAgent: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    const input = parseWithSchema(loginSchema, body)
    const result = await this.auth.login(input, ip, userAgent)
    reply.setCookie(this.cookieName(), result.token, this.cookieOptions())
    return result.body
  }

  @Public()
  @Post('bootstrap')
  bootstrap(@Body() body: unknown, @Headers('x-bootstrap-token') token: string | undefined) {
    if (!token) throw new ForbiddenException({ code: 'BOOTSTRAP_DISABLED', message: '缺少初始化令牌' })
    const input = parseWithSchema(bootstrapSchema, body)
    return this.auth.bootstrap(input, token)
  }

  @Get('me')
  me(@CurrentAuth() auth: AuthContext) {
    return this.auth.me(auth)
  }

  @Post('logout')
  async logout(@CurrentAuth() auth: AuthContext, @Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    await this.auth.logout(auth, request.requestId)
    reply.clearCookie(this.cookieName(), { path: '/' })
    return { ok: true }
  }

  @Post('change-password')
  @Roles('employee', 'finance', 'boss', 'hr', 'admin')
  async changePassword(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    const input = parseWithSchema(changePasswordSchema, body)
    await this.auth.changePassword(auth, input.currentPassword, input.newPassword)
    return { ok: true }
  }

  private cookieName() {
    return this.config.get<string>('SESSION_COOKIE_NAME', 'mingxi_session')
  }

  private cookieOptions() {
    const ttlHours = this.config.get<number>('SESSION_TTL_HOURS', 12)
    return {
      path: '/',
      httpOnly: true,
      secure: this.config.get<boolean>('COOKIE_SECURE', false),
      sameSite: 'lax' as const,
      maxAge: ttlHours * 3600,
    }
  }
}
