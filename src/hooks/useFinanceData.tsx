/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { apiRequest } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import type { CompanySettings, Expense, FinanceData, Invoice, InvoiceAttachmentMeta, PaymentDetails, Reimbursement } from '@/types'

type NewInvoice = Omit<Invoice, 'id' | 'status' | 'createdAt' | 'reimbursementId'>
type NewExpense = Omit<Expense, 'id' | 'createdAt' | 'reimbursementId'>
type NewReimbursement = Pick<Reimbursement, 'title' | 'claimant' | 'submitDate' | 'expenseIds' | 'invoiceIds' | 'note'>

const defaultSettings: CompanySettings = {
  companyName: '',
  taxId: '',
  monthlyBudget: 0,
  annualBudget: 0,
  reimburserName: '',
  reminderEnabled: true,
}

function emptyData(): FinanceData {
  return { invoices: [], expenses: [], reimbursements: [], settings: { ...defaultSettings } }
}

interface FinanceContextValue extends FinanceData {
  loading: boolean
  refresh: () => Promise<void>
  addInvoice: (invoice: NewInvoice, attachmentIds?: string[]) => Promise<{ invoice: Invoice; duplicate: boolean }>
  uploadAttachment: (file: File) => Promise<InvoiceAttachmentMeta & { deduplicated: boolean }>
  updateInvoice: (id: string, updates: Partial<Invoice>) => Promise<void>
  deleteInvoice: (id: string) => Promise<void>
  addExpense: (expense: NewExpense) => Promise<Expense>
  updateExpense: (id: string, updates: Partial<Expense>) => Promise<void>
  deleteExpense: (id: string) => Promise<void>
  addReimbursement: (item: NewReimbursement) => Promise<Reimbursement>
  advanceReimbursement: (id: string) => Promise<void>
  recordPayment: (id: string, payment: PaymentDetails) => Promise<void>
  rejectReimbursement: (id: string, reason: string) => Promise<void>
  deleteReimbursement: (id: string) => Promise<void>
  saveSettings: (settings: CompanySettings) => Promise<void>
}

const FinanceContext = createContext<FinanceContextValue | null>(null)

function toInvoicePayload(input: Partial<Invoice>) {
  const payload: Record<string, unknown> = {}
  if (input.number !== undefined) payload.number = input.number
  if (input.direction !== undefined) payload.direction = input.direction
  if (input.code !== undefined) payload.code = input.code
  if (input.date !== undefined) payload.date = input.date
  if (input.type !== undefined) payload.type = input.type
  if (input.buyerName !== undefined) payload.buyerName = input.buyerName
  if (input.buyerTaxId !== undefined) payload.buyerTaxId = input.buyerTaxId
  if (input.sellerName !== undefined) payload.sellerName = input.sellerName
  if (input.sellerTaxId !== undefined) payload.sellerTaxId = input.sellerTaxId
  if (input.amount !== undefined) payload.amount = Number(input.amount)
  if (input.taxAmount !== undefined) payload.taxAmount = Number(input.taxAmount)
  if (input.category !== undefined) payload.category = input.category
  if (input.notes !== undefined) payload.notes = input.notes
  if (input.fileName !== undefined) payload.fileName = input.fileName
  if (input.rawText !== undefined) payload.rawText = input.rawText
  if (input.source !== undefined) payload.source = input.source
  return payload
}

export function FinanceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [data, setData] = useState<FinanceData>(emptyData)
  const [loadedForUserId, setLoadedForUserId] = useState<string | null>(null)
  const seqRef = useRef(0)

  const fetchAll = useCallback(async (targetUserId: string) => {
    const seq = ++seqRef.current
    const [settings, invoices, expenses, reimbursements] = await Promise.all([
      apiRequest<CompanySettings>('/company/settings'),
      apiRequest<Invoice[]>('/invoices'),
      apiRequest<Expense[]>('/expenses'),
      apiRequest<Reimbursement[]>('/reimbursements'),
    ])
    if (seq === seqRef.current) {
      setData({ settings, invoices, expenses, reimbursements })
      setLoadedForUserId(targetUserId)
      window.dispatchEvent(new CustomEvent('mingxi:refresh-notifications'))
    }
  }, [])

  useEffect(() => {
    if (!user) {
      seqRef.current += 1
      return
    }
    let alive = true
    void Promise.resolve().then(() => fetchAll(user.id).catch(() => { if (alive) setLoadedForUserId(user.id) }))
    return () => { alive = false }
  }, [user, fetchAll])

  const refresh = useCallback(async () => {
    if (!user) return
    await fetchAll(user.id)
  }, [user, fetchAll])

  const loading = Boolean(user) && loadedForUserId !== user?.id
  const visibleData = user && loadedForUserId === user.id ? data : emptyData()

  const runAndRefresh = useCallback(async (fn: () => Promise<unknown>) => {
    const result = await fn()
    await refresh()
    return result
  }, [refresh])

  const addInvoice = useCallback((input: NewInvoice, attachmentIds?: string[]) => runAndRefresh(() => apiRequest<{ invoice: Invoice; duplicate: boolean }>('/invoices', {
    method: 'POST',
    body: { ...toInvoicePayload(input), ...(attachmentIds?.length ? { attachmentIds } : {}) },
  })) as Promise<{ invoice: Invoice; duplicate: boolean }>, [runAndRefresh])

  const uploadAttachment = useCallback(async (file: File) => {
    const form = new FormData()
    form.append('file', file, file.name)
    return apiRequest<InvoiceAttachmentMeta & { deduplicated: boolean }>('/attachments', { method: 'POST', body: form })
  }, [])

  const updateInvoice = useCallback(async (id: string, updates: Partial<Invoice>) => {
    await runAndRefresh(() => apiRequest(`/invoices/${id}`, { method: 'PATCH', body: toInvoicePayload(updates) }))
  }, [runAndRefresh])

  const deleteInvoice = useCallback(async (id: string) => {
    await runAndRefresh(() => apiRequest(`/invoices/${id}`, { method: 'DELETE' }))
  }, [runAndRefresh])

  const addExpense = useCallback((input: NewExpense) => runAndRefresh(() => apiRequest<Expense>('/expenses', {
    method: 'POST',
    body: {
      date: input.date, title: input.title, amount: Number(input.amount), category: input.category,
      paymentMethod: input.paymentMethod, vendor: input.vendor || '', invoiceId: input.invoiceId || null, projectId: input.projectId || null, notes: input.notes || '',
    },
  })) as Promise<Expense>, [runAndRefresh])

  const updateExpense = useCallback(async (id: string, updates: Partial<Expense>) => {
    const body: Record<string, unknown> = {}
    if (updates.date !== undefined) body.date = updates.date
    if (updates.title !== undefined) body.title = updates.title
    if (updates.amount !== undefined) body.amount = Number(updates.amount)
    if (updates.category !== undefined) body.category = updates.category
    if (updates.paymentMethod !== undefined) body.paymentMethod = updates.paymentMethod
    if (updates.vendor !== undefined) body.vendor = updates.vendor
    if (updates.notes !== undefined) body.notes = updates.notes
    if (updates.invoiceId !== undefined) body.invoiceId = updates.invoiceId || null
    if (updates.projectId !== undefined) body.projectId = updates.projectId || null
    await runAndRefresh(() => apiRequest(`/expenses/${id}`, { method: 'PATCH', body }))
  }, [runAndRefresh])

  const deleteExpense = useCallback(async (id: string) => {
    await runAndRefresh(() => apiRequest(`/expenses/${id}`, { method: 'DELETE' }))
  }, [runAndRefresh])

  const addReimbursement = useCallback((input: NewReimbursement) => runAndRefresh(() => apiRequest<Reimbursement>('/reimbursements', {
    method: 'POST',
    body: { title: input.title, expenseIds: input.expenseIds, note: input.note || '' },
  })) as Promise<Reimbursement>, [runAndRefresh])

  const advanceReimbursement = useCallback(async (id: string) => {
    await runAndRefresh(() => apiRequest(`/reimbursements/${id}/advance`, { method: 'POST' }))
  }, [runAndRefresh])

  const recordPayment = useCallback(async (id: string, payment: PaymentDetails) => {
    await runAndRefresh(() => apiRequest(`/reimbursements/${id}/payment`, {
      method: 'POST',
      body: { paymentDate: payment.paymentDate, paymentMethod: payment.paymentMethod, transactionReference: payment.transactionReference || '' },
    }))
  }, [runAndRefresh])

  const rejectReimbursement = useCallback(async (id: string, reason: string) => {
    await runAndRefresh(() => apiRequest(`/reimbursements/${id}/reject`, { method: 'POST', body: { reason } }))
  }, [runAndRefresh])

  const deleteReimbursement = useCallback(async (id: string) => {
    await runAndRefresh(() => apiRequest(`/reimbursements/${id}`, { method: 'DELETE' }))
  }, [runAndRefresh])

  const saveSettings = useCallback(async (settings: CompanySettings) => {
    await runAndRefresh(() => {
      const body: Record<string, unknown> = {
        companyName: settings.companyName, taxId: settings.taxId || '', reminderEnabled: settings.reminderEnabled,
      }
      if (settings.monthlyBudget !== undefined) body.monthlyBudget = Number(settings.monthlyBudget)
      if (settings.annualBudget !== undefined) body.annualBudget = Number(settings.annualBudget)
      return apiRequest('/company/settings', { method: 'PATCH', body })
    })
  }, [runAndRefresh])

  const value = useMemo<FinanceContextValue>(() => ({
    ...visibleData, loading, refresh,
    addInvoice, uploadAttachment, updateInvoice, deleteInvoice,
    addExpense, updateExpense, deleteExpense,
    addReimbursement, advanceReimbursement, recordPayment, rejectReimbursement, deleteReimbursement, saveSettings,
  }), [visibleData, loading, refresh, addInvoice, uploadAttachment, updateInvoice, deleteInvoice, addExpense, updateExpense, deleteExpense, addReimbursement, advanceReimbursement, recordPayment, rejectReimbursement, deleteReimbursement, saveSettings])

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>
}

export function useFinance() {
  const context = useContext(FinanceContext)
  if (!context) throw new Error('useFinance must be used within FinanceProvider')
  return context
}
