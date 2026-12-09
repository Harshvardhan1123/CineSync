import { Aperture } from 'lucide-react'
import { cn } from '../lib/utils'

export function Brand({
  compact = false,
  className,
  showDot = true,
}: {
  compact?: boolean
  className?: string
  showDot?: boolean
}) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div className="relative grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-400 via-brand-500 to-brand-700 shadow-glow-sm">
        <Aperture className="h-5 w-5 text-white" strokeWidth={2.2} />
        {showDot && (
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-ink-950 bg-mint" />
        )}
      </div>
      {!compact && (
        <span className="font-display text-[19px] font-bold leading-none tracking-tight text-white">
          Cine<span className="text-brand-300">Sync</span>
        </span>
      )}
    </div>
  )
}
