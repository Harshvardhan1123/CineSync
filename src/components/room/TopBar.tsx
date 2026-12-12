import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Crown,
  Link2,
  LogOut,
  Radio,
  ShieldCheck,
  Users,
  WifiOff,
} from 'lucide-react'
import { useParty } from '../../PartyContext'
import { Brand } from '../Brand'
import { cn } from '../../lib/utils'

export function TopBar() {
  const { room, self, isHost, members, onlineOthers, connection, movie, copied, actions } = useParty()
  const [transferOpen, setTransferOpen] = useState(false)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const [transferring, setTransferring] = useState(false)
  const transferRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!transferOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (!transferRef.current?.contains(event.target as Node)) {
        setTransferOpen(false)
        setPendingKey(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setTransferOpen(false)
        setPendingKey(null)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [transferOpen])

  if (!room) return null

  const candidates = onlineOthers.filter((member) => member.online && member.key !== self?.key)
  const pendingMember = candidates.find((member) => member.key === pendingKey) ?? null

  async function confirmTransfer(key: string) {
    setTransferring(true)
    const ok = await actions.transferHost(key)
    setTransferring(false)
    if (ok) {
      setTransferOpen(false)
      setPendingKey(null)
    }
  }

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

        {isHost && candidates.length > 0 && (
          <div ref={transferRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setTransferOpen((value) => !value)
                setPendingKey(null)
              }}
              className={cn(
                'focus-ring inline-flex items-center gap-1.5 rounded-full border border-gold/25 bg-gold/[0.08] px-2.5 py-1 text-[11px] font-semibold text-gold transition hover:bg-gold/[0.14]',
                transferOpen && 'ring-1 ring-gold/40',
              )}
              title="Hand the host role to another member"
              aria-haspopup="menu"
              aria-expanded={transferOpen}
            >
              <Crown className="h-3 w-3" />
              <span className="hidden sm:inline">Hand over host</span>
              <span className="sm:hidden">Host</span>
            </button>

            {transferOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-white/10 bg-ink-900/95 shadow-panel backdrop-blur-2xl">
                <div className="border-b border-white/[0.06] px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-400">
                    Hand over host role
                  </p>
                  <p className="mt-0.5 text-[10.5px] leading-relaxed text-ink-500">
                    The new host gets the play, pause and seek controls.
                  </p>
                </div>

                {pendingMember ? (
                  <div className="p-2.5">
                    <p className="px-1 text-[12px] text-ink-200">
                      Give the crown to <span className="font-semibold text-white">{pendingMember.name}</span>?
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={transferring}
                        onClick={() => void confirmTransfer(pendingMember.key)}
                        className="focus-ring inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-br from-brand-300 to-brand-600 px-2.5 py-1.5 text-[11.5px] font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                      >
                        {transferring ? 'Handing over…' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        disabled={transferring}
                        onClick={() => setPendingKey(null)}
                        className="focus-ring rounded-lg border border-white/10 px-2.5 py-1.5 text-[11.5px] text-ink-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto overscroll-contain p-1.5">
                    {candidates.map((member) => {
                      const caching = Boolean(movie && !(member.ready && member.transferId === movie.transferId))
                      return (
                        <button
                          key={member.key}
                          type="button"
                          disabled={caching}
                          onClick={() => setPendingKey(member.key)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12px] transition',
                            caching
                              ? 'cursor-not-allowed text-ink-500'
                              : 'text-ink-200 hover:bg-white/[0.06] hover:text-white',
                          )}
                          title={caching ? `${member.name} is still caching the movie` : `Make ${member.name} the host`}
                        >
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/[0.06] text-[11px] font-semibold text-ink-200">
                            {member.name.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{member.name}</span>
                          {caching ? (
                            <span className="shrink-0 text-[10px] text-ink-500">
                              caching {Math.round((member.preload || 0) * 100)}%
                            </span>
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-mint" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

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
