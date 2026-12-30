import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useImeInput } from '@/hooks/useImeInput'
import { cn } from '@/lib/utils'

interface Props {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel: string
  className?: string
}

export function SearchInput({ value, onChange, placeholder, ariaLabel, className }: Props) {
  const ime = useImeInput(value, onChange)
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground" />
      <Input
        aria-label={ariaLabel}
        value={ime.value}
        onChange={ime.onChange}
        onCompositionStart={ime.onCompositionStart}
        onCompositionEnd={ime.onCompositionEnd}
        placeholder={placeholder}
        className="h-11 bg-white pl-9"
      />
    </div>
  )
}
