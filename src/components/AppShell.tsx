import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router'
import { Banknote, Bell, Building2, ChartColumnIncreasing, Gauge, ChevronDown, ChevronRight, CircleDollarSign, Download, FileCog, FileSpreadsheet, FileText, FolderKanban, KeyRound, Landmark, LayoutDashboard, LogOut, Menu, MessageSquarePlus, ReceiptText, Search, Settings2, UserPlus, UserRound, UsersRound, Wallet, WalletCards, Wrench, X } from 'lucide-react'
import { BrandMark } from '@/components/shared'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useFinance } from '@/hooks/useFinanceData'
import { useImeInput } from '@/hooks/useImeInput'
import { useAuth } from '@/hooks/useAuth'
import { apiRequest } from '@/lib/api'
import ChangePasswordDialog from '@/components/ChangePasswordDialog'
import FeedbackDialog from '@/components/FeedbackDialog'
import { PwaInstallNavButton } from '@/components/PwaInstallCard'
import ClientUpdateBanner from '@/components/ClientUpdateBanner'
import { cn, } from '@/lib/utils'
import { money, monthLabel, currentMonth } from '@/lib/finance'

const navigation = [
  { to: '/', label: '财务总览', icon: LayoutDashboard },
  { to: '/invoices', label: '发票管理', icon: FileText },
  { to: '/expenses', label: '费用记录', icon: WalletCards },
  { to: '/reimbursements', label: '报销管理', icon: ReceiptText },
  { to: '/reimbursement-stats', label: '报销统计', icon: ChartColumnIncreasing, managerOnly: true },
  { to: '/projects', label: '项目预算', icon: FolderKanban, companyOnly: true, businessOnly: true },
  { to: '/budgets', label: '预算管理', icon: Gauge, budgetOnly: true },
  { to: '/requests', label: '申请与借款', icon: Wallet, businessOnly: true },
  { to: '/cashflow', label: '收支台账', icon: Landmark, companyOnly: true, businessOnly: true },
  { to: '/partners', label: '往来与付款', icon: Building2, companyOnly: true, businessOnly: true },
  { to: '/vouchers', label: '记账凭证', icon: FileSpreadsheet, companyOnly: true, businessOnly: true },
  { to: '/payroll', label: '薪酬核算', icon: Banknote, payrollNav: true, businessOnly: true },
  { to: '/reports', label: '报表分析', icon: CircleDollarSign },
  { to: '/accounts', label: '账号管理', icon: UsersRound, managementOnly: true },
  { to: '/repairs', label: '数据修正', icon: FileCog, repairOnly: true },
  { to: '/tools', label: '票据工具', icon: Wrench },
  { to: '/settings', label: '设置与规划', icon: Settings2 },
]

export default function AppShell() {
  const { invoices, expenses, reimbursements, settings } = useFinance()
  const { user, roleLabel, logout, canViewReimbursementStats, canManageAccounts } = useAuth()
  const canViewRepairs = Boolean(user && ['admin', 'finance', 'boss'].includes(user.role))
  const isCompanyViewer = Boolean(user && ['finance', 'boss', 'admin'].includes(user.role))
  const isAdmin = user?.role === 'admin'
  const canViewBudgets = Boolean(user && (['finance', 'boss'].includes(user.role) || user.isDepartmentManager))
  const navItems = navigation.filter((item) => (!('budgetOnly' in item && item.budgetOnly) || canViewBudgets) && (!item.managerOnly || (canViewReimbursementStats && !isAdmin)) && (!item.managementOnly || canManageAccounts) && (!('repairOnly' in item && item.repairOnly) || canViewRepairs) && (!('companyOnly' in item && item.companyOnly) || isCompanyViewer) && (!('businessOnly' in item && item.businessOnly) || !isAdmin)).map((item) => ('payrollNav' in item && item.payrollNav && user?.role !== 'finance' && user?.role !== 'boss' ? { ...item, label: '个人工资核算' } : item))
  const [mobileOpen, setMobileOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [noticesOpen, setNoticesOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [query, setQuery] = useState('')
  const imeSearch = useImeInput(query, setQuery)
  const navigate = useNavigate()
  const canReviewRequests = Boolean(user && ['hr', 'admin'].includes(user.role))
  const [pendingRequests, setPendingRequests] = useState<Array<{ id: string; username: string; name: string; note: string }>>([])
  interface AppNotice { id: string; title: string; body: string; link: string; read: boolean }
  const [appNotices, setAppNotices] = useState<{ unreadCount: number; items: AppNotice[] }>({ unreadCount: 0, items: [] })
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const loadAppNotices = useCallback(async () => {
    try { setAppNotices(await apiRequest<{ unreadCount: number; items: AppNotice[] }>('/notifications')) } catch { /* 网络波动忽略 */ }
  }, [])
  useEffect(() => {
    const kickoff = window.setTimeout(() => { void loadAppNotices() }, 0)
    const listener = () => { void loadAppNotices() }
    window.addEventListener('mingxi:refresh-notifications', listener)
    const timer = window.setInterval(listener, 45000)
    return () => { window.clearTimeout(kickoff); window.removeEventListener('mingxi:refresh-notifications', listener); window.clearInterval(timer) }
  }, [loadAppNotices, user?.id])

  const loadPendingRequests = useCallback(async () => {
    if (!canReviewRequests) return
    try {
      const rows = await apiRequest<Array<{ id: string; username: string; name: string; note: string }>>('/account-requests?status=PENDING')
      setPendingRequests(rows)
    } catch { /* 网络波动时保留上次结果 */ }
  }, [canReviewRequests])

  useEffect(() => {
    if (!canReviewRequests) return
    const kickoff = window.setTimeout(() => { void loadPendingRequests() }, 0)
    const listener = () => { void loadPendingRequests() }
    window.addEventListener('mingxi:refresh-account-requests', listener)
    const timer = window.setInterval(() => { void loadPendingRequests() }, 45000)
    return () => {
      window.clearTimeout(kickoff)
      window.removeEventListener('mingxi:refresh-account-requests', listener)
      window.clearInterval(timer)
    }
  }, [canReviewRequests, loadPendingRequests])

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return []
    const invoiceResults = invoices.filter((item) => `${item.sellerName}${item.number}${item.notes}${item.creatorName || ''}`.toLowerCase().includes(normalized)).slice(0, 4).map((item) => ({ id: item.id, title: item.sellerName, subtitle: `发票 · ${item.number} · ${money(item.amount)}${item.creatorName ? ` · ${item.creatorName}` : ''}`, to: `/invoices?q=${encodeURIComponent(item.number)}` }))
    const expenseResults = expenses.filter((item) => `${item.title}${item.vendor}${item.category}${item.ownerName || ''}`.toLowerCase().includes(normalized)).slice(0, 4).map((item) => ({ id: item.id, title: item.title, subtitle: `费用 · ${item.category} · ${money(item.amount)}${item.ownerName ? ` · ${item.ownerName}` : ''}`, to: `/expenses?q=${encodeURIComponent(item.title)}` }))
    const reimbursementResults = reimbursements.filter((item) => `${item.title}${item.claimant}${item.status}`.toLowerCase().includes(normalized)).slice(0, 4).map((item) => ({ id: item.id, title: item.title, subtitle: `报销 · ${item.claimant} · ${item.status}`, to: `/reimbursements?q=${encodeURIComponent(item.title)}` }))
    return [...invoiceResults, ...expenseResults, ...reimbursementResults].slice(0, 8)
  }, [query, invoices, expenses, reimbursements])

  const pending = reimbursements.filter((item) => ['审批中', '待打款'].includes(item.status))
  const issueCount = invoices.filter((item) => item.buyerTaxId && item.buyerTaxId !== settings.taxId).length
  // 财务预算/异常提醒受 reminderEnabled 控制；人事待审核账号申请属于人事岗位待办，独立计入角标
  const unreadAppNotices = appNotices.items.filter((item) => !item.read)
  const noticeCount = (settings.reminderEnabled ? pending.length + issueCount : 0) + (canReviewRequests ? pendingRequests.length : 0) + unreadAppNotices.length

  const navContent = (
    <>
      <div className="flex h-20 items-center gap-3 px-6">
        <BrandMark className="size-9 text-[#b7dfc5]" />
        <div>
          <div className="font-display text-lg font-semibold tracking-wide text-[#f4f8f5]">明晰财务</div>
          <div className="mt-0.5 text-xs text-[#a9bbb1]">让每一笔费用清晰有据</div>
        </div>
      </div>
      <nav className="mt-5 min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3" aria-label="主导航">
        {navItems.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} onClick={() => setMobileOpen(false)} className={({ isActive }) => cn('group flex min-h-12 items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-[#b7c7be] transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]', isActive && 'bg-white/10 text-white')}>
            <Icon className="size-[18px]" strokeWidth={1.8} />
            <span>{label}</span>
            {label === '报销管理' && pending.length > 0 && <span className="ml-auto rounded-full bg-[#e8a582] px-2 py-0.5 text-xs font-semibold text-[#183a2e]">{pending.length}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto shrink-0 px-5 pb-6 pt-2">
        <Link to="/download" className="mb-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-3 text-xs font-medium text-[#d9e7de] transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]"><Download className="size-4 shrink-0" />下载客户端安装包</Link>
        <PwaInstallNavButton />
        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-[#d9e7de]"><Building2 className="size-4" />{settings.companyName}</div>
          <div className="mt-2 break-all font-mono text-xs tracking-wide text-[#91a89b]">{settings.taxId}</div>
          <div className="mt-3 flex items-center gap-1.5 text-xs text-[#b7dfc5]"><span className="size-1.5 rounded-full bg-[#8dcaa3]" />数据库已连接 · 实时保存</div>
        </div>
      </div>
    </>
  )

  return (
    <div className="min-h-[100dvh] bg-[#f5f7f6]">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col bg-[#153c2e] lg:flex">{navContent}</aside>
      {mobileOpen && <button type="button" aria-label="关闭导航" onClick={() => setMobileOpen(false)} className="fixed inset-0 z-30 cursor-pointer bg-[#10271f]/45 lg:hidden" />}
      <aside className={cn('fixed inset-y-0 left-0 z-40 flex w-64 -translate-x-full flex-col bg-[#153c2e] transition-transform duration-200 lg:hidden', mobileOpen && 'translate-x-0')}>
        <button type="button" onClick={() => setMobileOpen(false)} aria-label="关闭菜单" className="absolute right-3 top-4 z-10 flex size-11 cursor-pointer items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"><X className="size-5" /></button>
        {navContent}
      </aside>
      <div className="lg:pl-60">
        <header className="sticky top-0 z-10 flex h-20 items-center justify-between border-b border-[#dfe6e1] bg-[#f5f7f6]/95 px-4 backdrop-blur-sm md:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={() => setMobileOpen(true)} aria-label="打开导航" className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"><Menu className="size-5" /></button>
            <div className="hidden md:block">
              <div className="text-sm font-medium text-ink">{monthLabel(currentMonth())}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">财务工作空间</div>
            </div>
          </div>
          <div className="flex items-center gap-1 md:gap-2">
            <button type="button" onClick={() => setSearchOpen(true)} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-transparent px-2.5 text-sm text-muted-foreground transition-colors hover:border-border hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-w-56 md:justify-between md:border-border md:bg-white/70 md:px-3">
              <span className="flex items-center gap-2"><Search className="size-4" /><span className="hidden md:inline">搜索发票、费用或报销</span></span>
              <kbd className="hidden rounded border border-border bg-[#f5f7f6] px-1.5 py-0.5 font-sans text-xs text-muted-foreground md:inline">Ctrl K</kbd>
            </button>
            <button type="button" onClick={() => { void loadPendingRequests(); void loadAppNotices(); setNoticesOpen(true) }} aria-label={`待办提醒 ${noticeCount} 条`} className="relative flex size-11 cursor-pointer items-center justify-center rounded-lg text-ink hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Bell className="size-[19px]" />
              {noticeCount > 0 && <span className="absolute right-1.5 top-1.5 flex min-w-4 items-center justify-center rounded-full bg-[#d67c57] px-1 text-[10px] font-semibold leading-4 text-white">{noticeCount > 99 ? '99+' : noticeCount}</span>}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={`当前用户 ${user?.name || ''}，${roleLabel}，打开账号菜单`} className="ml-1 flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-1.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-2">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#dfece4] font-display text-sm font-semibold text-primary ring-1 ring-[#c9dacf]">{user?.name.slice(0, 1)}</span>
                  <span className="block"><span className="block max-w-16 truncate text-sm font-medium text-ink sm:max-w-none">{user?.name}</span><span className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{roleLabel} · 数据库账号</span></span>
                  <ChevronDown className="hidden size-3.5 text-muted-foreground sm:block" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel><span className="block text-sm text-ink">{user?.name}</span><span className="mt-1 block text-xs font-normal text-muted-foreground">@{user?.username} · {roleLabel}</span></DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate('/settings')} className="min-h-11 cursor-pointer"><UserRound />个人与企业设置</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setPasswordOpen(true)} className="min-h-11 cursor-pointer"><KeyRound />修改密码</DropdownMenuItem>
                <DropdownMenuItem onClick={() => window.dispatchEvent(new CustomEvent('mingxi:check-client-update'))} className="min-h-11 cursor-pointer"><Download />检查客户端更新</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setFeedbackOpen(true)} className="min-h-11 cursor-pointer"><MessageSquarePlus />意见与问题反馈</DropdownMenuItem>
                <DropdownMenuItem onClick={() => { void logout().finally(() => navigate('/login', { replace: true })) }} className="min-h-11 cursor-pointer text-rose-700 focus:text-rose-700"><LogOut />退出登录</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1600px] px-4 py-6 md:px-8 md:py-8"><Outlet /></main>
        <ClientUpdateBanner />
      </div>

      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent className="top-[15%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogHeader className="border-b border-border p-5 pb-4">
            <DialogTitle className="font-display">全局搜索</DialogTitle>
            <DialogDescription>支持搜索人员姓名（归属人/报销人）、公司名、发票号码、费用用途或报销单。</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3 border-b border-border px-5"><Search className="size-5 text-muted-foreground" /><input autoFocus {...imeSearch} placeholder="输入人名、公司名或票号关键词" className="h-14 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" /></div>
          <div className="max-h-80 overflow-y-auto p-2">
            {!query && <p className="px-3 py-8 text-center text-sm text-muted-foreground">例如：林知夏、云枢、差旅、发票号码</p>}
            {query && results.length === 0 && <p className="px-3 py-8 text-center text-sm text-muted-foreground">没有找到相关记录，请换个关键词。</p>}
            {results.map((result) => <button key={result.id} type="button" onClick={() => { navigate(result.to); setSearchOpen(false); setQuery('') }} className="flex min-h-16 w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span><span className="block text-sm font-medium text-ink">{result.title}</span><span className="mt-1 block break-all text-xs text-muted-foreground">{result.subtitle}</span></span><ChevronRight className="ml-3 size-4 shrink-0 text-muted-foreground" /></button>)}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={noticesOpen} onOpenChange={setNoticesOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle className="font-display">待办与风险提醒</DialogTitle><DialogDescription>根据当前台账自动生成，不会替代人工复核。</DialogDescription></DialogHeader>
          <div className="space-y-2">
            {unreadAppNotices.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[#c9dfd0] bg-[#f1f7f3] p-3" data-testid="app-notice-list">
                <div className="flex items-center justify-between text-xs font-semibold text-primary"><span>业务消息通知（{unreadAppNotices.length} 条未读）</span><button type="button" className="underline" onClick={() => { void apiRequest('/notifications/read', { method: 'POST', body: {} }).then(() => loadAppNotices()) }}>全部标为已读</button></div>
                {unreadAppNotices.map((n) => (
                  <button type="button" key={n.id} onClick={() => { void apiRequest('/notifications/read', { method: 'POST', body: { ids: [n.id] } }).then(() => loadAppNotices()); if (n.link) navigate(n.link); setNoticesOpen(false) }} className="block w-full cursor-pointer rounded-lg bg-white p-3 text-left hover:bg-accent">
                    <span className="block text-sm font-medium text-ink">{n.title}</span><span className="mt-1 block text-xs text-muted-foreground">{n.body || '点击查看详情'}</span>
                  </button>
                ))}
              </div>
            )}
            {canReviewRequests && pendingRequests.length > 0 && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="hr-request-notices">
                <div className="text-xs font-semibold text-amber-900">人事待办 · 有 {pendingRequests.length} 条注册申请待审核</div>
                {pendingRequests.map((item) => (
                  <button type="button" key={item.id} onClick={() => { window.dispatchEvent(new CustomEvent('mingxi:refresh-account-requests')); navigate('/accounts'); setNoticesOpen(false) }} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-lg bg-white p-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <UserPlus className="size-5 shrink-0 text-amber-700" />
                    <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{item.name} 申请加入公司</span><span className="mt-1 block break-all text-xs text-muted-foreground">@{item.username}{item.note ? ` · ${item.note}` : ''} · 点击前往人事审核</span></span>
                  </button>
                ))}
              </div>
            )}
            {pending.map((item) => <button type="button" key={item.id} onClick={() => { navigate(`/reimbursements?q=${encodeURIComponent(item.title)}`); setNoticesOpen(false) }} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-lg bg-[#f5f7f6] p-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ReceiptText className="size-5 shrink-0 text-primary" /><span><span className="block text-sm font-medium">{item.title}</span><span className="mt-1 block text-xs text-muted-foreground">{item.status} · {item.claimant}</span></span></button>)}
            {issueCount > 0 && <button type="button" onClick={() => { navigate('/invoices'); setNoticesOpen(false) }} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-lg bg-rose-50 p-3 text-left hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><FileText className="size-5 text-rose-700" /><span className="text-sm font-medium text-rose-900">{issueCount} 张发票的购买方税号与企业设置不一致</span></button>}
            {noticeCount === 0 && <p className="py-8 text-center text-sm text-muted-foreground">当前没有待办或异常提醒。</p>}
          </div>
        </DialogContent>
      </Dialog>

      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      {passwordOpen && <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />}
    </div>
  )
}
