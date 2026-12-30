import type { ReactNode } from 'react'
import { ArrowUpRight, FileSearch } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { InvoiceStatus, ReimbursementStatus } from '@/types'

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={cn('size-9', className)} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <path d="M7 11.5 20 4l13 7.5v17L20 36 7 28.5v-17Z" stroke="currentColor" strokeWidth="2" />
      <path d="M12 15.5h16M12 21h10M12 26.5h13" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <path d="m26 19 5-5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}

export function PageHeader({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-col gap-4 md:mb-8 md:flex-row md:items-end md:justify-between">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-[-0.025em] text-ink md:text-[2rem]">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

export function StatusPill({ status }: { status: InvoiceStatus | ReimbursementStatus }) {
  const styles: Record<string, string> = {
    未报销: 'bg-slate-100 text-slate-600 ring-slate-200',
    报销中: 'bg-amber-50 text-amber-800 ring-amber-200',
    已报销: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    待提交: 'bg-slate-100 text-slate-600 ring-slate-200',
    审批中: 'bg-amber-50 text-amber-800 ring-amber-200',
    待打款: 'bg-blue-50 text-blue-800 ring-blue-200',
    已驳回: 'bg-rose-50 text-rose-800 ring-rose-200',
  }
  return <span className={cn('inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', styles[status])}>{status}</span>
}

export function EmptyState({ title, description, action, onAction }: { title: string; description: string; action?: string; onAction: () => void }) {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center px-6 py-12 text-center">
      <FileSearch className="size-9 text-primary/45" strokeWidth={1.5} />
      <h3 className="mt-4 text-base font-semibold text-ink">{title}</h3>
      <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">{description}</p>
      {action && <button type="button" onClick={onAction} className="mt-5 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {action}<ArrowUpRight className="size-4" />
      </button>}
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm font-medium text-ink">
      <span className="mb-2 block">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs font-normal leading-5 text-muted-foreground">{hint}</span>}
    </label>
  )
}
