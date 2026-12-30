import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { DepartmentsService } from './departments.service'

const createSchema = z.object({ name: z.string().trim().min(1, '请填写部门名称').max(60) })
const updateSchema = z.object({
  name: z.string().trim().min(1, '请填写部门名称').max(60).optional(),
  active: z.boolean().optional(),
}).refine((value) => value.name !== undefined || value.active !== undefined, { message: '至少提供一个修改字段' })

@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departments: DepartmentsService) {}

  @Get()
  @Roles('hr', 'boss', 'admin')
  list(@CurrentAuth() auth: AuthContext) { return this.departments.list(auth) }

  @Post()
  @Roles('boss', 'admin')
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.departments.create(auth, parseWithSchema(createSchema, body), req.requestId)
  }

  @Patch(':id')
  @Roles('boss', 'admin')
  update(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.departments.update(auth, id, parseWithSchema(updateSchema, body), req.requestId)
  }

  @Delete(':id')
  @Roles('boss', 'admin')
  remove(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.departments.remove(auth, id, req.requestId)
  }
}
