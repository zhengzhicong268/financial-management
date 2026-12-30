import type { InvoiceSource, ReimbursementStatus } from '@prisma/client'
import type { ApiRole } from '../../common/auth.types'

export type FrontReimbursementStatus = '待提交' | '审批中' | '待打款' | '已报销' | '已驳回'
export type FrontInvoiceStatus = '未报销' | '报销中' | '已报销'
export type FrontInvoiceSource = 'PDF文字层' | '图片OCR' | 'XML解析' | 'OFD版面解析' | '手工录入' | '演示数据'

export function isApproverRole(role: ApiRole): boolean {
  return role === 'finance' || role === 'boss'
}

/** admin 在服务端只做系统/账号与数据修正工单，不直接写业务台账。 */
export function canWriteBusinessLedger(role: ApiRole): boolean {
  return role !== 'admin'
}

export function toFrontStatus(status: ReimbursementStatus): FrontReimbursementStatus | null {
  switch (status) {
    case 'DRAFT': return '待提交'
    case 'PENDING_APPROVAL': return '审批中'
    case 'PENDING_PAYMENT': return '待打款'
    case 'REIMBURSED': return '已报销'
    case 'REJECTED': return '已驳回'
    default: return null
  }
}

export function fromDbSource(source: InvoiceSource): FrontInvoiceSource {
  switch (source) {
    case 'PDF_TEXT': return 'PDF文字层'
    case 'PDF_OCR':
    case 'IMAGE_OCR': return '图片OCR'
    case 'XML': return 'XML解析'
    case 'OFD': return 'OFD版面解析'
    case 'LEGACY_IMPORT': return '演示数据'
    default: return '手工录入'
  }
}

export function toDbSource(source: FrontInvoiceSource): InvoiceSource {
  switch (source) {
    case 'PDF文字层': return 'PDF_TEXT'
    case '图片OCR': return 'IMAGE_OCR'
    case 'XML解析': return 'XML'
    case 'OFD版面解析': return 'OFD'
    case '演示数据': return 'LEGACY_IMPORT'
    default: return 'MANUAL'
  }
}

export function shanghaiDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

export function dateOnlyString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function centsToYuan(cents: bigint): number {
  return Number(cents) / 100
}

export interface AdvancePlan {
  from: ReimbursementStatus
  to: ReimbursementStatus
  kind: 'submit' | 'approve' | 'reorganize'
  note: string
}

export type AdvanceDecision =
  | { ok: true; plan: AdvancePlan }
  | { ok: false; statusCode: number; code: string; message: string }

export function planAdvance(
  actor: { role: ApiRole; userId: string },
  target: { status: ReimbursementStatus; applicantUserId: string },
): AdvanceDecision {
  if (!canWriteBusinessLedger(actor.role)) {
    return { ok: false, statusCode: 403, code: 'ADMIN_LEDGER_READ_ONLY', message: 'admin 仅管理系统与账号，不能推进业务报销单' }
  }
  const isApplicant = actor.userId === target.applicantUserId
  const isApprover = isApproverRole(actor.role)

  if (target.status === 'DRAFT') {
    if (!isApplicant && !isApprover) {
      return { ok: false, statusCode: 403, code: 'NOT_APPLICANT', message: '只能提交自己的报销单，或由财务/BOSS 代为提交' }
    }
    return { ok: true, plan: { from: 'DRAFT', to: 'PENDING_APPROVAL', kind: 'submit', note: '提交审批' } }
  }
  if (target.status === 'PENDING_APPROVAL') {
    if (!isApprover) {
      return { ok: false, statusCode: 403, code: 'APPROVAL_FORBIDDEN', message: '只有财务或 BOSS 可以审批报销单' }
    }
    return { ok: true, plan: { from: 'PENDING_APPROVAL', to: 'PENDING_PAYMENT', kind: 'approve', note: '审批通过，等待线下付款' } }
  }
  if (target.status === 'REJECTED') {
    if (!isApplicant && !isApprover) {
      return { ok: false, statusCode: 403, code: 'NOT_APPLICANT', message: '只能重新整理自己的报销单' }
    }
    return { ok: true, plan: { from: 'REJECTED', to: 'DRAFT', kind: 'reorganize', note: '重新整理报销单' } }
  }
  return { ok: false, statusCode: 409, code: 'INVALID_TRANSITION', message: '当前状态不支持该推进操作（待打款请使用打款登记接口）' }
}

export function requiredApprovalSteps(
  rule: { enabled: boolean; thresholdCents: bigint } | null | undefined,
  totalAmountCents: bigint,
): number {
  return rule?.enabled && totalAmountCents > rule.thresholdCents ? 2 : 1
}

export function checkApprovalStageRole(
  actor: { role: ApiRole; userId: string },
  target: { applicantUserId: string; approvalLevel: number; approvalStepsRequired: number },
  forbidSelfApproval = false,
): { ok: true } | { ok: false; statusCode: 403; code: string; message: string } {
  if (forbidSelfApproval && target.applicantUserId === actor.userId) {
    return { ok: false, statusCode: 403, code: 'SELF_APPROVAL_FORBIDDEN', message: '已开启经办人审批职责分离：不能审批或驳回本人提交的报销单' }
  }
  if (target.approvalStepsRequired !== 2) return { ok: true }
  if (target.approvalLevel === 1 && actor.role !== 'finance') {
    return { ok: false, statusCode: 403, code: 'APPROVAL_STAGE_ROLE_DENIED', message: '该报销单当前处于财务初审环节，须由财务处理' }
  }
  if (target.approvalLevel === 2 && actor.role !== 'boss') {
    return { ok: false, statusCode: 403, code: 'APPROVAL_STAGE_ROLE_DENIED', message: '财务初审已完成，当前环节须由 BOSS 终审' }
  }
  return { ok: true }
}

export function canCancelReimbursement(
  actor: { role: ApiRole; userId: string },
  target: { status: ReimbursementStatus; applicantUserId: string },
): { ok: true } | { ok: false; statusCode: number; code: string; message: string } {
  if (!canWriteBusinessLedger(actor.role)) {
    return { ok: false, statusCode: 403, code: 'ADMIN_LEDGER_READ_ONLY', message: 'admin 不能删除业务报销单' }
  }
  if (!['DRAFT', 'REJECTED'].includes(target.status)) {
    return { ok: false, statusCode: 409, code: 'REIMBURSEMENT_NOT_CANCELLABLE', message: '只有待提交或已驳回的报销单可以删除；已进入审批或打款流程的单据请走数据修正工单' }
  }
  if (target.applicantUserId !== actor.userId && !isApproverRole(actor.role)) {
    return { ok: false, statusCode: 403, code: 'NOT_APPLICANT', message: '不能删除他人提交的报销单' }
  }
  return { ok: true }
}

export function deriveExpenseReimbursementId(items: { reimbursementId: string }[]): string | undefined {
  return items[0]?.reimbursementId
}

export function deriveInvoiceStatus(
  activeLinks: { reimbursementId: string; reimbursementStatus: ReimbursementStatus }[],
): { status: FrontInvoiceStatus; reimbursementId?: string } {
  const valid = activeLinks.filter((link) => !['CANCELLED', 'REJECTED'].includes(link.reimbursementStatus))
  if (!valid.length) return { status: '未报销' }
  const chosen = valid.find((link) => link.reimbursementStatus !== 'REIMBURSED') || valid[0]
  return { status: chosen.reimbursementStatus === 'REIMBURSED' ? '已报销' : '报销中', reimbursementId: chosen.reimbursementId }
}
