import { useCallback, useEffect, useState } from 'react'
import { Check, GitBranch } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { apiRequest } from '@/lib/api'

interface ApprovalRuleResponse {
  enabled: boolean
  thresholdAmount: number
  forbidSelfApproval: boolean
  updatedAt: string | null
}

export default function ApprovalRuleCard() {
  const [enabled, setEnabled] = useState(false)
  const [thresholdAmount, setThresholdAmount] = useState(500)
  const [forbidSelfApproval, setForbidSelfApproval] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<ApprovalRuleResponse>('/approval-rules')
      setEnabled(data.enabled)
      setThresholdAmount(data.thresholdAmount)
      setForbidSelfApproval(data.forbidSelfApproval)
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '读取审批规则失败')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (!Number.isFinite(thresholdAmount) || thresholdAmount < 0) {
      setError('审批金额阈值不能小于 0')
      return
    }
    setSaving(true)
    try {
      const saved = await apiRequest<ApprovalRuleResponse>('/approval-rules', {
        method: 'PUT',
        body: { enabled, thresholdAmount: Math.round(thresholdAmount * 100) / 100, forbidSelfApproval },
      })
      setEnabled(saved.enabled)
      setThresholdAmount(saved.thresholdAmount)
      setForbidSelfApproval(saved.forbidSelfApproval)
      setError('')
      toast.success('报销审批规则已保存，对后续提交和重新提交的单据生效')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存审批规则失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6" data-testid="approval-rule-card">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><GitBranch className="size-5" /></span>
        <div>
          <h2 className="font-display text-lg font-semibold text-ink">报销多级审批规则</h2>
          <p className="mt-1 text-xs text-muted-foreground">默认关闭；开启后按提交时金额决定审批链，已在审批中的单据不受后续改规则影响</p>
        </div>
      </div>
      <div className="mt-5 space-y-4">
        <div className="flex min-h-14 items-center justify-between gap-4 rounded-xl bg-[#f5f7f6] px-4">
          <div>
            <div className="text-sm font-medium text-ink">启用金额分级审批</div>
            <div className="mt-1 text-xs text-muted-foreground">超过阈值走「财务初审 → BOSS 终审」，未超过仍由财务或 BOSS 单人审批</div>
          </div>
          <Switch aria-label="启用金额分级审批" checked={enabled} onCheckedChange={setEnabled} />
        </div>
        <Field label="加签 BOSS 终审金额阈值（元）" hint="报销单总金额严格大于该金额时触发两级审批。无论单级或多级，登记线下打款始终只有财务可操作。">
          <Input aria-label="加签 BOSS 终审金额阈值" type="number" min="0" step="100" disabled={!enabled} value={thresholdAmount} onChange={(event) => setThresholdAmount(Number(event.target.value))} className="h-11 bg-white font-mono" />
        </Field>
        <div className="flex min-h-14 items-center justify-between gap-4 rounded-xl bg-[#f5f7f6] px-4">
          <div>
            <div className="text-sm font-medium text-ink">禁止审批本人提交的报销单</div>
            <div className="mt-1 text-xs text-muted-foreground">开启后落实经办人与审批人分离，财务或 BOSS 自己的单据须由另一角色处理</div>
          </div>
          <Switch aria-label="禁止审批本人提交的报销单" checked={forbidSelfApproval} onCheckedChange={setForbidSelfApproval} />
        </div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
        <Button type="button" disabled={saving} onClick={() => void save()} className="h-11"><Check />{saving ? '保存中…' : '保存审批规则'}</Button>
      </div>
    </section>
  )
}
