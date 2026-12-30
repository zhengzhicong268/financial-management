import { useState, type ChangeEvent, type CompositionEvent } from 'react'

/**
 * 中文输入法（IME）安全的受控输入 Hook：
 * - 拼音组合期间（compositionstart → compositionend）只更新本地草稿，不触发外部 onChange/URL 更新，
 *   避免受控 value 或 setSearchParams 把输入法候选串重设回输入框导致拆字、重复字。
 * - compositionend 上屏后一次性提交最终文本。
 */
export function useImeInput(externalValue: string, onCommit: (value: string) => void) {
  const [draft, setDraft] = useState(externalValue)
  const [lastExternal, setLastExternal] = useState(externalValue)
  const [composing, setComposing] = useState(false)

  // 外部值变化（清空筛选、从全局搜索跳转等）且非输入组合中时同步本地草稿
  if (externalValue !== lastExternal) {
    setLastExternal(externalValue)
    if (!composing) setDraft(externalValue)
  }

  return {
    value: draft,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setDraft(event.target.value)
      if (!composing) onCommit(event.target.value)
    },
    onCompositionStart: () => {
      setComposing(true)
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      setComposing(false)
      setDraft(event.currentTarget.value)
      onCommit(event.currentTarget.value)
    },
  }
}
