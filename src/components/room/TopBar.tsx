import { Check, Copy, Crown, Link2, LogOut, Radio, Users, WifiOff } from 'lucide-react'
import { useParty } from '../../PartyContext'
import { Brand } from '../Brand'
import { cn } from '../../lib/utils'

export function TopBar() {
  const { room, isHost, members, connection, movie, copied, actions } = useParty()
  if (!room) return null

  return (
    <header className="relative z-30 flex h-[62px] shrink-0 items-center gap-3 border-b border-white/[0.06] bg-ink-950/75 px-3 backdrop-blur-xl sm:px-4">
      <Brand compact={false} />
      <div className="hidden h-6 w-px bg-white/[0.08] sm:block" />

      <button
        type="button"
        onClick={actions.copyRoomCode}
        className="focus-ring group flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs transition hover:border-brand-400/30 hover:bg-white/[0.07]"
        title="Copy room code"
      >
        <span className="hidden text-ink-400 sm:inline">Room</span>
        <span className="font-mono text-[13px] font-semibold tracking-[0.18em] text-white">{room.code}</span>
        {copied === 'code' ? (
          <Check className="h-3.5 w-3.5 text-mint" />
        ) : (
          <Copy className="h-3.5 w-3.5 text-ink-400 transition group-hover:text-white" />
        )}
      </button>

      <button
        type="button"
        onClick={actions.copyInviteLink}
        className="focus-ring hidden items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-ink-300 transition hover:bg-white/5 hover:text-white md:flex"
      >
        {copied === 'link' ? <Check className="h-3.5 w-3.5 text-mint" /> : <Link2 className="h-3.5 w-3.5" />}
        Invite
      </button>

      {movie && (
        <div className="hidden min-w-0 items-center gap-2 border-l border-white/[0.08] pl-3 lg:flex">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-500">Now showing</span>
          <span className="max-w-[260px] truncate text-xs font-medium text-ink-200">{movie.name}</span>
        </div>
      )}

      <div className="ml-auto flex items-center gap-2 sm:gap-2.5">
        <span
          className={cn(
            'hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:inline-flex',
            connection === 'online'
              ? 'border-mint/20 bg-mint/[0.07] text-mint'
              : 'border-gold/25 bg-gold/[0.08] text-gold',
          )}
        >
          {connection === 'online' ? (
            <span className="live-dot h-1.5 w-1.5 rounded-full bg-mint" />
          ) : (
            <WifiOff className="h-3 w-3" />
          )}
          {connection === 'online' ? 'Live' : connection === 'connecting' ? 'Connecting' : 'Reconnecting'}
        </span>

        <span className="hidden items-center gap-1.5 px-1 text-[11px] text-ink-400 sm:inline-flex">
          <Users className="h-3.5 w-3.5" />
          {members.filter((m) => m.online).length}
        </span>

        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold',
            isHost
              ? 'border-gold/25 bg-gold/[0.08] text-gold'
              : 'border-white/10 bg-white/[0.04] text-ink-300',
          )}
        >
          {isHost ? <Crown className="h-3 w-3" /> : <Radio className="h-3 w-3" />}
          {isHost ? 'Host' : 'Guest'}
        </span>

        <button
          type="button"
          onClick={actions.leaveRoom}
          className="focus-ring inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-ink-300 transition hover:border-rose-400/30 hover:bg-rose-500/10 hover:text-rose-200"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Leave</span>
        </button>
      </div>
    </header>
  )
}
