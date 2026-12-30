import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { canViewCompanyBudget } from '../../common/permissions'
import type { Prisma } from '@prisma/client'

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  private async visibilityWhere(auth: AuthContext): Promise<Prisma.NotificationWhereInput> {
    if (canViewCompanyBudget(auth)) return { recipientUserId: auth.userId }
    let deptBudgetVisible = false
    if (auth.isDepartmentManager && auth.departmentId) {
      const dept = await this.prisma.department.findFirst({ where: { id: auth.departmentId, companyId: auth.companyId, active: true }, select: { id: true } })
      deptBudgetVisible = Boolean(dept)
    }
    return {
      recipientUserId: auth.userId,
      OR: [
        { category: { not: 'BUDGET' } },
        ...(deptBudgetVisible ? [{ category: 'BUDGET', departmentId: auth.departmentId || '' }] : []),
      ],
    }
  }

  async myNotifications(auth: AuthContext) {
    const where = await this.visibilityWhere(auth)
    const [items, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 30 }),
      this.prisma.notification.count({ where: { ...where, readAt: null } }),
    ])
    return {
      unreadCount,
      items: items.map((n) => ({
        id: n.id, title: n.title, body: n.body,
        link: n.category === 'BUDGET' && !n.link.startsWith('/budgets') ? '' : n.link,
        read: Boolean(n.readAt), createdAt: n.createdAt.toISOString(),
      })),
    }
  }

  async markRead(auth: AuthContext, ids?: string[]) {
    const visibility = await this.visibilityWhere(auth)
    await this.prisma.notification.updateMany({
      where: { AND: [visibility, { readAt: null, ...(ids?.length ? { id: { in: ids } } : {}) }] },
      data: { readAt: new Date() },
    })
    return this.myNotifications(auth)
  }

  async createFeedback(auth: AuthContext, content: string, pagePath: string, requestId?: string) {
    const row = await this.prisma.feedback.create({
      data: { companyId: auth.companyId, submitterUserId: auth.userId, submitterName: auth.name, content: content.trim(), pagePath: pagePath.slice(0, 120) },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'feedback.create', entityType: 'Feedback', entityId: row.id, afterJson: toJsonValue({ content: content.slice(0, 100) }), requestId: requestId || null },
    })
    return row
  }

  async listFeedback(auth: AuthContext) {
    const canSeeAll = ['admin', 'boss'].includes(auth.role)
    const rows = await this.prisma.feedback.findMany({
      where: { companyId: auth.companyId, ...(canSeeAll ? {} : { submitterUserId: auth.userId }) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    return rows.map((f) => ({
      id: f.id, submitterName: f.submitterName, content: f.content, pagePath: f.pagePath, status: f.status,
      reply: f.reply, repliedAt: f.repliedAt?.toISOString() || null, createdAt: f.createdAt.toISOString(), canReply: canSeeAll,
    }))
  }

  async replyFeedback(auth: AuthContext, id: string, reply: string, requestId?: string) {
    const f = await this.prisma.feedback.findFirst({ where: { id, companyId: auth.companyId } })
    if (!f) throw new NotFoundException({ code: 'FEEDBACK_NOT_FOUND', message: '反馈记录不存在' })
    const row = await this.prisma.feedback.update({
      where: { id },
      data: { reply: reply.trim(), status: 'RESOLVED', repliedById: auth.userId, repliedAt: new Date() },
    })
    await this.prisma.notification.create({
      data: {
        companyId: auth.companyId, recipientUserId: f.submitterUserId,
        title: '你提交的问题反馈有了新回复', body: reply.trim().slice(0, 120),
      },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'feedback.reply', entityType: 'Feedback', entityId: id, afterJson: toJsonValue({ reply }), requestId: requestId || null },
    })
    return row
  }
}
