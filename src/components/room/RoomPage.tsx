import { useEffect } from 'react'
import { Loader2, WifiOff } from 'lucide-react'
import { useParty } from '../../PartyContext'
import { TopBar } from './TopBar'
import { MovieStage } from './MovieStage'
import { SidePanel } from './SidePanel'

export function RoomPage() {
  const { connection, joining } = useParty()

  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [])

  return (
    <div className="relative flex min-h-[100dvh] flex-col overflow-hidden bg-ink-950 text-ink-100 lg:h-[100dvh]">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-40 top-0 h-[420px] w-[420px] rounded-full bg-brand-700/15 blur-[120px]" />
        <div className="absolute right-0 top-1/3 h-[360px] w-[360px] rounded-full bg-cyan-500/[0.06] blur-[120px]" />
        <div className="grain opacity-[0.045]" />
      </div>

      <TopBar />

      {(connection !== 'online' || joining) && (
        <div className="pointer-events-none fixed left-1/2 top-[74px] z-50 -translate-x-1/2 animate-fade-in">
          <div className="flex items-center gap-2 rounded-full border border-gold/25 bg-ink-850/95 px-3.5 py-2 text-[11px] font-medium text-gold shadow-panel backdrop-blur-xl">
            {joining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <WifiOff className="h-3.5 w-3.5" />}
            {joining ? 'Rejoining the party…' : 'Reconnecting to the party…'}
          </div>
        </div>
      )}

      <main className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4 lg:flex-row">
        <MovieStage />
        <SidePanel />
      </main>
    </div>
  )
}
