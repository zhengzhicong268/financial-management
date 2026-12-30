import { useState } from 'react'
import { PageHeader } from '@/components/shared'
import PartnersPanel from '@/components/PartnersPanel'
import PaymentPlansPanel from '@/components/PaymentPlansPanel'
import { cn } from '@/lib/utils'

export default function Partners() {
  const [tab, setTab] = useState<'partners' | 'plans'>('partners')
  return (
    <div>
      <PageHeader title="往来单位与付款计划" description="管理供应商与客户档案、收款账户与开票概况，安排对公付款计划并在付款后登记入账、衔接银行对账。" />
      <div className="mb-5 flex flex-wrap items-center gap-1 rounded-2xl border border-border bg-white p-1.5" role="tablist" aria-label="往来单位与付款计划切换">
        {([['partners', '往来单位档案'], ['plans', '付款计划']] as const).map(([key, label]) => (
          <button type="button" role="tab" aria-selected={tab === key} key={key} onClick={() => setTab(key)} className={cn('min-h-11 rounded-xl px-4 text-sm font-medium transition-colors', tab === key ? 'bg-primary text-white shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-ink')}>{label}</button>
        ))}
      </div>
      {tab === 'partners' ? <PartnersPanel /> : <PaymentPlansPanel />}
    </div>
  )
}
