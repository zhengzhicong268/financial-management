/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { apiRequest, ApiError, onUnauthorized, setCsrfToken } from '@/lib/api'
import { passwordPolicyError } from '@/lib/password'
import type { AuthUser, PublicAccount, UserRole } from '@/types'

interface LocalDevAccount {
  id: string
  username: string
  password: string
  name: string
  role: UserRole
  description: string
}

export const localDevAccounts: LocalDevAccount[] = [
  { id: 'local-finance', username: 'finance', password: 'Mingxi123456', name: '周予安', role: 'finance', description: '审批、报销统计与线下打款登记' },
  { id: 'local-boss', username: 'boss', password: 'Mingxi123456', name: '陈明远', role: 'boss', description: '审批、报销统计与团队账号管理' },
  { id: 'local-employee', username: 'employee', password: 'Mingxi123456', name: '林知夏', role: 'employee', description: '只能查看自己的发票、费用与报销' },
  { id: 'local-hr', username: 'hruser', password: 'Mingxi123456', name: '顾清岚', role: 'hr', description: '维护员工账号与人员信息' },
  { id: 'local-admin', username: 'admin', password: 'Mingxi123456', name: '开发管理员', role: 'admin', description: '管理全部账号与数据修正工单（不写业务台账）' },
]

export const roleLabels: Record<UserRole, string> = {
  employee: '员工',
  finance: '财务',
  boss: 'BOSS',
  hr: '人事',
  admin: '最高管理员',
}

export interface AccountInput {
  username: string
  name: string
  password: string
  role: UserRole
  departmentId?: string | null
  isDepartmentManager?: boolean
}

export interface AccountUpdates {
  name?: string
  role?: UserRole
  password?: string
  active?: boolean
  departmentId?: string | null
  isDepartmentManager?: boolean
}

interface OperationResult {
  success: boolean
  message?: string
  code?: string
  companies?: Array<{ id: string; name: string }>
}

interface AuthContextValue {
  user: AuthUser | null
  loading: boolean
  accounts: PublicAccount[]
  login: (username: string, password: string, companyId?: string) => Promise<OperationResult>
  logout: () => Promise<void>
  createAccount: (input: AccountInput) => Promise<OperationResult>
  updateAccount: (id: string, updates: AccountUpdates) => Promise<OperationResult>
  refreshAccounts: () => Promise<void>
  manageableRoles: UserRole[]
  roleLabel: string
  canManageAccounts: boolean
  canViewReimbursementStats: boolean
}

interface BackendAccountItem {
  userId: string
  membershipId: string
  username: string
  name: string
  role: UserRole
  active: boolean
  departmentId: string | null
  departmentName: string | null
  isDepartmentManager: boolean
  joinedAt: string
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function manageableRolesFor(user: AuthUser | null): UserRole[] {
  if (!user) return []
  if (user.role === 'admin') return ['employee', 'finance', 'hr', 'boss', 'admin']
  if (user.role === 'boss') return ['employee', 'finance', 'hr']
  if (user.role === 'hr') return ['employee']
  return []
}

export function canViewAccountInManagement(user: AuthUser, account: PublicAccount): boolean {
  if (user.role === 'admin') return true
  if (user.role === 'boss') return account.role !== 'admin'
  if (user.role === 'hr') return account.role === 'employee' || account.id === user.id
  return false
}

export function canManageAccountTarget(user: AuthUser | null, account: PublicAccount): boolean {
  if (!user || account.id === user.id) return false
  if (user.role === 'admin') return true
  if (user.role === 'boss') return ['employee', 'finance', 'hr'].includes(account.role)
  if (user.role === 'hr') return account.role === 'employee'
  return false
}

function toPublicAccount(item: BackendAccountItem): PublicAccount {
  return {
    id: item.userId,
    membershipId: item.membershipId,
    username: item.username,
    name: item.name,
    role: item.role,
    active: item.active,
    departmentId: item.departmentId ?? null,
    departmentName: item.departmentName ?? null,
    isDepartmentManager: item.isDepartmentManager ?? false,
    createdAt: item.joinedAt,
  }
}

function toAuthUser(user: { id: string; username: string; name: string; role: string; departmentId?: string | null; isDepartmentManager?: boolean }): AuthUser {
  return { id: user.id, username: user.username, name: user.name, role: user.role as UserRole, departmentId: user.departmentId ?? null, isDepartmentManager: user.isDepartmentManager ?? false }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [accounts, setAccounts] = useState<PublicAccount[]>([])

  // 清理旧 localStorage 原型遗留的明文账号与模拟登录态
  useEffect(() => {
    try {
      localStorage.removeItem('mingxi-current-user-v1')
      localStorage.removeItem('mingxi-accounts-v1')
    } catch { /* ignore */ }
  }, [])

  const fetchAccountsFor = useCallback(async (current: AuthUser | null) => {
    if (!current || !['boss', 'hr', 'admin'].includes(current.role)) {
      setAccounts([])
      return
    }
    try {
      const list = await apiRequest<BackendAccountItem[]>('/accounts')
      setAccounts(list.map(toPublicAccount))
    } catch {
      setAccounts([])
    }
  }, [])

  useEffect(() => {
    let alive = true
    apiRequest<{ user: { id: string; username: string; name: string; role: string }; csrfToken?: string }>('/auth/me')
      .then(async (res) => {
        if (!alive) return
        if (res.csrfToken) setCsrfToken(res.csrfToken)
        const next = toAuthUser(res.user)
        setUser(next)
        await fetchAccountsFor(next)
      })
      .catch(() => { /* 未登录或后端未启动 */ })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [fetchAccountsFor])

  useEffect(() => onUnauthorized(() => {
    setUser(null)
    setAccounts([])
  }), [])

  const refreshAccounts = useCallback(() => fetchAccountsFor(user), [fetchAccountsFor, user])

  const login = useCallback(async (username: string, password: string, companyId?: string): Promise<OperationResult> => {
    try {
      const res = await apiRequest<{ user: { id: string; username: string; name: string; role: string }; csrfToken: string }>('/auth/login', {
        method: 'POST',
        body: { username, password, ...(companyId ? { companyId } : {}) },
      })
      setCsrfToken(res.csrfToken)
      const next = toAuthUser(res.user)
      setUser(next)
      await fetchAccountsFor(next)
      return { success: true }
    } catch (error) {
      const message = error instanceof ApiError ? error.message : '登录失败，请稍后重试。'
      const code = error instanceof ApiError ? error.code : undefined
      const companies = error instanceof ApiError && error.code === 'COMPANY_SELECTION_REQUIRED'
        ? (error.details as { companies?: Array<{ id: string; name: string }> } | undefined)?.companies
        : undefined
      return { success: false, message, code, companies }
    }
  }, [fetchAccountsFor])

  const logout = useCallback(async () => {
    try { await apiRequest('/auth/logout', { method: 'POST' }) } catch { /* 会话已失效也继续本地清理 */ }
    setCsrfToken(null)
    setUser(null)
    setAccounts([])
  }, [])

  const createAccount = useCallback(async (input: AccountInput): Promise<OperationResult> => {
    const username = input.username.trim().toLowerCase()
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/.test(username)) return { success: false, message: '账号需以字母开头，使用 3～32 位字母、数字、点、下划线或短横线。' }
    if (!input.name.trim()) return { success: false, message: '请填写用户真实姓名。' }
    const passwordError = passwordPolicyError(input.password)
    if (passwordError) return { success: false, message: passwordError }
    try {
      await apiRequest('/accounts', { method: 'POST', body: { ...input, username, name: input.name.trim() } })
      await fetchAccountsFor(user)
      return { success: true }
    } catch (error) {
      return { success: false, message: error instanceof ApiError ? error.message : '创建账号失败' }
    }
  }, [fetchAccountsFor, user])

  const updateAccount = useCallback(async (id: string, updates: AccountUpdates): Promise<OperationResult> => {
    const target = accounts.find((item) => item.id === id)
    if (!target?.membershipId) return { success: false, message: '没有找到该账号。' }
    try {
      const payload: Record<string, unknown> = {}
      if (updates.name !== undefined) payload.name = updates.name.trim()
      if (updates.role !== undefined) payload.role = updates.role
      if (updates.active !== undefined) payload.active = updates.active
      if (updates.departmentId !== undefined) payload.departmentId = updates.departmentId
      if (updates.isDepartmentManager !== undefined) payload.isDepartmentManager = updates.isDepartmentManager
      if (Object.keys(payload).length) {
        await apiRequest(`/accounts/${target.membershipId}`, { method: 'PATCH', body: payload })
      }
      if (updates.password) {
        const passwordError = passwordPolicyError(updates.password)
        if (passwordError) return { success: false, message: passwordError }
        await apiRequest(`/accounts/${target.membershipId}/password-reset`, { method: 'POST', body: { newPassword: updates.password } })
      }
      await fetchAccountsFor(user)
      return { success: true }
    } catch (error) {
      return { success: false, message: error instanceof ApiError ? error.message : '保存账号失败' }
    }
  }, [accounts, fetchAccountsFor, user])

  const value = useMemo<AuthContextValue>(() => ({
    user,
    loading,
    accounts,
    login,
    logout,
    createAccount,
    updateAccount,
    refreshAccounts,
    manageableRoles: manageableRolesFor(user),
    roleLabel: user ? roleLabels[user.role] : '',
    canManageAccounts: Boolean(user && ['boss', 'hr', 'admin'].includes(user.role)),
    canViewReimbursementStats: Boolean(user && ['finance', 'boss', 'admin'].includes(user.role)),
  }), [user, loading, accounts, login, logout, createAccount, updateAccount, refreshAccounts])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
