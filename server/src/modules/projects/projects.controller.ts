import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Roles } from '../../common/auth.decorators'
import { CurrentAuth } from '../../common/current-auth.decorator'
import { parseWithSchema } from '../../common/http'
import type { AuthContext } from '../../common/auth.types'
import { ProjectsService } from './projects.service'

const moneyField = z.number().finite().min(0).max(100_000_000)
const createSchema = z.object({
  name: z.string().trim().min(1, '请填写项目名称').max(80),
  department: z.string().trim().max(60).default(''),
  budget: moneyField.default(0),
  warnPct: z.number().int().min(10).max(100).default(80),
  hardBlock: z.boolean().default(false),
})
const updateSchema = createSchema.partial().refine((v) => Object.values(v).some((x) => x !== undefined), '至少提供一个修改字段')

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @Roles('finance', 'boss')
  list(@CurrentAuth() auth: AuthContext) { return this.projects.list(auth) }

  @Get('options')
  listOptions(@CurrentAuth() auth: AuthContext) { return this.projects.listOptions(auth) }

  @Post()
  @Roles('finance', 'boss')
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.projects.create(auth, parseWithSchema(createSchema, body), req.requestId)
  }

  @Patch(':id')
  @Roles('finance', 'boss')
  update(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.projects.update(auth, id, parseWithSchema(updateSchema, body), req.requestId)
  }

  @Delete(':id')
  @Roles('finance', 'boss')
  remove(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Req() req: FastifyRequest) {
    return this.projects.remove(auth, id, req.requestId)
  }
}
