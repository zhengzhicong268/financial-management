/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { seedData } from '@/data/seed'
import { invoiceKey, nextStatus, uid } from '@/lib/finance'
import type { CompanySettings, Expense, FinanceData, Invoice, PaymentDetails, Reimbursement, ReimbursementStatus } from '@/types'

const STORAGE_KEY = 'mingxi-finance-v1'
const LEGACY_STORAGE_KEY = 'chengchuan-finance-v1'

type NewInvoice = Omit<Invoice, 'id' | 'status' | 'createdAt' | 'reimbursementId'>
type NewExpense = Omit<Expense, 'id' | 'createdAt' | 'reimbursementId'>
type NewReimbursement = Pick<Reimbursement, 'title' | 'claimant' | 'submitDate' | 'expenseIds' | 'invoiceIds' | 'note'>

interface FinanceContextValue extends FinanceData {
  addInvoice: (invoice: NewInvoice) => { invoice: Invoice; duplicate: boolean }
  updateInvoice: (id: string, updates: Partial<Invoice>) => void
  deleteInvoice: (id: string) => void
  addExpense: (expense: NewExpense) => void
  updateExpense: (id: string, updates: Partial<Expense>) => void
  deleteExpense: (id: string) => void
  addReimbursement: (item: NewReimbursement) => Reimbursement
  advanceReimbursement: (id: string) => void
  recordPayment: (id: string, payment: PaymentDetails) => void
  rejectReimbursement: (id: string, reason: string) => void
  deleteReimbursement: (id: string) => void
  saveSettings: (settings: CompanySettings) => void
  resetDemo: () => void
  importData: (data: FinanceData) => boolean
}

const FinanceContext = createContext<FinanceContextValue | null>(null)

function loadData(): FinanceData {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY)
    if (saved) return { ...seedData, ...JSON.parse(saved) }
  } catch {
    // A fresh demo remains available when local storage is unavailable.
  }
  return structuredClone(seedData)
}

export function FinanceProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<FinanceData>(loadData)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    } catch {
      // The app continues in memory if storage is full or blocked.
    }
  }, [data])

  const addInvoice = useCallback((input: NewInvoice) => {
    const duplicate = data.invoices.some((invoice) => invoiceKey(invoice) === invoiceKey(input) && input.number)
    const invoice: Invoice = { ...input, id: uid('inv'), status: '未报销', createdAt: new Date().toISOString() }
    setData((current) => ({ ...current, invoices: [invoice, ...current.invoices] }))
    return { invoice, duplicate }
  }, [data.invoices])

  const updateInvoice = useCallback((id: string, updates: Partial<Invoice>) => {
    setData((current) => ({ ...current, invoices: current.invoices.map((item) => item.id === id ? { ...item, ...updates } : item) }))
  }, [])

  const deleteInvoice = useCallback((id: string) => {
    setData((current) => ({
      ...current,
      invoices: current.invoices.filter((item) => item.id !== id),
      expenses: current.expenses.map((item) => item.invoiceId === id ? { ...item, invoiceId: undefined } : item),
      reimbursements: current.reimbursements.map((item) => ({ ...item, invoiceIds: item.invoiceIds.filter((invoiceId) => invoiceId !== id) })),
    }))
  }, [])

  const addExpense = useCallback((input: NewExpense) => {
    const expense: Expense = { ...input, id: uid('exp'), createdAt: new Date().toISOString() }
    setData((current) => ({ ...current, expenses: [expense, ...current.expenses] }))
  }, [])

  const updateExpense = useCallback((id: string, updates: Partial<Expense>) => {
    setData((current) => ({ ...current, expenses: current.expenses.map((item) => item.id === id ? { ...item, ...updates } : item) }))
  }, [])

  const deleteExpense = useCallback((id: string) => {
    setData((current) => ({
      ...current,
      expenses: current.expenses.filter((item) => item.id !== id),
      reimbursements: current.reimbursements.map((item) => ({ ...item, expenseIds: item.expenseIds.filter((expenseId) => expenseId !== id) })),
    }))
  }, [])

  const addReimbursement = useCallback((input: NewReimbursement) => {
    const item: Reimbursement = {
      ...input,
      id: uid('r'),
      status: '待提交',
      history: [{ status: '待提交', date: new Date().toISOString().slice(0, 10), note: '创建报销单' }],
      createdAt: new Date().toISOString(),
    }
    setData((current) => ({
      ...current,
      reimbursements: [item, ...current.reimbursements],
      invoices: current.invoices.map((invoice) => item.invoiceIds.includes(invoice.id) ? { ...invoice, reimbursementId: item.id, status: '报销中' } : invoice),
      expenses: current.expenses.map((expense) => item.expenseIds.includes(expense.id) ? { ...expense, reimbursementId: item.id } : expense),
    }))
    return item
  }, [])

  const changeStatus = useCallback((id: string, status: ReimbursementStatus, note: string, payment?: PaymentDetails) => {
    setData((current) => {
      const target = current.reimbursements.find((item) => item.id === id)
      if (!target) return current
      return {
        ...current,
        reimbursements: current.reimbursements.map((item) => item.id === id ? { ...item, status, payment: payment || item.payment, history: [...item.history, { status, date: new Date().toISOString().slice(0, 10), note }] } : item),
        invoices: current.invoices.map((invoice) => target.invoiceIds.includes(invoice.id) ? { ...invoice, status: status === '已报销' ? '已报销' : status === '已驳回' ? '未报销' : '报销中', reimbursementId: status === '已驳回' ? undefined : id } : invoice),
        expenses: current.expenses.map((expense) => target.expenseIds.includes(expense.id) ? { ...expense, reimbursementId: status === '已驳回' ? undefined : id } : expense),
      }
    })
  }, [])

  const advanceReimbursement = useCallback((id: string) => {
    const target = data.reimbursements.find((item) => item.id === id)
    if (!target || target.status === '待打款') return
    const status = nextStatus(target.status)
    if (status) changeStatus(id, status, status === '审批中' ? '提交审批' : status === '待打款' ? '审批通过，等待线下付款' : '重新整理报销单')
  }, [changeStatus, data.reimbursements])

  const recordPayment = useCallback((id: string, payment: PaymentDetails) => {
    const reference = payment.transactionReference ? `，流水号 ${payment.transactionReference}` : ''
    changeStatus(id, '已报销', `${payment.confirmedBy} 登记线下已打款（${payment.paymentMethod}${reference}）`, payment)
  }, [changeStatus])

  const rejectReimbursement = useCallback((id: string, reason: string) => {
    changeStatus(id, '已驳回', reason || '资料需要补充')
  }, [changeStatus])

  const deleteReimbursement = useCallback((id: string) => {
    setData((current) => ({
      ...current,
      reimbursements: current.reimbursements.filter((item) => item.id !== id),
      invoices: current.invoices.map((item) => item.reimbursementId === id ? { ...item, reimbursementId: undefined, status: '未报销' } : item),
      expenses: current.expenses.map((item) => item.reimbursementId === id ? { ...item, reimbursementId: undefined } : item),
    }))
  }, [])

  const saveSettings = useCallback((settings: CompanySettings) => setData((current) => ({ ...current, settings })), [])
  const resetDemo = useCallback(() => setData(structuredClone(seedData)), [])
  const importData = useCallback((input: FinanceData) => {
    if (!Array.isArray(input.invoices) || !Array.isArray(input.expenses) || !Array.isArray(input.reimbursements) || !input.settings) return false
    setData(input)
    return true
  }, [])

  const value = useMemo(() => ({
    ...data, addInvoice, updateInvoice, deleteInvoice, addExpense, updateExpense, deleteExpense,
    addReimbursement, advanceReimbursement, recordPayment, rejectReimbursement, deleteReimbursement,
    saveSettings, resetDemo, importData,
  }), [data, addInvoice, updateInvoice, deleteInvoice, addExpense, updateExpense, deleteExpense, addReimbursement, advanceReimbursement, recordPayment, rejectReimbursement, deleteReimbursement, saveSettings, resetDemo, importData])

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>
}

export function useFinance() {
  const context = useContext(FinanceContext)
  if (!context) throw new Error('useFinance must be used within FinanceProvider')
  return context
}
