import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, type AccountRequestStatus, type RoleCode } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { ApiRole, AuthContext } from '../../common/auth.types'
import { manageableRolesFor } from '../../common/permissions'
import { toJsonValue } from '../../common/json'
import { PasswordService } from '../auth/password.service'

const toDbRole: Record<ApiRole, RoleCode> = {
  employee: 'EMPLOYEE', finance: 'FINANCE', boss: 'BOSS', hr: 'HR', admin: 'ADMIN',
}
const toApiRole = (role: RoleCode) => role.toLowerCase() as ApiRole

function requireRequestReviewer(actor: AuthContext) {
  // 按产品决策：注册申请由人事（HR）处理；最高管理员 admin 保留处理权限用于开发运维。
  if (actor.role !== 'hr' && actor.role !== 'admin') {
    throw new ForbiddenException({ code: 'REQUEST_REVIEW_SCOPE_DENIED', message: '只有人事（HR）或 admin 可以查看和处理账号注册申请' })
  }
}

function serializeRequest(item: {
  id: string
  usernameNormalized: string
  displayName: string
  note: string
  status: AccountRequestStatus
  rejectReason: string
  approvedRole: RoleCode | null
  createdAt: Date
  reviewedAt: Date | null
}, reviewerName: string | null = null) {
  return {
    id: item.id,
    username: item.usernameNormalized,
    name: item.displayName,
    note: item.note,
    status: item.status,
    rejectReason: item.rejectReason,
    ...(item.approvedRole ? { approvedRole: toApiRole(item.approvedRole) } : {}),
    ...(reviewerName ? { reviewerName } : {}),
    createdAt: item.createdAt.toISOString(),
    ...(item.reviewedAt ? { reviewedAt: item.reviewedAt.toISOString() } : {}),
  }
}

export interface SubmitRegisterRequestInput {
  username: string
  name: string
  password: string
  note?: string
  companyId?: string
}

@Injectable()
export class AccountRequestsService {
  constructor(private readonly prisma: PrismaService, private readonly passwords: PasswordService) {}

  async submit(input: SubmitRegisterRequestInput) {
    const username = input.username.trim().toLowerCase()
    const name = input.name.trim()
    const note = (input.note || '').trim()

    const [existingUser, existingPending, company] = await Promise.all([
      this.prisma.user.findUnique({ where: { usernameNormalized: username }, select: { id: true } }),
      this.prisma.accountRequest.findFirst({ where: { usernameNormalized: username, status: 'PENDING' }, select: { id: true } }),
      input.companyId
        ? this.prisma.company.findFirst({ where: { id: input.companyId, status: 'active' } })
        : this.prisma.company.findFirst({ where: { status: 'active' }, orderBy: { createdAt: 'asc' } }),
    ])
    if (existingUser) throw new ConflictException({ code: 'USERNAME_EXISTS', message: '该登录账号已经存在，请直接登录或更换登录账号' })
    if (existingPending) throw new ConflictException({ code: 'REGISTER_REQUEST_PENDING', message: '该登录账号已有一条待人事审核的申请，请耐心等待，不要重复提交' })
    if (!company) throw new BadRequestException({ code: 'COMPANY_UNAVAILABLE', message: '当前没有可加入的启用公司工作空间' })

    // 密码入库前立即做 Argon2id 哈希，任何环节都不落盘明文密码；批准开通时直接复用哈希创建 User。
    const passwordHash = await this.passwords.hash(input.password)
    const created = await this.prisma.accountRequest.create({
      data: { companyId: company.id, usernameNormalized: username, displayName: name, passwordHash, note },
    })
    return { request: serializeRequest(created), message: '申请已提交，人事审核通过后即可使用该账号登录' }
  }

  /** 访客公开查询本人申请进度：只返回最新一条申请的状态、时间与驳回原因，不暴露姓名、备注或哈希。 */
  async statusOf(rawUsername: string) {
    const username = rawUsername.trim().toLowerCase()
    const latest = await this.prisma.accountRequest.findFirst({
      where: { usernameNormalized: username },
      orderBy: { createdAt: 'desc' },
      select: { status: true, rejectReason: true, createdAt: true, reviewedAt: true },
    })
    if (!latest) {
      return { found: false, message: '未找到该登录账号的申请记录，请核对账号名拼写或直接提交开通申请' }
    }
    const messageByStatus: Record<AccountRequestStatus, string> = {
      PENDING: '申请已提交，正在等待人事审核',
      APPROVED: '人事已批准开通，返回登录即可使用你的账号密码登录',
      REJECTED: '该申请未通过审核，可查看原因后重新提交申请',
    }
    return {
      found: true,
      status: latest.status,
      message: messageByStatus[latest.status],
      createdAt: latest.createdAt.toISOString(),
      ...(latest.reviewedAt ? { reviewedAt: latest.reviewedAt.toISOString() } : {}),
      ...(latest.status === 'REJECTED' ? { rejectReason: latest.rejectReason } : {}),
    }
  }

  async list(actor: AuthContext, status?: AccountRequestStatus) {
    requireRequestReviewer(actor)
    const rows = await this.prisma.accountRequest.findMany({
      where: { companyId: actor.companyId, ...(status ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
    })
    const reviewerIds = [...new Set(rows.map((row) => row.reviewedById).filter((id): id is string => Boolean(id)))]
    const reviewers = reviewerIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: reviewerIds } }, select: { id: true, displayName: true } })
      : []
    const nameMap = new Map(reviewers.map((user) => [user.id, user.displayName]))
    const sorted = [...rows].sort((a, b) => {
      const orderA = a.status === 'PENDING' ? 0 : 1
      const orderB = b.status === 'PENDING' ? 0 : 1
      return orderA !== orderB ? orderA - orderB : b.createdAt.getTime() - a.createdAt.getTime()
    })
    return sorted.map((row) => serializeRequest(row, row.reviewedById ? nameMap.get(row.reviewedById) || null : null))
  }

  async approve(actor: AuthContext, id: string, role: ApiRole, requestId?: string) {
    requireRequestReviewer(actor)
    if (!manageableRolesFor(actor).includes(role)) {
      throw new ForbiddenException({ code: 'ROLE_SCOPE_DENIED', message: '当前身份只能批准为允许管理的角色（人事只能批准开通员工账号）' })
    }

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ locked: number }>>`SELECT 1::int AS locked FROM "account_requests" WHERE "id" = ${id}::uuid FOR UPDATE`
      if (!locked.length) throw new NotFoundException({ code: 'REGISTER_REQUEST_NOT_FOUND', message: '申请记录不存在' })
      const request = await tx.accountRequest.findFirst({ where: { id, companyId: actor.companyId } })
      if (!request) throw new NotFoundException({ code: 'REGISTER_REQUEST_NOT_FOUND', message: '申请记录不存在' })
      if (request.status !== 'PENDING') throw new ConflictException({ code: 'REGISTER_REQUEST_ALREADY_REVIEWED', message: '该申请已被处理过，不能重复审批' })

      const existingUser = await tx.user.findUnique({ where: { usernameNormalized: request.usernameNormalized }, select: { id: true } })
      if (existingUser) throw new ConflictException({ code: 'USERNAME_EXISTS', message: '该登录账号已被其他账号占用，无法开通，请驳回该申请' })

      const now = new Date()
      const user = await tx.user.create({
        data: { usernameNormalized: request.usernameNormalized, displayName: request.displayName, passwordHash: request.passwordHash, status: 'ACTIVE' },
      })
      const membership = await tx.membership.create({
        data: { companyId: request.companyId, userId: user.id, role: toDbRole[role], status: 'ACTIVE' },
      })
      const updated = await tx.accountRequest.update({
        where: { id: request.id },
        data: { status: 'APPROVED', reviewedById: actor.userId, reviewedAt: now, rejectReason: '', approvedRole: toDbRole[role], membershipId: membership.id },
      })
      await tx.auditLog.create({
        data: {
          companyId: actor.companyId, actorUserId: actor.userId, action: 'account.request.approve',
          entityType: 'AccountRequest', entityId: request.id,
          afterJson: toJsonValue({ username: user.usernameNormalized, name: user.displayName, role, membershipId: membership.id }),
          requestId: requestId || null,
        },
      })
      return {
        request: serializeRequest(updated, actor.name),
        account: { membershipId: membership.id, userId: user.id, username: user.usernameNormalized, name: user.displayName, role },
      }
    })
  }

  async reject(actor: AuthContext, id: string, reason: string, requestId?: string) {
    requireRequestReviewer(actor)
    const cleanReason = reason.trim() || '人事审核未通过'
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ locked: number }>>`SELECT 1::int AS locked FROM "account_requests" WHERE "id" = ${id}::uuid FOR UPDATE`
      if (!locked.length) throw new NotFoundException({ code: 'REGISTER_REQUEST_NOT_FOUND', message: '申请记录不存在' })
      const request = await tx.accountRequest.findFirst({ where: { id, companyId: actor.companyId } })
      if (!request) throw new NotFoundException({ code: 'REGISTER_REQUEST_NOT_FOUND', message: '申请记录不存在' })
      if (request.status !== 'PENDING') throw new ConflictException({ code: 'REGISTER_REQUEST_ALREADY_REVIEWED', message: '该申请已被处理过，不能重复审批' })

      const updated = await tx.accountRequest.update({
        where: { id: request.id },
        data: { status: 'REJECTED', reviewedById: actor.userId, reviewedAt: new Date(), rejectReason: cleanReason },
      })
      await tx.auditLog.create({
        data: {
          companyId: actor.companyId, actorUserId: actor.userId, action: 'account.request.reject',
          entityType: 'AccountRequest', entityId: request.id,
          afterJson: toJsonValue({ username: request.usernameNormalized, reason: cleanReason }),
          requestId: requestId || null,
        },
      })
      return { request: serializeRequest(updated, actor.name) }
    })
  }
}
