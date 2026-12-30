export type InvoiceStatus = '未报销' | '报销中' | '已报销'
export type ReimbursementStatus = '待提交' | '审批中' | '待打款' | '已报销' | '已驳回'
export type UserRole = 'employee' | 'finance' | 'boss' | 'hr' | 'admin'

export interface AuthUser {
  id: string
  username: string
  name: string
  role: UserRole
  departmentId?: string | null
  isDepartmentManager?: boolean
}

export interface ManagedAccount extends AuthUser {
  password?: string
  membershipId?: string
  departmentName?: string | null
  active: boolean
  createdAt: string
}

export interface Department {
  id: string
  name: string
  active: boolean
  memberCount: number
  managerCount: number
  createdAt: string
}

export type PublicAccount = Omit<ManagedAccount, 'password'>

export interface PaymentDetails {
  paymentDate: string
  paymentMethod: string
  transactionReference: string
  confirmedBy: string
  confirmedAt: string
}

export interface InvoiceAttachmentMeta {
  id: string
  fileName: string
  mimeType: string
  byteSize: number
}

export interface Invoice {
  id: string
  direction?: 'INBOUND' | 'OUTBOUND'
  number: string
  code: string
  date: string
  type: string
  buyerName: string
  buyerTaxId: string
  sellerName: string
  sellerTaxId: string
  amount: number
  taxAmount: number
  category: string
  status: InvoiceStatus
  reimbursementId?: string
  source: 'PDF文字层' | '图片OCR' | 'XML解析' | 'OFD版面解析' | '手工录入' | '演示数据'
  creatorName?: string
  fileName: string
  attachments?: InvoiceAttachmentMeta[]
  notes: string
  rawText?: string
  createdAt: string
}

export interface Expense {
  id: string
  date: string
  title: string
  amount: number
  category: string
  paymentMethod: string
  vendor: string
  invoiceId?: string
  projectId?: string
  requestId?: string
  departmentId?: string
  departmentName?: string
  reimbursementId?: string
  ownerUserId?: string
  ownerName?: string
  notes: string
  createdAt: string
}

export interface StatusHistory {
  status: ReimbursementStatus
  date: string
  note: string
}

export interface Reimbursement {
  id: string
  code?: string
  applicantUserId?: string
  title: string
  claimant: string
  submitDate: string
  status: ReimbursementStatus
  approvalLevel?: number
  approvalStepsRequired?: number
  level1ApproverName?: string
  expenseIds: string[]
  invoiceIds: string[]
  note: string
  history: StatusHistory[]
  payment?: PaymentDetails
  createdAt: string
}

export interface CompanySettings {
  companyName: string
  taxId: string
  monthlyBudget?: number
  annualBudget?: number
  reimburserName: string
  reminderEnabled: boolean
}

export interface FinanceData {
  invoices: Invoice[]
  expenses: Expense[]
  reimbursements: Reimbursement[]
  settings: CompanySettings
}

export interface OcrResult {
  text: string
  source: Invoice['source']
  previewUrl?: string
}

export interface InvoiceDraft {
  number: string
  code: string
  date: string
  type: string
  buyerName: string
  buyerTaxId: string
  sellerName: string
  sellerTaxId: string
  amount: string
  taxAmount: string
  category: string
  fileName: string
  notes: string
  rawText: string
  source: Invoice['source']
}

export interface AccountRequestItem {
  id: string
  username: string
  name: string
  note: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  rejectReason: string
  approvedRole?: string
  reviewerName?: string
  createdAt: string
  reviewedAt?: string
}
