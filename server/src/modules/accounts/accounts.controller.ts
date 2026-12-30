import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { Roles } from '../../common/auth.decorators'
import { parseWithSchema } from '../../common/http'
import { passwordPolicySchema } from '../../common/password-policy'
import type { AuthContext } from '../../common/auth.types'
import { AccountsService } from './accounts.service'

const roleSchema = z.enum(['employee', 'finance', 'boss', 'hr', 'admin'])
const createSchema = z.object({
  username: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/),
  name: z.string().trim().min(1).max(60),
  password: passwordPolicySchema,
  role: roleSchema,
  departmentId: z.string().uuid().nullable().optional(),
  isDepartmentManager: z.boolean().optional(),
})
const updateSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  role: roleSchema.optional(),
  active: z.boolean().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  isDepartmentManager: z.boolean().optional(),
}).refine((value) => value.name !== undefined || value.role !== undefined || value.active !== undefined || value.departmentId !== undefined || value.isDepartmentManager !== undefined, { message: '至少提供一个修改字段' })
const passwordSchema = z.object({ newPassword: passwordPolicySchema })

@Controller('accounts')
@Roles('hr', 'boss', 'admin')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return this.accounts.list(auth)
  }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.accounts.create(auth, parseWithSchema(createSchema, body), req.requestId)
  }

  @Patch(':membershipId')
  update(@CurrentAuth() auth: AuthContext, @Param('membershipId') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.accounts.update(auth, id, parseWithSchema(updateSchema, body), req.requestId)
  }

  @Post(':membershipId/password-reset')
  async resetPassword(@CurrentAuth() auth: AuthContext, @Param('membershipId') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    const input = parseWithSchema(passwordSchema, body)
    await this.accounts.resetPassword(auth, id, input.newPassword, req.requestId)
    return { ok: true }
  }
}
