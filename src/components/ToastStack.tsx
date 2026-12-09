import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { useParty } from '../PartyContext'
import { cn } from '../lib/utils'

const TONE = {
  info: { icon: Info, ring: 'border-white/10', iconColor: 'text-brand-300' },
  success: { icon: CheckCircle2, ring: 'border-mint/25', iconColor: 'text-mint' },
  error: { icon: AlertCircle, ring: 'border-rose-400/30', iconColor: 'text-rose-300' },
} as const

export function ToastStack() {
  const { toasts, actions } = useParty()
  return (
    <div className="pointer-events-none fixed right-3 top-20 z-[100] flex w-[min(380px,calc(100vw-24px))] flex-col gap-2">
      {toasts.map((toast) => {
        const tone = TONE[toast.tone]
        const Icon = tone.icon
        return (
          <div
            key={toast.id}
            className={cn(
              'pointer-events-auto flex animate-fade-up items-start gap-3 rounded-xl border bg-ink-850/95 p-3.5 pr-2.5 text-sm text-ink-100 shadow-panel backdrop-blur-xl',
              tone.ring,
            )}
          >
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tone.iconColor)} />
            <p className="flex-1 leading-snug">{toast.text}</p>
            <button
              type="button"
              onClick={() => actions.dismissToast(toast.id)}
              className="rounded-md p-1 text-ink-400 transition hover:bg-white/5 hover:text-white"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
