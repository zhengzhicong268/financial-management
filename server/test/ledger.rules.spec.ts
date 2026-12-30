import { describe, expect, it } from 'vitest'
import { canCancelReimbursement, checkApprovalStageRole, deriveInvoiceStatus, planAdvance, requiredApprovalSteps } from '../src/modules/ledger/ledger.rules'
import { createExpenseSchema, createInvoiceSchema } from '../src/modules/ledger/ledger.schemas'

const admin = { role: 'admin' as const, userId: 'u-admin' }
const emp1 = { role: 'employee' as const, userId: 'u-emp1' }
const emp2 = { role: 'employee' as const, userId: 'u-emp2' }
const finance = { role: 'finance' as const, userId: 'u-fin' }
const boss = { role: 'boss' as const, userId: 'u-boss' }

describe('报销状态机规则', () => {
  it('待提交可由本人提交，他人员工不可代提', () => {
    const target = { status: 'DRAFT' as const, applicantUserId: emp1.userId }
    expect(planAdvance(emp1, target)).toMatchObject({ ok: true, plan: { to: 'PENDING_APPROVAL', kind: 'submit' } })
    expect(planAdvance(emp2, target).ok).toBe(false)
    expect(planAdvance(finance, target).ok).toBe(true)
  })

  it('审批中仅财务/BOSS 可通过；未接银行 API 前允许财务审批自己提交的报销', () => {
    const own = { status: 'PENDING_APPROVAL' as const, applicantUserId: finance.userId }
    expect(planAdvance(emp1, own).ok).toBe(false)
    expect(planAdvance(finance, own)).toMatchObject({ ok: true, plan: { to: 'PENDING_PAYMENT', kind: 'approve' } })
    expect(planAdvance(boss, { status: 'PENDING_APPROVAL', applicantUserId: emp1.userId }).ok).toBe(true)
  })

  it('待打款不能通过 advance 直接跳过打款登记，已报销不可再流转', () => {
    expect(planAdvance(finance, { status: 'PENDING_PAYMENT', applicantUserId: emp1.userId })).toMatchObject({ ok: false, statusCode: 409 })
    expect(planAdvance(finance, { status: 'REIMBURSED', applicantUserId: emp1.userId })).toMatchObject({ ok: false, statusCode: 409 })
  })

  it('已驳回可重新整理为待提交，但仅本人或财务/BOSS 可操作', () => {
    const rejected = { status: 'REJECTED' as const, applicantUserId: emp1.userId }
    expect(planAdvance(emp1, rejected)).toMatchObject({ ok: true, plan: { to: 'DRAFT', kind: 'reorganize' } })
    expect(planAdvance(emp2, rejected).ok).toBe(false)
  })

  it('admin 不能推进或删除业务报销单，也不能录入发票', () => {
    expect(planAdvance(admin, { status: 'DRAFT', applicantUserId: admin.userId })).toMatchObject({ ok: false, statusCode: 403 })
    expect(canCancelReimbursement(admin, { status: 'DRAFT', applicantUserId: admin.userId })).toMatchObject({ ok: false, statusCode: 403 })
  })

  it('删除报销单仅限待提交/已驳回且为本人或审批角色', () => {
    expect(canCancelReimbursement(emp1, { status: 'DRAFT', applicantUserId: emp1.userId }).ok).toBe(true)
    expect(canCancelReimbursement(emp2, { status: 'DRAFT', applicantUserId: emp1.userId }).ok).toBe(false)
    expect(canCancelReimbursement(finance, { status: 'PENDING_PAYMENT', applicantUserId: emp1.userId }).ok).toBe(false)
  })

  it('发票报销状态推导正确区分未报销/报销中/已报销', () => {
    expect(deriveInvoiceStatus([])).toEqual({ status: '未报销' })
    expect(deriveInvoiceStatus([{ reimbursementId: 'r1', reimbursementStatus: 'PENDING_APPROVAL' }])).toEqual({ status: '报销中', reimbursementId: 'r1' })
    expect(deriveInvoiceStatus([{ reimbursementId: 'r2', reimbursementStatus: 'REIMBURSED' }])).toEqual({ status: '已报销', reimbursementId: 'r2' })
    expect(deriveInvoiceStatus([{ reimbursementId: 'r3', reimbursementStatus: 'REJECTED' }])).toEqual({ status: '未报销' })
  })
})

describe('账务输入校验', () => {
  const validInvoice = {
    number: '26110000000000889900', date: '2026-12-29', buyerName: '测试购买方', sellerName: '测试销售方', amount: 100.25,
  }
  it('拒绝负数、零金额和超过两位小数的金额', () => {
    expect(createInvoiceSchema.safeParse({ ...validInvoice, amount: -10 }).success).toBe(false)
    expect(createInvoiceSchema.safeParse({ ...validInvoice, amount: 0 }).success).toBe(false)
    expect(createInvoiceSchema.safeParse({ ...validInvoice, amount: 10.123 }).success).toBe(false)
    expect(createExpenseSchema.safeParse({ date: '2026-12-29', title: '测试', amount: -1 }).success).toBe(false)
    expect(createInvoiceSchema.safeParse(validInvoice).success).toBe(true)
  })

  it('拒绝非法发票号码与日期，税号格式校验', () => {
    expect(createInvoiceSchema.safeParse({ ...validInvoice, number: '1234567' }).success).toBe(false)
    expect(createInvoiceSchema.safeParse({ ...validInvoice, number: '12345678' }).success).toBe(true)
    expect(createInvoiceSchema.safeParse({ ...validInvoice, date: '2026-02-30' }).success).toBe(false)
    expect(createInvoiceSchema.safeParse({ ...validInvoice, buyerTaxId: 'BAD' }).success).toBe(false)
  })
})

describe('多级审批阶段规则', () => {
  it('按启用状态与阈值（严格大于）计算审批级数', () => {
    expect(requiredApprovalSteps({ enabled: true, thresholdCents: 50000n }, 50000n)).toBe(1)
    expect(requiredApprovalSteps({ enabled: true, thresholdCents: 50000n }, 50001n)).toBe(2)
    expect(requiredApprovalSteps({ enabled: false, thresholdCents: 50000n }, 999999n)).toBe(1)
    expect(requiredApprovalSteps(null, 999999n)).toBe(1)
  })
  it('两级审批中一级仅财务可操作、二级仅 BOSS 可操作', () => {
    const base = { applicantUserId: 'u-emp', approvalLevel: 1, approvalStepsRequired: 2 }
    expect(checkApprovalStageRole({ role: 'finance', userId: 'u-fin' }, base).ok).toBe(true)
    expect(checkApprovalStageRole({ role: 'boss', userId: 'u-boss' }, base).ok).toBe(false)
    expect(checkApprovalStageRole({ role: 'boss', userId: 'u-boss' }, { ...base, approvalLevel: 2 }).ok).toBe(true)
    expect(checkApprovalStageRole({ role: 'finance', userId: 'u-fin' }, { ...base, approvalLevel: 2 }).ok).toBe(false)
    expect(checkApprovalStageRole({ role: 'employee', userId: 'u-emp' }, { ...base, approvalStepsRequired: 1 }).ok).toBe(true)
  })
  it('开启职责分离后禁止审批本人报销单，单级审批不受角色阶段限制', () => {
    const self = { applicantUserId: 'u-fin', approvalLevel: 1, approvalStepsRequired: 1 }
    expect(checkApprovalStageRole({ role: 'finance', userId: 'u-fin' }, self, false).ok).toBe(true)
    const blocked = checkApprovalStageRole({ role: 'finance', userId: 'u-fin' }, self, true)
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.code).toBe('SELF_APPROVAL_FORBIDDEN')
    expect(checkApprovalStageRole({ role: 'boss', userId: 'u-boss' }, { ...self, approvalStepsRequired: 1 }).ok).toBe(true)
  })
})
