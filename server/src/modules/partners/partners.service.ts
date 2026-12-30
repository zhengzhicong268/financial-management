import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import type { BusinessPartner } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { checkTaxId, normalizeTaxId } from '../../common/tax-id'

export interface PartnerInput {
  type?: string
  name: string
  taxId?: string
  contactName?: string
  contactPhone?: string
  bankName?: string
  bankAccount?: string
  category?: string
  notes?: string
  enabled?: boolean
}

function serializePartner(p: BusinessPartner, stats?: { invoiceCount: number; invoiceAmount: number; pendingPlanCount: number }) {
  return {
    id: p.id, type: p.type, name: p.name, taxId: p.taxId, contactName: p.contactName, contactPhone: p.contactPhone,
    bankName: p.bankName, bankAccount: p.bankAccount, category: p.category, notes: p.notes, enabled: p.enabled,
    createdAt: p.createdAt.toISOString(),
    stats: stats || { invoiceCount: 0, invoiceAmount: 0, pendingPlanCount: 0 },
  }
}

@Injectable()
export class PartnersService {
  constructor(private readonly prisma: PrismaService) {}

  private normalizeAndCheckTaxId(raw?: string): string {
    const taxId = normalizeTaxId(raw || '')
    if (!taxId) return ''
    const check = checkTaxId(taxId)
    if (!check.ok) throw new BadRequestException({ code: 'PARTNER_TAX_INVALID', message: check.message })
    return taxId
  }

  private normalizeType(type?: string): string {
    return type === 'CUSTOMER' ? 'CUSTOMER' : 'SUPPLIER'
  }

  async list(auth: AuthContext, type?: string, keyword?: string) {
    const kw = keyword?.trim()
    const partners = await this.prisma.businessPartner.findMany({
      where: {
        companyId: auth.companyId,
        deletedAt: null,
        ...(type === 'SUPPLIER' || type === 'CUSTOMER' ? { type } : {}),
        ...(kw ? { OR: [{ name: { contains: kw, mode: 'insensitive' } }, { taxId: { contains: kw, mode: 'insensitive' } }, { contactName: { contains: kw, mode: 'insensitive' } }] } : {}),
      },
      orderBy: [{ enabled: 'desc' }, { updatedAt: 'desc' }],
      take: 1000,
    })

    const [invoiceGroups, pendingPlans] = await Promise.all([
      this.prisma.invoice.groupBy({
        by: ['sellerName'], where: { companyId: auth.companyId, deletedAt: null, direction: 'INBOUND' },
        _count: { _all: true }, _sum: { amountCents: true },
      }),
      this.prisma.paymentPlan.groupBy({
        by: ['partnerId'], where: { companyId: auth.companyId, status: 'PENDING', partnerId: { not: null } },
        _count: { _all: true },
      }),
    ])
    const invoiceByName = new Map(invoiceGroups.map((g) => [g.sellerName, { invoiceCount: g._count._all, invoiceAmount: Number(g._sum.amountCents || 0) / 100 }]))
    const pendingByPartner = new Map(pendingPlans.map((g) => [g.partnerId as string, g._count._all]))

    const items = partners.map((p) => serializePartner(p, {
      ...(invoiceByName.get(p.name) || { invoiceCount: 0, invoiceAmount: 0 }),
      pendingPlanCount: pendingByPartner.get(p.id) || 0,
    }))
    return { items, total: items.length }
  }

  async invoiceCandidates(auth: AuthContext) {
    const [invoices, existing] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { companyId: auth.companyId, deletedAt: null, direction: 'INBOUND', sellerName: { not: '' } },
        select: { sellerName: true, sellerTaxId: true, category: true, amountCents: true },
        orderBy: { createdAt: 'desc' }, take: 2000,
      }),
      this.prisma.businessPartner.findMany({ where: { companyId: auth.companyId, deletedAt: null }, select: { name: true } }),
    ])
    const existingNames = new Set(existing.map((p) => p.name.trim()))
    const groups = new Map<string, { name: string; taxes: Map<string, number>; categories: Map<string, number>; count: number; amountCents: number }>()

    for (const inv of invoices) {
      const name = inv.sellerName.trim()
      if (!name || existingNames.has(name)) continue
      let g = groups.get(name)
      if (!g) {
        g = { name, taxes: new Map(), categories: new Map(), count: 0, amountCents: 0 }
        groups.set(name, g)
      }
      g.count += 1
      g.amountCents += Number(inv.amountCents)
      if (inv.sellerTaxId.trim()) g.taxes.set(inv.sellerTaxId.trim(), (g.taxes.get(inv.sellerTaxId.trim()) || 0) + 1)
      if (inv.category.trim()) g.categories.set(inv.category, (g.categories.get(inv.category) || 0) + 1)
    }

    const pickTop = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''
    return {
      items: [...groups.values()]
        .sort((a, b) => b.amountCents - a.amountCents)
        .slice(0, 100)
        .map((g) => ({ name: g.name, taxId: pickTop(g.taxes), category: pickTop(g.categories) || '其他', invoiceCount: g.count, totalAmount: g.amountCents / 100 })),
    }
  }

  async create(auth: AuthContext, input: PartnerInput, requestId?: string) {
    const name = input.name.trim()
    const taxId = this.normalizeAndCheckTaxId(input.taxId)
    const type = this.normalizeType(input.type)
    const existing = await this.prisma.businessPartner.findFirst({ where: { companyId: auth.companyId, name, deletedAt: null }, select: { id: true } })
    if (existing) throw new ConflictException({ code: 'PARTNER_DUPLICATE', message: `往来单位「${name}」已存在，请勿重复建档` })

    let created: BusinessPartner
    try {
      created = await this.prisma.businessPartner.create({
        data: {
          companyId: auth.companyId, type, name, taxId,
          contactName: (input.contactName || '').trim(), contactPhone: (input.contactPhone || '').trim(),
          bankName: (input.bankName || '').trim(), bankAccount: (input.bankAccount || '').trim(),
          category: (input.category || '其他').trim(), notes: (input.notes || '').trim(),
          enabled: input.enabled ?? true, createdById: auth.userId,
        },
      })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        throw new ConflictException({ code: 'PARTNER_DUPLICATE', message: `往来单位「${name}」已存在，请勿重复建档` })
      }
      throw error
    }
    await this.audit(auth, 'partner.create', created.id, { name, taxId, type }, requestId)
    return serializePartner(created)
  }

  async batchImport(auth: AuthContext, items: PartnerInput[], requestId?: string) {
    const existingRows = await this.prisma.businessPartner.findMany({ where: { companyId: auth.companyId, deletedAt: null }, select: { name: true } })
    const existingNames = new Set(existingRows.map((r) => r.name.trim()))
    const seenInBatch = new Set<string>()
    let created = 0, skipped = 0

    for (const item of items) {
      const name = item.name.trim()
      if (!name || existingNames.has(name) || seenInBatch.has(name)) {
        skipped += 1
        continue
      }
      seenInBatch.add(name)
      const taxId = (item.taxId || '').trim()
      if (taxId) {
        try { this.normalizeAndCheckTaxId(taxId) } catch { /* 历史票面税号可能有误，导入原样保留并提示用户后续修正 */ }
      }
      await this.prisma.businessPartner.create({
        data: {
          companyId: auth.companyId, type: this.normalizeType(item.type), name,
          taxId: taxId ? normalizeTaxId(taxId) : '',
          category: (item.category || '其他').trim(), createdById: auth.userId,
        },
      })
      existingNames.add(name)
      created += 1
    }
    await this.audit(auth, 'partner.batch_import', auth.companyId, { created, skipped }, requestId)
    return { created, skipped }
  }

  async update(auth: AuthContext, id: string, input: Partial<PartnerInput>, requestId?: string) {
    const current = await this.prisma.businessPartner.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null } })
    if (!current) throw new NotFoundException({ code: 'PARTNER_NOT_FOUND', message: '往来单位不存在' })

    const name = input.name !== undefined ? input.name.trim() : current.name
    const taxId = input.taxId !== undefined ? this.normalizeAndCheckTaxId(input.taxId) : current.taxId
    if (name !== current.name) {
      const dup = await this.prisma.businessPartner.findFirst({ where: { companyId: auth.companyId, name, deletedAt: null, id: { not: id } }, select: { id: true } })
      if (dup) throw new ConflictException({ code: 'PARTNER_DUPLICATE', message: `往来单位「${name}」已存在` })
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.businessPartner.update({
        where: { id },
        data: {
          ...(input.type !== undefined ? { type: this.normalizeType(input.type) } : {}),
          name, taxId,
          ...(input.contactName !== undefined ? { contactName: input.contactName.trim() } : {}),
          ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone.trim() } : {}),
          ...(input.bankName !== undefined ? { bankName: input.bankName.trim() } : {}),
          ...(input.bankAccount !== undefined ? { bankAccount: input.bankAccount.trim() } : {}),
          ...(input.category !== undefined ? { category: input.category.trim() } : {}),
          ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        },
      })
      if (name !== current.name) {
        await tx.paymentPlan.updateMany({ where: { companyId: auth.companyId, partnerId: id }, data: { partnerName: name } })
      }
      return row
    })
    await this.audit(auth, 'partner.update', id, { name: updated.name, enabled: updated.enabled }, requestId)
    return serializePartner(updated)
  }

  async remove(auth: AuthContext, id: string, requestId?: string) {
    const current = await this.prisma.businessPartner.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null } })
    if (!current) throw new NotFoundException({ code: 'PARTNER_NOT_FOUND', message: '往来单位不存在' })
    await this.prisma.businessPartner.update({ where: { id }, data: { deletedAt: new Date(), enabled: false } })
    await this.audit(auth, 'partner.delete', id, { name: current.name }, requestId)
    return { ok: true }
  }

  private async audit(auth: AuthContext, action: string, entityId: string, data: Record<string, unknown>, requestId?: string) {
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action, entityType: 'BusinessPartner', entityId, afterJson: toJsonValue(data), requestId: requestId || null },
    })
  }
}
