import { useEffect, useState } from 'react'
import { Building2, Check, CloudUpload, DatabaseBackup, Download, FileCheck2, KeyRound, ShieldCheck, UsersRound } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, Field } from '@/components/shared'
import AutoBackupCard from '@/components/AutoBackupCard'
import ApprovalRuleCard from '@/components/ApprovalRuleCard'
import { PwaInstallCard } from '@/components/PwaInstallCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useFinance } from '@/hooks/useFinanceData'
import { useAuth } from '@/hooks/useAuth'
import { money, normalizeTaxId } from '@/lib/finance'
import { checkTaxIdDetailed } from '@/lib/tax-id'
import type { FinanceData } from '@/types'

const phases = [
  { title: '第一阶段 · 当前已跑通', subtitle: '本机前后端与数据库联调', items: ['发票 PDF / XML / 图片本地识别与人工校正', 'PostgreSQL 账号认证、会话 Cookie 与五种角色权限隔离', '发票、费用、报销台账与审批/线下打款状态机', '报销统计（待报销、未报销、待打款、已报销、合计）与 CSV 导出'] },
  { title: '第二阶段 · 团队上线前', subtitle: '建议优先投入', items: ['局域网/公网 HTTPS 部署已落地（局域网 npm run start:lan-https；公网 docker-compose.prod.yml），手机浏览器远程上传发票', '附件已支持切换 S3/MinIO/OSS/COS 对象存储（STORAGE_DRIVER=s3），后续可加短时签名直传', '数据修正工单的自动备份快照与一键回滚演练（当前已支持事务执行、前后快照与审计留痕）', '分布式登录限流、消息通知与异地容灾自动同步'] },
  { title: '第三阶段 · 业务扩展', subtitle: '按真实需求迭代', items: ['部门 / 项目预算、成本中心和超预算审批', '供应商档案、合同、付款计划与银行流水对账', '发票验真通道、OFD 解析和电子会计档案', '财务软件凭证接口与经营分析看板'] },
]

export default function Settings() {
  const finance = useFinance()
  const { user } = useAuth()
  const { settings, saveSettings } = finance
  const [form, setForm] = useState(settings)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const canEdit = Boolean(user && ['finance', 'boss', 'admin'].includes(user.role))
  const canViewBudget = Boolean(user && ['finance', 'boss'].includes(user.role))

  useEffect(() => setForm(settings), [settings])

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.companyName.trim()) return setError('请填写企业名称')
    const taxCheck = checkTaxIdDetailed(form.taxId)
    if (!taxCheck.ok) return setError(taxCheck.message)
    if (canViewBudget && (form.monthlyBudget ?? 0) < 0) return setError('月度预算不能小于 0')
    if (canViewBudget && (form.annualBudget ?? 0) < 0) return setError('年度预算不能小于 0')
    setSaving(true)
    try {
      await saveSettings({ ...form, companyName: form.companyName.trim(), taxId: normalizeTaxId(form.taxId), reimburserName: form.reimburserName.trim() || '我', monthlyBudget: canViewBudget ? form.monthlyBudget ?? 0 : undefined, annualBudget: canViewBudget ? form.annualBudget ?? 0 : undefined })
      setError('')
      toast.success('企业设置已保存到数据库，对其他登录成员立即生效')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存企业设置失败')
    } finally {
      setSaving(false)
    }
  }

  const backup = () => {
    const data: FinanceData = { invoices: finance.invoices, expenses: finance.expenses, reimbursements: finance.reimbursements, settings: finance.settings }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `明晰财务备份_${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    toast.success('当前可见数据已导出为 JSON 备份')
  }

  return <>
    <PageHeader title="设置与规划" description="维护企业抬头、预算和提醒偏好，并查看从本机联调升级为团队系统的实施路径。" />
    <div className="grid gap-6 xl:grid-cols-[1fr_1.25fr]">
      <div className="space-y-6">
        <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Building2 className="size-5" /></span><div><h2 className="font-display text-lg font-semibold text-ink">企业与偏好</h2><p className="mt-1 text-xs text-muted-foreground">用于发票抬头核对和月度统计，保存在数据库</p></div></div>
          <form onSubmit={save} className="mt-6 space-y-4">
            <Field label="企业法定名称"><Input disabled={!canEdit} value={form.companyName} onChange={(event) => setForm((current) => ({ ...current, companyName: event.target.value }))} className="h-11 bg-white" /></Field>
            <Field label="统一社会信用代码 / 纳税人识别号" hint="上传发票时自动比对该税号；18 位税号按 GB 32100 核对末位校验码，格式校验不等于税务验真。"><Input disabled={!canEdit} value={form.taxId} onChange={(event) => setForm((current) => ({ ...current, taxId: event.target.value.toUpperCase() }))} className="h-11 bg-white font-mono" />{form.taxId.trim() && (() => { const c = checkTaxIdDetailed(form.taxId); return <span className={`mt-1.5 block text-xs font-normal ${c.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{c.message}</span> })()}</Field>
            {canViewBudget && <div className="grid gap-4 sm:grid-cols-2">
              <Field label="月度费用预算（元）"><Input disabled={!canEdit} type="number" min="0" step="0.01" value={form.monthlyBudget ?? 0} onChange={(event) => setForm((current) => ({ ...current, monthlyBudget: Number(event.target.value) }))} className="h-11 bg-white font-mono" /></Field>
              <Field label="年度费用预算（元）"><Input disabled={!canEdit} type="number" min="0" step="0.01" value={form.annualBudget ?? 0} onChange={(event) => setForm((current) => ({ ...current, annualBudget: Number(event.target.value) }))} className="h-11 bg-white font-mono" /></Field>
            </div>}
            <div className="flex min-h-14 items-center justify-between gap-4 rounded-xl bg-[#f5f7f6] px-4"><div><div className="text-sm font-medium text-ink">待办提醒</div><div className="mt-1 text-xs text-muted-foreground">显示待审批、待打款和抬头异常</div></div><Switch aria-label="开启待办提醒" disabled={!canEdit} checked={form.reminderEnabled} onCheckedChange={(checked) => setForm((current) => ({ ...current, reminderEnabled: checked }))} /></div>
            {!canEdit && <p className="text-xs text-muted-foreground">企业抬头由财务、BOSS 或 admin 维护；预算仅财务与 BOSS 可见。</p>}
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
            {canEdit && <Button type="submit" disabled={saving} className="h-11"><Check />{saving ? '保存中…' : '保存企业设置'}</Button>}
          </form>
        </section>

        <PwaInstallCard />

        {user && ['finance', 'boss'].includes(user.role) && <ApprovalRuleCard />}

        <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><DatabaseBackup className="size-5" /></span><div><h2 className="font-display text-lg font-semibold text-ink">数据与安全</h2><p className="mt-1 text-xs text-muted-foreground">台账已保存到 PostgreSQL，多浏览器登录共享同一份数据</p></div></div>
          <div className="mt-5 rounded-xl bg-[#f3f7f4] p-4 text-sm leading-6 text-muted-foreground"><ShieldCheck className="mb-2 size-5 text-primary" />发票图片/PDF 在浏览器内解析字段，确认保存后原始文件会上传到服务器本地存储目录，按权限支持在线预览与下载。员工只能看到本人相关记录；作废报销单为软删除并留审计日志。遇到重复入账请由 admin 提数据修正工单。</div>
          <div className="mt-4"><Button type="button" variant="outline" onClick={backup} className="h-11"><Download />下载当前可见数据 JSON 备份</Button></div>
        </section>

        {canEdit && <AutoBackupCard />}
      </div>

      <div className="space-y-6">
        <section className="overflow-hidden rounded-2xl bg-[#173f31] p-6 text-white md:p-7">
          <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between"><div><div className="flex items-center gap-2 text-sm text-[#b8d1c2]"><UsersRound className="size-4" />10 人小团队建议配置</div><h2 className="mt-3 font-display text-2xl font-semibold">从“本机联调”走向“团队协作”</h2><p className="mt-3 max-w-xl text-sm leading-6 text-[#c4d8cb]">建议 7 名员工提交票据，1 名部门负责人审批，1 名财务复核打款，1 名管理员维护权限与备份。角色人数可按实际兼任调整。</p></div><span className="w-fit shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs text-[#d5e6db]">内网/公网部署待接入</span></div>
          <div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-white/[0.06] p-4"><KeyRound className="size-5 text-[#b7dfc5]" /><div className="mt-3 text-sm font-medium">分权与审批</div><p className="mt-1 text-xs leading-5 text-[#b8d1c2]">员工只看自己的单据，财务处理全公司数据。</p></div><div className="rounded-xl bg-white/[0.06] p-4"><CloudUpload className="size-5 text-[#b7dfc5]" /><div className="mt-3 text-sm font-medium">远程上传</div><p className="mt-1 text-xs leading-5 text-[#b8d1c2]">HTTPS、对象存储、附件加密和访问有效期。</p></div><div className="rounded-xl bg-white/[0.06] p-4"><FileCheck2 className="size-5 text-[#b7dfc5]" /><div className="mt-3 text-sm font-medium">审计与备份</div><p className="mt-1 text-xs leading-5 text-[#b8d1c2]">所有状态变更留痕，支持本地一键备份与安全恢复。</p></div></div>
        </section>

        <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6"><h2 className="font-display text-lg font-semibold text-ink">产品迭代路线</h2><p className="mt-1 text-xs text-muted-foreground">先把票据与报销闭环跑顺，再扩展协同和经营能力</p><div className="mt-6 space-y-6">{phases.map((phase, index) => <div key={phase.title} className="relative grid gap-4 sm:grid-cols-[160px_1fr]"><div><div className="text-sm font-semibold text-primary">{phase.title}</div><div className="mt-1 text-xs text-muted-foreground">{phase.subtitle}</div></div><ul className="space-y-2.5">{phase.items.map((item) => <li key={item} className="flex gap-2.5 text-sm leading-6 text-muted-foreground"><span className={`mt-2 size-1.5 shrink-0 rounded-full ${index === 0 ? 'bg-primary' : index === 1 ? 'bg-[#d0835e]' : 'bg-[#8b9a91]'}`} />{item}</li>)}</ul></div>)}</div></section>

        <section className="rounded-2xl border border-[#e4d4c9] bg-[#fbf7f4] p-5 md:p-6"><h2 className="font-display text-lg font-semibold text-ink">上线前必须确认</h2><div className="mt-4 grid gap-4 text-sm leading-6 text-muted-foreground sm:grid-cols-2"><p><strong className="block text-ink">财务口径</strong>明确支出按发生日还是入账日统计、员工垫付与公司付款如何区分、报销驳回后如何重提。</p><p><strong className="block text-ink">合规边界</strong>OCR 只做信息提取；税务验真、电子档案保存期限和凭证接口需由财务确认并另行接入。</p><p><strong className="block text-ink">安全要求</strong>HTTPS 传输加密、最小权限、附件访问日志、离职账号回收、备份恢复演练。</p><p><strong className="block text-ink">成本参考</strong>{canViewBudget ? `当前月度预算 ${money(settings.monthlyBudget ?? 0)}。` : ''}正式上云前先根据 10 人月度票据量估算 OCR 与存储成本。</p></div></section>
      </div>
    </div>
  </>
}
