import { type FormEvent, useEffect, useRef, useState } from 'react'
import {
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Hand,
  Loader2,
  Lock,
  MessageSquareText,
  Pause,
  Play,
  Send,
  X,
} from 'lucide-react'
import { useParty } from '../../PartyContext'
import type { ChatMessage } from '../../types'
import { avatarGradient, cn, formatClock, initials } from '../../lib/utils'

const REACTIONS = ['👍', '❤️', '😂', '😮', '🔥', '🎉']

function SystemMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="flex items-center justify-center gap-2 px-2 py-0.5 text-center">
      <span className="h-px w-5 bg-white/[0.06]" />
      <p className="text-[9.5px] leading-relaxed text-ink-500">{message.text}</p>
      <span className="h-px w-5 bg-white/[0.06]" />
    </div>
  )
}

function RequestMessage({ message }: { message: ChatMessage }) {
  const { isHost, requests, actions } = useParty()
  const status = message.status ?? 'pending'
  const pending = status === 'pending'
  const knownRequest = requests.find((r) => r.id === message.requestId)

  return (
    <div
      className={cn(
        'animate-fade-up rounded-xl border p-2.5',
        pending
          ? 'border-amber-300/20 bg-amber-300/[0.055]'
          : status === 'accepted'
            ? 'border-mint/20 bg-mint/[0.05]'
            : 'border-white/[0.08] bg-white/[0.025]',
      )}
    >
      <div className="flex items-start gap-2">
        <div
          className={cn(
            'grid h-7 w-7 shrink-0 place-items-center rounded-lg border',
            pending
              ? 'border-amber-300/25 bg-amber-300/10 text-amber-200'
              : status === 'accepted'
                ? 'border-mint/25 bg-mint/10 text-mint'
                : 'border-white/10 bg-white/[0.04] text-ink-400',
          )}
        >
          {pending ? <Hand className="h-3.5 w-3.5" /> : status === 'accepted' ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] leading-snug text-white">
            <span className="font-semibold">{message.authorName}</span>{' '}
            <span className="text-ink-300">{message.text}</span>
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-[9px] text-ink-500">
            <Lock className="h-2.5 w-2.5" />
            {pending ? 'Only the host can change playback' : 'Host request'}
          </p>

          {pending && isHost && message.requestId && (
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => actions.resolveRequest(message.requestId as string, true)}
                disabled={!knownRequest}
                className="focus-ring inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-mint/25 bg-mint/10 px-2 py-1 text-[9.5px] font-semibold text-mint transition hover:bg-mint/15 disabled:opacity-40"
              >
                {message.action === 'pause' ? <Pause className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
                Allow
              </button>
              <button
                type="button"
                onClick={() => actions.resolveRequest(message.requestId as string, false)}
                className="focus-ring inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[9.5px] font-medium text-ink-300 transition hover:bg-white/[0.05]"
              >
                <X className="h-2.5 w-2.5" /> Decline
              </button>
            </div>
          )}

          {!isHost && pending && (
            <p className="mt-1.5 inline-flex items-center gap-1 text-[9px] font-medium text-amber-200/80">
              <Loader2 className="h-2.5 w-2.5 animate-spin" /> Waiting for the host
            </p>
          )}
          {!pending && (
            <p
              className={cn(
                'mt-1.5 inline-flex items-center gap-1 text-[9px] font-semibold',
                status === 'accepted' ? 'text-mint' : 'text-ink-400',
              )}
            >
              {status === 'accepted' ? <CheckCircle2 className="h-2.5 w-2.5" /> : <X className="h-2.5 w-2.5" />}
              {status === 'accepted' ? 'Accepted by the host' : 'Declined by the host'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function Message({ message }: { message: ChatMessage }) {
  const { self, movie } = useParty()
  if (message.kind === 'system') return <SystemMessage message={message} />
  if (message.kind === 'request') return <RequestMessage message={message} />

  const mine = message.authorKey === self?.key
  const isMovieNote = message.text.includes('🎬')

  return (
    <div className={cn('flex gap-2', mine && 'flex-row-reverse')}>
      <div
        className={cn(
          'mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-gradient-to-br text-[8.5px] font-bold text-white',
          avatarGradient(message.authorKey || message.authorName || 'room'),
        )}
      >
        {initials(message.authorName || '?')}
      </div>
      <div className={cn('min-w-0 max-w-[85%]', mine && 'items-end text-right')}>
        <div className={cn('flex items-center gap-1.5', mine && 'justify-end')}>
          <span className="text-[9.5px] font-semibold text-ink-200">{mine ? 'You' : message.authorName}</span>
          <span className="text-[8.5px] text-ink-600">{formatClock(message.at)}</span>
          {isMovieNote && movie && <Crown className="h-2.5 w-2.5 text-gold" />}
        </div>
        <div
          className={cn(
            'mt-0.5 inline-block whitespace-pre-wrap break-words rounded-xl border px-2.5 py-1.5 text-left text-[11px] leading-relaxed',
            mine
              ? 'border-brand-400/20 bg-brand-500/[0.14] text-ink-100'
              : 'border-white/[0.06] bg-white/[0.035] text-ink-200',
          )}
        >
          {message.text}
        </div>
      </div>
    </div>
  )
}

export function ChatPanel({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { chat, requests, members, isHost, connection, actions } = useParty()
  const [text, setText] = useState('')
  const [requestNote, setRequestNote] = useState<string | null>(null)
  const [lastSeen, setLastSeen] = useState(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [chat.length, requests.length, open])

  useEffect(() => {
    if (open) setLastSeen(chat.length)
  }, [open, chat.length])

  useEffect(() => {
    return () => {
      if (noteTimer.current) clearTimeout(noteTimer.current)
    }
  }, [])

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const clean = text.trim()
    if (!clean) return
    actions.sendChat(clean)
    setText('')
  }

  function ask(action: 'play' | 'pause') {
    void actions.requestPlayback(action)
    setRequestNote(action === 'play' ? 'Play request sent' : 'Pause request sent')
    if (noteTimer.current) clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => setRequestNote(null), 4000)
  }

  const onlineCount = members.filter((m) => m.online).length
  const unread = open ? 0 : Math.max(0, chat.length - lastSeen)

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        aria-expanded={false}
        aria-label="Open room chat"
        title="Open room chat"
        className="glass focus-ring group ml-auto mt-auto flex max-w-full shrink-0 items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left transition hover:bg-white/[0.04]"
      >
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-brand-200">
          <MessageSquareText className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold leading-tight text-white">Room chat</p>
          <p className="text-[9.5px] text-ink-500">{onlineCount} online · tap to open</p>
        </div>
        {unread > 0 && (
          <span className="rounded-full bg-brand-500 px-1.5 py-0.5 text-[9px] font-semibold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
        <ChevronUp className="h-4 w-4 shrink-0 text-ink-400 transition group-hover:text-white" />
      </button>
    )
  }

  return (
    <section className="glass flex h-[390px] shrink-0 flex-col overflow-hidden rounded-2xl lg:h-auto lg:min-h-0 lg:flex-1">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-brand-200">
            <MessageSquareText className="h-3.5 w-3.5" />
          </div>
          <div>
            <h2 className="text-[12.5px] font-semibold leading-tight text-white">Room chat</h2>
            <p className="text-[9px] text-ink-500">
              {onlineCount} online · reactions on
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[8.5px] text-ink-400">
            <span className="h-1 w-1 rounded-full bg-mint" />
            live
          </span>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-expanded={true}
            aria-label="Minimize room chat"
            title="Minimize room chat"
            className="focus-ring grid h-6 w-6 place-items-center rounded-md text-ink-400 transition hover:bg-white/[0.06] hover:text-white"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="chat-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-3">
        {chat.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center px-5 text-center">
            <div className="grid h-11 w-11 place-items-center rounded-2xl border border-white/10 bg-white/[0.03] text-brand-300">
              <MessageSquareText className="h-5 w-5" />
            </div>
            <p className="mt-3 text-[12px] font-medium text-ink-200">Break the ice</p>
            <p className="mt-1 text-[10px] leading-relaxed text-ink-500">
              Chat with the room, drop a reaction, or ask the host to pause.
            </p>
          </div>
        )}
        {chat.map((message) => (
          <Message key={message.id} message={message} />
        ))}
      </div>

      <div className="shrink-0 border-t border-white/[0.06] p-2.5">
        <div className="mb-2 flex items-center gap-1">
          <span className="mr-0.5 text-[8.5px] uppercase tracking-[0.12em] text-ink-600">React</span>
          {REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => actions.sendReaction(emoji)}
              className="grid h-6 w-6 place-items-center rounded-md text-[15px] transition hover:scale-125 hover:bg-white/[0.06] active:scale-95"
              title={`React with ${emoji}`}
            >
              {emoji}
            </button>
          ))}
          <span className="ml-auto inline-flex items-center gap-1 text-[8.5px] text-ink-600">
            <BellRing className="h-2.5 w-2.5" />
            requests
          </span>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-black/25 p-1 pl-3 transition focus-within:border-brand-400/45">
          <input
            value={text}
            onChange={(event) => setText(event.target.value.slice(0, 600))}
            placeholder={connection === 'online' ? 'Message the room…' : 'Reconnecting…'}
            disabled={connection !== 'online'}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[11px] text-white outline-none placeholder:text-ink-600 disabled:opacity-60"
            maxLength={600}
          />
          <button
            type="submit"
            disabled={!text.trim() || connection !== 'online'}
            className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-brand-400 to-brand-600 text-white transition hover:brightness-110 disabled:opacity-30"
            title="Send message"
          >
            <Send className="h-3 w-3" />
          </button>
        </form>

        {!isHost ? (
          <div className="mt-2 flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[8.5px] text-ink-500">
              <Lock className="h-2.5 w-2.5" />
              {requestNote || 'Only the host controls playback'}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={() => ask('play')}
                className="focus-ring inline-flex items-center gap-1 rounded-md border border-mint/20 bg-mint/[0.06] px-1.5 py-1 text-[8.5px] font-medium text-mint transition hover:bg-mint/10"
              >
                <Play className="h-2.5 w-2.5" /> Ask to play
              </button>
              <button
                type="button"
                onClick={() => ask('pause')}
                className="focus-ring inline-flex items-center gap-1 rounded-md border border-amber-300/20 bg-amber-300/[0.06] px-1.5 py-1 text-[8.5px] font-medium text-amber-200 transition hover:bg-amber-300/10"
              >
                <Pause className="h-2.5 w-2.5" /> Ask to pause
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex items-center gap-1 text-[8.5px] text-ink-500">
            <Crown className="h-2.5 w-2.5 text-gold" />
            You are the host — play, pause and seek for everyone.
          </div>
        )}
      </div>
    </section>
  )
}
