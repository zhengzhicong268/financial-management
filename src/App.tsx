import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { Toaster } from 'sonner'
import { FinanceProvider } from '@/hooks/useFinanceData'
import { AuthProvider, useAuth } from '@/hooks/useAuth'
import AppShell from '@/components/AppShell'

const Login = lazy(() => import('@/pages/Login'))
const DownloadCenter = lazy(() => import('@/pages/DownloadCenter'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Invoices = lazy(() => import('@/pages/Invoices'))
const Expenses = lazy(() => import('@/pages/Expenses'))
const Reimbursements = lazy(() => import('@/pages/Reimbursements'))
const ReimbursementStats = lazy(() => import('@/pages/ReimbursementStats'))
const AccountManagement = lazy(() => import('@/pages/AccountManagement'))
const Repairs = lazy(() => import('@/pages/Repairs'))
const Reports = lazy(() => import('@/pages/Reports'))
const Settings = lazy(() => import('@/pages/Settings'))
const Tools = lazy(() => import('@/pages/Tools'))
const Projects = lazy(() => import('@/pages/Projects'))
const Budgets = lazy(() => import('@/pages/Budgets'))
const Requests = lazy(() => import('@/pages/Requests'))
const Cashflow = lazy(() => import('@/pages/Cashflow'))
const Payroll = lazy(() => import('@/pages/Payroll'))
const Partners = lazy(() => import('@/pages/Partners'))
const Vouchers = lazy(() => import('@/pages/Vouchers'))

function AppRoutes() {
  const { user, loading, canViewReimbursementStats, canManageAccounts } = useAuth()
  const canViewRepairs = Boolean(user && ['admin', 'finance', 'boss'].includes(user.role))
  const canViewPartners = Boolean(user && ['finance', 'boss'].includes(user.role))
  const canViewBudgets = Boolean(user && (['finance', 'boss'].includes(user.role) || user.isDepartmentManager))

  return (
    <Suspense fallback={<div role="status" className="flex min-h-[100dvh] items-center justify-center bg-[#f5f7f6] text-sm text-muted-foreground">正在加载工作区…</div>}>
      {loading ? <div role="status" className="flex min-h-[100dvh] items-center justify-center bg-[#f5f7f6] text-sm text-muted-foreground">正在验证登录状态…</div> : (
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/download" element={<DownloadCenter />} />
        <Route element={user ? <AppShell /> : <Navigate to="/login" replace />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/reimbursements" element={<Reimbursements />} />
          <Route path="/reimbursement-stats" element={canViewReimbursementStats ? <ReimbursementStats /> : <Navigate to="/" replace />} />
          <Route path="/accounts" element={canManageAccounts ? <AccountManagement /> : <Navigate to="/" replace />} />
          <Route path="/repairs" element={canViewRepairs ? <Repairs /> : <Navigate to="/" replace />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/tools" element={<Tools />} />
          <Route path="/projects" element={canViewRepairs ? <Projects /> : <Navigate to="/" replace />} />
          <Route path="/budgets" element={canViewBudgets ? <Budgets /> : <Navigate to="/" replace />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/cashflow" element={canViewRepairs ? <Cashflow /> : <Navigate to="/" replace />} />
          <Route path="/payroll" element={<Payroll />} />
          <Route path="/partners" element={canViewPartners ? <Partners /> : <Navigate to="/" replace />} />
          <Route path="/vouchers" element={canViewPartners ? <Vouchers /> : <Navigate to="/" replace />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      )}
    </Suspense>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <FinanceProvider>
        <AppRoutes />
        <Toaster position="bottom-right" richColors closeButton toastOptions={{ className: 'font-sans' }} />
      </FinanceProvider>
    </AuthProvider>
  )
}
