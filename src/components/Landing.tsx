import { type FormEvent, useMemo, useState } from 'react'
import {
  ArrowRight,
  Check,
  Clapperboard,
  Crown,
  Download,
  Film,
  Headphones,
  Loader2,
  LockKeyhole,
  MessageSquareText,
  MonitorPlay,
  Radio,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
  WifiOff,
} from 'lucide-react'
import { Brand } from './Brand'
import { LandingSlideshow } from './LandingSlideshow'
import { useParty } from '../PartyContext'
import { cn, getRoomFromUrl, sanitizeCode } from '../lib/utils'

type Mode = 'create' | 'join'

const FEATURES = [
  {
    icon: Crown,
    title: 'Host-led playback',
    body: 'Only the host can play, pause, or seek. Everyone else sees the exact same frame.',
  },
  {
    icon: Download,
    title: 'Preloaded in original quality',
    body: 'Friends cache the movie over WebRTC before showtime. No uploads, no re-encoding, no buffering.',
  },
  {
    icon: Video,
    title: 'Call, chat, react',
    body: 'A video call, room chat, floating reactions, and pause requests — all beside the movie.',
  },
]

const STEPS = [
  {
    number: '01',
    title: 'Open a room',
    body: 'Pick a name, create a party, and send the 6-character code or invite link to your friends.',
  },
  {
    number: '02',
    title: 'Choose the movie',
    body: 'The host selects a file from their own device. It stays local and streams directly peer-to-peer.',
  },
  {
    number: '03',
    title: 'Let it cache',
    body: 'Everyone downloads the original file into their cache while the room fills up. The timer is on the host.',
  },
  {
    number: '04',
    title: 'Press play together',
    body: 'When friends are ready, the host starts the movie. Playback stays locked frame-accurate from there.',
  },
]

export function Landing() {
  const party = useParty()
  const initialCode = useMemo(() => getRoomFromUrl(), [])
  const [mode, setMode] = useState<Mode>(initialCode ? 'join' : 'create')
  const [name, setName] = useState('')
  const [code, setCode] = useState(initialCode)
  const [submitting, setSubmitting] = useState(false)

  const busy = submitting || party.joining
  const canSubmit = name.trim().length > 0 && (mode === 'create' || code.length === 6)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit || busy) return
    setSubmitting(true)
    try {
      if (mode === 'create') await party.actions.createRoom(name)
      else await party.actions.joinRoom(code, name)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-ink-950 text-ink-100">
      {/* Ambient background */}
      <div className="pointer-events-none absolute inset-0">
        <LandingSlideshow />
        <div className="absolute -left-48 -top-48 h-[560px] w-[560px] rounded-full bg-brand-600/25 blur-[130px]" />
        <div className="absolute -right-24 top-1/4 h-[460px] w-[460px] rounded-full bg-cyan-500/10 blur-[130px]" />
        <div className="absolute bottom-0 left-1/3 h-[360px] w-[700px] -translate-x-1/2 rounded-full bg-brand-900/30 blur-[120px]" />
        <div className="absolute inset-0 bg-stage-grid opacity-30 [mask-image:radial-gradient(ellipse_at_50%_35%,black,transparent_72%)]" />
        <div className="grain opacity-[0.07]" />
      </div>

      <header className="relative z-10 mx-auto flex max-w-7xl items-center justify-between px-5 py-6 sm:px-8">
        <Brand />
        <div className="hidden items-center gap-4 text-xs text-ink-300 sm:flex">
          <span className="inline-flex items-center gap-1.5">
            <LockKeyhole className="h-3.5 w-3.5 text-mint" />
            No movie uploads
          </span>
          <span className="h-3 w-px bg-white/10" />
          <span className="inline-flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5 text-brand-300" />
            Peer-to-peer streaming
          </span>
        </div>
      </header>

      <main className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-5 pb-16 pt-4 sm:px-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-16 lg:pb-24 lg:pt-10">
        <section className="max-w-xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-brand-400/25 bg-brand-500/10 px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.16em] text-brand-200">
            <Sparkles className="h-3.5 w-3.5 text-brand-300" />
            The watch party that stays in sync
          </div>

          <h1 className="mt-6 font-display text-[48px] font-bold leading-[0.96] tracking-[-0.03em] text-white sm:text-6xl lg:text-[72px]">
            Movie night,
            <br />
            <span className="text-gradient">in sync.</span>
          </h1>

          <p className="mt-6 max-w-lg text-[15px] leading-relaxed text-ink-300 sm:text-base">
            Open a room, play a movie from your own hard drive, and watch it with friends — together on a
            video call, with the host in control and every screen on the same frame.
          </p>

          <div className="mt-8 space-y-3">
            {FEATURES.map((feature, index) => {
              const Icon = feature.icon
              return (
                <div
                  key={feature.title}
                  className="group flex animate-fade-up items-start gap-4 rounded-2xl border border-white/[0.06] bg-white/[0.025] p-4 transition hover:border-white/[0.12] hover:bg-white/[0.045]"
                  style={{ animationDelay: `${index * 70 + 80}ms` }}
                >
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-gradient-to-br from-white/10 to-white/[0.02] text-brand-200 transition group-hover:border-brand-400/30 group-hover:text-brand-100">
                    <Icon className="h-[18px] w-[18px]" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-white">{feature.title}</h2>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-ink-400">{feature.body}</p>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-medium tracking-wide text-ink-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-mint" /> Original quality, no re-encoding
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Headphones className="h-3.5 w-3.5 text-gold" /> Headphones recommended
            </span>
          </div>
        </section>

        <section className="mx-auto w-full max-w-[470px] lg:mx-0 lg:justify-self-end">
          <div className="relative animate-scale-in overflow-hidden rounded-[26px] border border-white/10 bg-ink-850/85 p-1 shadow-panel backdrop-blur-2xl">
            <div className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-brand-500/20 blur-3xl" />
            <div className="relative rounded-[22px] border border-white/[0.05] bg-gradient-to-b from-white/[0.035] to-transparent p-6 sm:p-7">
              <div className="mb-6 flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-xl font-semibold tracking-tight text-white">
                    Start your screening
                  </h2>
                  <p className="mt-1 text-[13px] text-ink-400">
                    A room, a movie, and the people you want beside you.
                  </p>
                </div>
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-brand-400/25 bg-brand-500/15 text-brand-200">
                  <Clapperboard className="h-5 w-5" />
                </div>
              </div>

              {initialCode && (
                <div className="mb-5 flex items-center gap-2 rounded-xl border border-mint/20 bg-mint/[0.06] px-3 py-2.5 text-xs text-mint">
                  <Check className="h-3.5 w-3.5" />
                  You were invited to room <span className="font-mono font-semibold tracking-widest">{initialCode}</span>
                </div>
              )}

              <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.06] bg-black/25 p-1">
                {(['create', 'join'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setMode(value)}
                    className={cn(
                      'focus-ring rounded-lg px-3 py-2 text-[13px] font-medium transition',
                      mode === value
                        ? 'bg-white/[0.09] text-white shadow-sm'
                        : 'text-ink-400 hover:text-ink-200',
                    )}
                  >
                    {value === 'create' ? 'Create a room' : 'Join a room'}
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <label className="block">
                  <span className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.13em] text-ink-400">
                    <Users className="h-3 w-3" /> Your name
                  </span>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value.slice(0, 24))}
                    placeholder="e.g. Harsh"
                    autoComplete="nickname"
                    className="focus-ring w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-white placeholder:text-ink-500 transition focus:border-brand-400/60"
                  />
                </label>

                {mode === 'join' && (
                  <label className="block animate-fade-in">
                    <span className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.13em] text-ink-400">
                      <MonitorPlay className="h-3 w-3" /> Room code
                    </span>
                    <input
                      value={code}
                      onChange={(event) => setCode(sanitizeCode(event.target.value))}
                      placeholder="ABC123"
                      inputMode="text"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      maxLength={6}
                      className="focus-ring w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 font-mono text-lg font-semibold tracking-[0.32em] text-white uppercase placeholder:tracking-[0.32em] placeholder:text-ink-600 transition focus:border-brand-400/60"
                    />
                  </label>
                )}

                <button
                  type="submit"
                  disabled={!canSubmit || busy}
                  className="group flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-400 via-brand-500 to-brand-600 px-4 py-3.5 text-sm font-semibold text-white shadow-glow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                >
                  {busy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Opening the room…
                    </>
                  ) : (
                    <>
                      {mode === 'create' ? 'Create the party' : 'Join the party'}
                      <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                    </>
                  )}
                </button>
              </form>

              <div className="mt-5 rounded-xl border border-white/[0.06] bg-black/20 p-3">
                <p className="flex items-start gap-2 text-[11.5px] leading-relaxed text-ink-400">
                  <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint" />
                  Your movie file never touches our servers. Friends receive the original file directly from
                  the host over an encrypted WebRTC channel.
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between text-[11px] text-ink-500">
                <span>Camera & mic permission comes next</span>
                <span className="inline-flex items-center gap-1.5">
                  {party.connection === 'online' ? (
                    <>
                      <span className="h-1.5 w-1.5 rounded-full bg-mint" /> Server live
                    </>
                  ) : (
                    <>
                      <WifiOff className="h-3 w-3 text-gold" /> {party.connection === 'connecting' ? 'Connecting…' : 'Offline'}
                    </>
                  )}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-center gap-2 text-[11px] text-ink-500">
            <Film className="h-3.5 w-3.5" />
            Works best in Chrome or Edge · MP4 (H.264) / WebM
          </div>
        </section>
      </main>

      <section className="relative z-10 border-t border-white/[0.06] bg-white/[0.012]">
        <div className="mx-auto max-w-7xl px-5 py-12 sm:px-8 lg:py-14">
          <div className="mb-8 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-300">
                How it works
              </p>
              <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Four steps to showtime.
              </h2>
            </div>
            <p className="max-w-sm text-[13px] leading-relaxed text-ink-400">
              The preload gate is the secret: nobody starts watching until the room has the movie cached,
              so the picture stays smooth and HD for everyone.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step) => (
              <div
                key={step.number}
                className="group rounded-2xl border border-white/[0.06] bg-ink-900/55 p-5 transition hover:border-brand-400/20 hover:bg-ink-850/70"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-brand-300">{step.number}</span>
                  <MessageSquareText className="h-4 w-4 text-ink-600 transition group-hover:text-brand-300" />
                </div>
                <h3 className="mt-5 text-sm font-semibold text-white">{step.title}</h3>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-400">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="relative z-10 mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-5 py-6 text-[11px] text-ink-500 sm:flex-row sm:px-8">
        <div className="flex items-center gap-2">
          <Brand compact showDot={false} />
          <span>Movie night, in sync.</span>
        </div>
        <span className="inline-flex items-center gap-1.5">
          <Radio className="h-3 w-3" /> P2P playback · end-to-end encrypted media
        </span>
      </footer>
    </div>
  )
}
