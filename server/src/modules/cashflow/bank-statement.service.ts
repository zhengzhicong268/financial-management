import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import ExcelJS from 'exceljs'
import { createHash } from 'node:crypto'
import type { BankStatementLine, CashFlowEntry } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { dateToUtcMidnight, yuanToCents } from '../ledger/ledger.schemas'
import { loadBankTable, parseBankTable, type ParsedBankRow } from './bank-statement.parser'

export interface ImportBankRowInput {
  tradeDate: string
  summary: string
  counterparty: string
  direction: 'INCOME' | 'EXPENSE'
  amount: number
  balance?: number | null
  serialNo?: string
  selectedEntryId?: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

function computeLineHash(companyId: string, row: { tradeDate: string; direction: 'INCOME' | 'EXPENSE'; amountCents: number | bigint; counterparty: string; summary: string; serialNo: string; balanceCents: number | bigint | null }): string {
  const discriminant = row.serialNo.trim() || `${row.balanceCents ?? ''}`
  return createHash('sha256').update(`${companyId}|${row.tradeDate}|${row.direction}|${row.amountCents}|${row.counterparty}|${row.summary}|${discriminant}`).digest('hex')
}

function dayDiffDays(a: Date, bDateText: string): number {
  const b = dateToUtcMidnight(bDateText)
  return Math.abs(Math.round((a.getTime() - b.getTime()) / DAY_MS))
}

function serializeLine(row: BankStatementLine, matchedMap: Map<string, CashFlowEntry>) {
  const matched = row.matchedEntryId ? matchedMap.get(row.matchedEntryId) || null : null
  return {
    id: row.id,
    tradeDate: row.tradeDate.toISOString().slice(0, 10),
    summary: row.summary,
    counterparty: row.counterparty,
    direction: row.direction as 'INCOME' | 'EXPENSE',
    amount: Number(row.amountCents) / 100,
    balance: row.balanceCents === null ? null : Number(row.balanceCents) / 100,
    serialNo: row.serialNo,
    sourceFileName: row.sourceFileName,
    reconciled: row.reconciled,
    matchedEntryId: row.matchedEntryId,
    matchNote: row.matchNote,
    matchedEntry: matched ? {
      id: matched.id,
      title: matched.title,
      entryDate: matched.entryDate.toISOString().slice(0, 10),
      amount: Number(matched.amountCents) / 100,
      sourceType: matched.sourceType,
      counterparty: matched.counterparty,
    } : null,
    createdAt: row.createdAt.toISOString(),
  }
}

@Injectable()
export class BankStatementService {
  constructor(private readonly prisma: PrismaService) {}

  async template(): Promise<Buffer> {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('银行流水')
    ws.addRow(['交易日期', '摘要', '对方户名', '收入金额', '支出金额', '余额', '交易流水号'])
    ws.getRow(1).font = { bold: true }
    ws.addRow(['2026-12-01', '支付差旅报销款', '周予安', '', 456.78, 98650.22, 'BANK20261201001'])
    ws.addRow(['2026-12-02', '收到客户货款', '上海示例客户有限公司', 12800, '', 111450.22, 'BANK20261202002'])
    ws.columns = [{ width: 14 }, { width: 24 }, { width: 28 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 22 }]

    const help = wb.addWorksheet('格式说明')
    help.addRows([
      ['银行流水导入格式说明'],
      ['1. 推荐直接上传网银导出的 .xlsx 或 .csv（支持 UTF-8 与 GBK 编码），系统会自动识别常见表头。'],
      ['2. 常见列名：交易日期/交易时间/日期；摘要/用途/附言；对方户名/对方名称；收入金额/贷方发生额；支出金额/借方发生额；交易流水号。'],
      ['3. 若你的网银是单列「交易金额 + 借贷标志」格式（如 借/贷 或 支出/收入 或 金额正负数），系统同样支持自动识别方向。'],
      ['4. 标准模板中的示例行在正式导入前可删除；导入预览页会列出每笔记录，重复记录默认不勾选。'],
      ['5. 对账不会修改或重复生成收支台账金额，只把银行流水与系统中已有的报销打款、工资发放或手工台账记录关联核对。'],
      ['6. 自动匹配条件：收支方向一致、金额精确相等、交易日期相差不超过 7 天；不满足条件的可在预览或列表中人工指定台账流水。'],
    ])
    help.getColumn(1).width = 110
    return Buffer.from(await wb.xlsx.writeBuffer())
  }

  private entryToOption(entry: CashFlowEntry) {
    return {
      id: entry.id, title: entry.title, entryDate: entry.entryDate.toISOString().slice(0, 10),
      amount: Number(entry.amountCents) / 100, direction: entry.direction as 'INCOME' | 'EXPENSE',
      sourceType: entry.sourceType, counterparty: entry.counterparty,
    }
  }

  private scoreCandidate(row: ParsedBankRow, entry: CashFlowEntry): number {
    const diff = dayDiffDays(entry.entryDate, row.tradeDate)
    let score = diff === 0 ? 40 : diff <= 1 ? 30 : diff <= 3 ? 20 : 10
    const cp = entry.counterparty.trim()
    if (cp.length >= 2 && (row.counterparty.includes(cp) || cp.includes(row.counterparty.trim()))) score += 35
    else if (cp.length >= 2 && row.summary.includes(cp)) score += 20
    else if (entry.title.trim().length >= 4 && row.summary.includes(entry.title.trim())) score += 15
    if (entry.sourceType !== 'MANUAL') score += 10
    return score
  }

  async preview(auth: AuthContext, buffer: Buffer, fileName: string) {
    const table = await loadBankTable(buffer, fileName).catch((err: Error) => { throw new BadRequestException({ code: 'BANK_PARSE_FAILED', message: err.message }) })
    const parsed = parseBankTable(table)
    if (!parsed.rows.length) throw new BadRequestException({ code: 'BANK_NO_ROWS', message: '未解析到有效的银行流水记录，请检查日期与金额列' })
    if (parsed.rows.length > 1000) throw new BadRequestException({ code: 'BANK_TOO_MANY_ROWS', message: '单次最多导入 1000 行银行流水，请按月分批导入' })

    const timestamps = parsed.rows.map((r) => dateToUtcMidnight(r.tradeDate).getTime())
    const minDate = new Date(Math.min(...timestamps) - 7 * DAY_MS)
    const maxDate = new Date(Math.max(...timestamps) + 7 * DAY_MS)

    const [ledgerEntries, existingHashesRows, reconciledLines] = await Promise.all([
      this.prisma.cashFlowEntry.findMany({
        where: { companyId: auth.companyId, deletedAt: null, entryDate: { gte: minDate, lte: maxDate } },
        orderBy: [{ entryDate: 'desc' }],
      }),
      this.prisma.bankStatementLine.findMany({ where: { companyId: auth.companyId }, select: { lineHash: true } }),
      this.prisma.bankStatementLine.findMany({ where: { companyId: auth.companyId, reconciled: true, matchedEntryId: { not: null } }, select: { matchedEntryId: true } }),
    ])

    const existingHashes = new Set(existingHashesRows.map((r) => r.lineHash))
    const usedEntryIds = new Set(reconciledLines.map((r) => r.matchedEntryId as string))
    const claimedInBatch = new Set<string>()

    const items = parsed.rows.map((row) => {
      const lineHash = computeLineHash(auth.companyId, row)
      const duplicate = existingHashes.has(lineHash)
      const pool = duplicate ? [] : ledgerEntries.filter((e) => e.direction === row.direction && Number(e.amountCents) === row.amountCents && !usedEntryIds.has(e.id) && !claimedInBatch.has(e.id))
      const scored = pool.map((e) => ({ entry: e, score: this.scoreCandidate(row, e) }))
        .sort((a, b) => (b.score - a.score) || (dayDiffDays(a.entry.entryDate, row.tradeDate) - dayDiffDays(b.entry.entryDate, row.tradeDate)))
      const top = scored[0] || null
      const suggestedEntryId = !duplicate && top && top.score >= 40 ? top.entry.id : null
      if (suggestedEntryId) claimedInBatch.add(suggestedEntryId)
      return {
        lineHash,
        tradeDate: row.tradeDate,
        summary: row.summary,
        counterparty: row.counterparty,
        direction: row.direction,
        amount: row.amount,
        balance: row.balanceCents === null ? null : row.balanceCents / 100,
        serialNo: row.serialNo,
        duplicate,
        suggestedEntryId,
        candidates: scored.slice(0, 5).map((s) => ({ ...this.entryToOption(s.entry), score: s.score })),
      }
    })

    const availableEntries = ledgerEntries.filter((e) => !usedEntryIds.has(e.id)).slice(0, 300).map((e) => this.entryToOption(e))
    return {
      fileName,
      totalParsed: items.length,
      skippedCount: parsed.skipped,
      newCount: items.filter((r) => !r.duplicate).length,
      duplicateCount: items.filter((r) => r.duplicate).length,
      suggestedCount: items.filter((r) => r.suggestedEntryId).length,
      availableEntries,
      rows: items,
    }
  }

  private async audit(auth: AuthContext, action: string, entityId: string, data: Record<string, unknown>, requestId?: string) {
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action, entityType: 'BankStatementLine', entityId, afterJson: toJsonValue(data), requestId: requestId || null },
    })
  }

  async importRows(auth: AuthContext, fileName: string, rows: ImportBankRowInput[], requestId?: string) {
    const selectedIds = [...new Set(rows.map((r) => r.selectedEntryId).filter((id): id is string => Boolean(id)))]
    const entries = selectedIds.length
      ? await this.prisma.cashFlowEntry.findMany({ where: { id: { in: selectedIds }, companyId: auth.companyId, deletedAt: null } })
      : []
    const entryMap = new Map(entries.map((e) => [e.id, e]))
    const existingReconciled = await this.prisma.bankStatementLine.findMany({
      where: { companyId: auth.companyId, reconciled: true, matchedEntryId: { in: selectedIds.length ? selectedIds : ['00000000-0000-0000-0000-000000000000'] } },
      select: { matchedEntryId: true },
    })
    const usedEntryIds = new Set(existingReconciled.map((r) => r.matchedEntryId as string))
    const cleanFileName = fileName.replace(/[\\/]/g, '_').slice(0, 200)

    let imported = 0, duplicatesSkipped = 0, matched = 0
    await this.prisma.$transaction(async (tx) => {
      for (const row of rows) {
        const amountCents = yuanToCents(row.amount)
        const normalized = {
          tradeDate: row.tradeDate, direction: row.direction, amountCents,
          counterparty: row.counterparty.trim(), summary: row.summary.trim(),
          serialNo: (row.serialNo || '').trim(), balanceCents: row.balance === null || row.balance === undefined ? null : yuanToCents(row.balance),
        }
        const lineHash = computeLineHash(auth.companyId, normalized)
        const existing = await tx.bankStatementLine.findFirst({ where: { companyId: auth.companyId, lineHash }, select: { id: true } })
        if (existing) {
          duplicatesSkipped += 1
          continue
        }

        let matchedEntryId: string | null = null
        if (row.selectedEntryId) {
          const entry = entryMap.get(row.selectedEntryId)
          if (entry && entry.direction === row.direction && entry.amountCents === amountCents && !usedEntryIds.has(entry.id)) {
            matchedEntryId = entry.id
            usedEntryIds.add(entry.id)
          }
        }

        try {
          await tx.bankStatementLine.create({
            data: {
              companyId: auth.companyId, tradeDate: dateToUtcMidnight(row.tradeDate), summary: normalized.summary,
              counterparty: normalized.counterparty, direction: row.direction, amountCents,
              balanceCents: normalized.balanceCents, serialNo: normalized.serialNo, lineHash,
              sourceFileName: cleanFileName, reconciled: Boolean(matchedEntryId), matchedEntryId,
              matchNote: matchedEntryId ? '导入匹配' : '', createdById: auth.userId,
            },
          })
        } catch (error) {
          if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
            duplicatesSkipped += 1
            continue
          }
          throw error
        }
        imported += 1
        if (matchedEntryId) matched += 1
      }
    })

    await this.audit(auth, 'cashflow.bank_statement_import', auth.userId, { fileName: cleanFileName, imported, duplicatesSkipped, matched }, requestId)
    return { imported, duplicatesSkipped, matched }
  }

  async list(auth: AuthContext, month?: string, status?: string) {
    const where = {
      companyId: auth.companyId,
      ...(month && /^\d{4}-\d{2}$/.test(month) ? { tradeDate: { gte: dateToUtcMidnight(`${month}-01`), lt: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)) } } : {}),
      ...(status === 'MATCHED' ? { reconciled: true } : status === 'UNMATCHED' ? { reconciled: false } : {}),
    }
    const rows = await this.prisma.bankStatementLine.findMany({ where, orderBy: [{ tradeDate: 'desc' }, { createdAt: 'desc' }], take: 1000 })
    const matchedIds = [...new Set(rows.map((r) => r.matchedEntryId).filter((id): id is string => Boolean(id)))]
    const matchedEntries = matchedIds.length
      ? await this.prisma.cashFlowEntry.findMany({ where: { id: { in: matchedIds }, companyId: auth.companyId, deletedAt: null } })
      : []
    const matchedMap = new Map(matchedEntries.map((e) => [e.id, e]))

    let incomeCents = 0, expenseCents = 0, matchedCount = 0
    for (const r of rows) {
      if (r.direction === 'INCOME') incomeCents += Number(r.amountCents)
      else expenseCents += Number(r.amountCents)
      if (r.reconciled) matchedCount += 1
    }
    return {
      items: rows.map((r) => serializeLine(r, matchedMap)),
      summary: {
        count: rows.length,
        income: incomeCents / 100,
        expense: expenseCents / 100,
        matchedCount,
        unmatchedCount: rows.length - matchedCount,
      },
    }
  }

  async reconcile(auth: AuthContext, id: string, entryId: string | null, requestId?: string) {
    const line = await this.prisma.bankStatementLine.findFirst({ where: { id, companyId: auth.companyId } })
    if (!line) throw new NotFoundException({ code: 'BANK_LINE_NOT_FOUND', message: '银行流水记录不存在' })

    if (entryId === null) {
      await this.prisma.bankStatementLine.update({ where: { id }, data: { reconciled: false, matchedEntryId: null, matchNote: '' } })
      await this.audit(auth, 'cashflow.bank_statement_unreconcile', id, { tradeDate: line.tradeDate.toISOString().slice(0, 10) }, requestId)
      return { ok: true }
    }

    const entry = await this.prisma.cashFlowEntry.findFirst({ where: { id: entryId, companyId: auth.companyId, deletedAt: null } })
    if (!entry) throw new BadRequestException({ code: 'MATCH_ENTRY_INVALID', message: '所选台账流水不存在' })
    if (entry.direction !== line.direction || Number(entry.amountCents) !== Number(line.amountCents)) {
      throw new BadRequestException({ code: 'MATCH_AMOUNT_MISMATCH', message: '对账失败：所选台账流水与银行流水的收支方向或金额不一致，请核对差异原因' })
    }
    const claimed = await this.prisma.bankStatementLine.findFirst({ where: { companyId: auth.companyId, reconciled: true, matchedEntryId: entryId, id: { not: id } }, select: { id: true } })
    if (claimed) throw new BadRequestException({ code: 'MATCH_ENTRY_ALREADY_CLAIMED', message: '该台账流水已被其他银行流水对账，请先取消原对账' })

    await this.prisma.bankStatementLine.update({ where: { id }, data: { reconciled: true, matchedEntryId: entryId, matchNote: '人工核对匹配' } })
    await this.audit(auth, 'cashflow.bank_statement_reconcile', id, { entryId, amountCents: line.amountCents.toString() }, requestId)
    return { ok: true }
  }

  async remove(auth: AuthContext, id: string, requestId?: string) {
    const line = await this.prisma.bankStatementLine.findFirst({ where: { id, companyId: auth.companyId } })
    if (!line) throw new NotFoundException({ code: 'BANK_LINE_NOT_FOUND', message: '银行流水记录不存在' })
    await this.prisma.bankStatementLine.delete({ where: { id } })
    await this.audit(auth, 'cashflow.bank_statement_delete', id, { tradeDate: line.tradeDate.toISOString().slice(0, 10), amountCents: line.amountCents.toString(), summary: line.summary }, requestId)
    return { ok: true }
  }
}
