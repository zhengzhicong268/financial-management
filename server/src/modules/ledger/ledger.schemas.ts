import { taxIdSchema } from '../../common/tax-id'
import { z } from 'zod'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, '日期不存在')

const centsCheck = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6
const positiveAmount = z.number().finite().positive('金额必须大于 0').max(100_000_000, '单笔金额超出允许上限').refine(centsCheck, '金额最多保留两位小数')
const taxAmount = z.number().finite().min(0, '税额不能小于 0').max(100_000_000).refine(centsCheck, '税额最多保留两位小数')

export const invoiceSourceSchema = z.enum(['PDF文字层', '图片OCR', 'XML解析', 'OFD版面解析', '手工录入', '演示数据'])

export const createInvoiceSchema = z.object({
  direction: z.enum(['INBOUND', 'OUTBOUND']).default('INBOUND'),
  number: z.string().trim().regex(/^\d{8}$|^\d{20}$/, '发票号码应为 8 位或 20 位数字'),
  code: z.string().trim().max(20).default(''),
  date: dateSchema,
  type: z.string().trim().min(1).max(60).default('电子发票（普通发票）'),
  buyerName: z.string().trim().min(1, '请填写购买方名称').max(200),
  buyerTaxId: taxIdSchema.default(''),
  sellerName: z.string().trim().min(1, '请填写销售方名称').max(200),
  sellerTaxId: taxIdSchema.default(''),
  amount: positiveAmount,
  taxAmount: taxAmount.default(0),
  category: z.string().trim().min(1).max(40).default('其他'),
  notes: z.string().max(2000).default(''),
  fileName: z.string().max(255).default(''),
  rawText: z.string().max(50_000).optional(),
  source: invoiceSourceSchema.default('手工录入'),
  attachmentIds: z.array(z.string().uuid()).max(10).optional().default([]),
})

export const updateInvoiceSchema = createInvoiceSchema.partial().refine(
  (value) => Object.values(value).some((item) => item !== undefined),
  '至少提供一个修改字段',
)

export const createExpenseSchema = z.object({
  date: dateSchema,
  title: z.string().trim().min(1, '请填写费用用途').max(120),
  amount: positiveAmount,
  category: z.string().trim().min(1).max(40).default('其他'),
  paymentMethod: z.string().trim().min(1).max(40).default('员工垫付'),
  vendor: z.string().max(200).default(''),
  invoiceId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  notes: z.string().max(2000).default(''),
  ownerUserId: z.string().uuid().optional(),
})

export const updateExpenseSchema = createExpenseSchema.omit({ ownerUserId: true }).partial().refine(
  (value) => Object.values(value).some((item) => item !== undefined),
  '至少提供一个修改字段',
)

export const createReimbursementSchema = z.object({
  title: z.string().trim().min(1, '请填写报销单名称').max(120),
  expenseIds: z.array(z.string().uuid()).min(1, '请至少选择一笔费用').max(100),
  note: z.string().max(2000).default(''),
})

export const rejectReimbursementSchema = z.object({
  reason: z.string().trim().min(1, '请填写驳回原因').max(500),
})

export const recordPaymentSchema = z.object({
  paymentDate: dateSchema,
  paymentMethod: z.string().trim().min(1, '请填写付款方式').max(40),
  transactionReference: z.string().trim().max(120).default(''),
  note: z.string().max(500).default(''),
})

export const updateSettingsSchema = z.object({
  companyName: z.string().trim().min(2, '企业名称至少 2 个字').max(100),
  taxId: taxIdSchema.default(''),
  monthlyBudget: z.number().finite().min(0, '月度预算不能小于 0').max(1_000_000_000).refine(centsCheck, '预算最多两位小数').optional(),
  annualBudget: z.number().finite().min(0, '年度预算不能小于 0').max(1_000_000_000).refine(centsCheck, '预算最多两位小数').optional(),
  reminderEnabled: z.boolean(),
})

export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>
export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>
export type CreateReimbursementInput = z.infer<typeof createReimbursementSchema>
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>

export function yuanToCents(value: number): bigint {
  return BigInt(Math.round(value * 100))
}

export function dateToUtcMidnight(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}
