import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { generateInviteCode } from '../../common/invite-code'
import { toJsonValue } from '../../common/json'
import { PasswordService } from '../auth/password.service'

export interface RegisterCompanyInput {
  companyName: string
  taxId?: string
  username: string
  name: string
  password: string
}

@Injectable()
export class CompaniesService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly passwords: PasswordService) {}

  publicConfig() {
    return { allowCompanyCreation: this.config.get<boolean>('ALLOW_COMPANY_CREATION', true) }
  }

  private async uniqueInviteCode(): Promise<string> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = generateInviteCode()
      const exists = await this.prisma.company.findUnique({ where: { inviteCode: code }, select: { id: true } })
      if (!exists) return code
    }
    throw new Error('邀请码生成冲突次数过多')
  }

  async registerCompany(input: RegisterCompanyInput) {
    // 1A 决策：开关控制自助建公司；创始人自动成为本公司 BOSS，平台 admin 仍由初始化令牌管理
    if (!this.config.get<boolean>('ALLOW_COMPANY_CREATION', true)) {
      throw new ForbiddenException({ code: 'COMPANY_CREATION_DISABLED', message: '当前服务器未开放自助创建企业，请联系系统管理员开通' })
    }
    const companyName = input.companyName.trim()
    const taxId = input.taxId?.trim().toUpperCase() || null
    const username = input.username.trim().toLowerCase()
    const name = input.name.trim()

    const [existingUser, sameNameCompany, sameTaxCompany] = await Promise.all([
      this.prisma.user.findUnique({ where: { usernameNormalized: username }, select: { id: true } }),
      this.prisma.company.findFirst({ where: { name: companyName, status: 'active' }, select: { id: true } }),
      taxId ? this.prisma.company.findFirst({ where: { taxId, status: 'active' }, select: { id: true } }) : Promise.resolve(null),
    ])
    if (existingUser) throw new ConflictException({ code: 'USERNAME_EXISTS', message: '该登录账号已被使用，请更换登录账号' })
    if (sameNameCompany) throw new ConflictException({ code: 'COMPANY_NAME_EXISTS', message: '系统中已存在同名的启用企业。如果你是想加入这家公司，请向人事索取公司邀请码并选择「申请加入公司」。' })
    if (sameTaxCompany) throw new ConflictException({ code: 'COMPANY_TAX_ID_EXISTS', message: '该统一社会信用代码已绑定其他启用企业，请核对后再填写' })

    const inviteCode = await this.uniqueInviteCode()
    const passwordHash = await this.passwords.hash(input.password)
    try {
      return await this.prisma.$transaction(async (tx) => {
        const company = await tx.company.create({
          data: { name: companyName, taxId, inviteCode },
        })
        const user = await tx.user.create({
          data: { usernameNormalized: username, displayName: name, passwordHash, status: 'ACTIVE' },
        })
        const membership = await tx.membership.create({
          data: { companyId: company.id, userId: user.id, role: 'BOSS', status: 'ACTIVE' },
        })
        await tx.auditLog.create({
          data: {
            companyId: company.id, actorUserId: user.id, action: 'company.register',
            entityType: 'Company', entityId: company.id,
            afterJson: toJsonValue({ companyName, inviteCode, founderRole: 'boss', membershipId: membership.id }),
          },
        })
        return {
          company: { id: company.id, name: company.name, inviteCode: company.inviteCode },
          user: { id: user.id, username: user.usernameNormalized, name: user.displayName, role: 'boss' },
        }
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'REGISTER_CONFLICT', message: '账号名或企业信息与他人同时注册冲突，请刷新后重试' })
      }
      throw error
    }
  }

  async getInviteCode(actor: AuthContext) {
    const company = await this.prisma.company.findFirst({ where: { id: actor.companyId, status: 'active' } })
    if (!company) throw new BadRequestException({ code: 'COMPANY_UNAVAILABLE', message: '公司不可用' })
    return { companyName: company.name, inviteCode: company.inviteCode }
  }

  async resetInviteCode(actor: AuthContext, requestId?: string) {
    const nextCode = await this.uniqueInviteCode()
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.company.update({ where: { id: actor.companyId }, data: { inviteCode: nextCode } })
      await tx.auditLog.create({
        data: {
          companyId: actor.companyId, actorUserId: actor.userId, action: 'company.invite_code.reset',
          entityType: 'Company', entityId: row.id,
          afterJson: toJsonValue({ inviteCode: nextCode }),
          requestId: requestId || null,
        },
      })
      return row
    })
    return { companyName: updated.name, inviteCode: updated.inviteCode }
  }
}
