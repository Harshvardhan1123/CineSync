import { type CSSProperties, useRef, useState } from 'react'
import {
  CheckCircle2,
  Clapperboard,
  Crown,
  Download,
  FileVideo,
  Loader2,
  Lock,
  Play,
  Radio,
  Sparkles,
  UploadCloud,
  Users,
} from 'lucide-react'
import { useParty } from '../../PartyContext'
import { cn, formatBytes } from '../../lib/utils'
import { PlayerControls } from './PlayerControls'

function ProgressRing({ progress }: { progress: number }) {
  const radius = 46
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(1, progress))
  return (
    <div className="relative grid h-32 w-32 place-items-center">
      <div className="absolute inset-3 rounded-full bg-brand-500/10 blur-2xl" />
      <svg viewBox="0 0 120 120" className="h-32 w-32 -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="7" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          stroke="url(#ring-gradient)"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          className="transition-all duration-300"
        />
        <defs>
          <linearGradient id="ring-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#8c6bff" />
            <stop offset="100%" stopColor="#5eead4" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-2xl font-semibold text-white">{Math.round(clamped * 100)}%</span>
        <span className="text-[10px] uppercase tracking-[0.16em] text-ink-400">cached</span>
      </div>
    </div>
  )
}

function ReactionLayer() {
  const { reactions } = useParty()
  return (
    <div className="pointer-events-none absolute inset-0 z-40 overflow-hidden">
      {reactions.map((reaction) => {
        let hash = 0
        for (let i = 0; i < reaction.id.length; i += 1) hash = (hash * 31 + reaction.id.charCodeAt(i)) >>> 0
        const left = 8 + (hash % 82)
        const drift = (hash % 70) - 35
        return (
          <div
            key={reaction.id}
            className="absolute bottom-20 animate-float select-none"
            style={{ left: `${left}%`, '--drift': `${drift}px` } as CSSProperties}
          >
            <div className="flex flex-col items-center gap-1">
              <span className="text-[34px] drop-shadow-[0_6px_18px_rgba(0,0,0,0.55)]">{reaction.emoji}</span>
              <span className="rounded-full border border-white/10 bg-black/60 px-2 py-0.5 text-[9px] font-medium text-white/80 backdrop-blur">
                {reaction.name}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function EmptyStage() {
  const { isHost, room, actions } = useParty()
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)

  async function handleFile(file: File | undefined) {
    if (!file) return
    setLoading(true)
    try {
      await actions.selectMovie(file)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className={cn(
        'relative flex h-full min-h-[330px] flex-col items-center justify-center overflow-hidden px-6 text-center',
        dragging && 'ring-2 ring-inset ring-brand-400/70',
      )}
      onDragOver={(event) => {
        if (!isHost) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        if (!isHost) return
        event.preventDefault()
        setDragging(false)
        void handleFile(event.dataTransfer.files?.[0])
      }}
    >
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-1/2 h-[360px] w-[640px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-600/15 blur-[80px]" />
        <div className="absolute inset-0 bg-stage-grid opacity-30 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
      </div>

      <div className="relative z-10 max-w-lg">
        <div className="mx-auto grid h-20 w-20 place-items-center rounded-[26px] border border-white/10 bg-gradient-to-br from-white/10 to-white/[0.02] shadow-glow-sm">
          {isHost ? (
            <Clapperboard className="h-9 w-9 text-brand-200" />
          ) : (
            <FileVideo className="h-9 w-9 text-brand-200" />
          )}
        </div>

        <h2 className="mt-6 font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          {isHost ? 'What are we watching tonight?' : 'Waiting for the host to pick a movie'}
        </h2>
        <p className="mx-auto mt-2.5 max-w-md text-[13px] leading-relaxed text-ink-400">
          {isHost
            ? 'Choose a movie from this device. It never uploads to a server — it streams directly to everyone in the room in original quality.'
            : 'The movie will cache on your device before showtime, so playback stays smooth and HD. Grab some popcorn.'}
        </p>

        {isHost ? (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.m4v,.mov,.mkv"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                void handleFile(file)
              }}
            />
            <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={loading}
                className="focus-ring inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-brand-400 to-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-glow-sm transition hover:brightness-110 disabled:opacity-60"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                {loading ? 'Reading movie…' : 'Choose movie from device'}
              </button>
              <span className="text-[11px] text-ink-500">or drop the file here</span>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[10.5px] text-ink-500">
              <span>MP4 (H.264) · WebM · MOV</span>
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3 w-3 text-mint" /> Stays on your device
              </span>
            </div>
          </>
        ) : (
          <div className="mt-7 flex flex-col items-center gap-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-xs text-ink-300">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-brand-300" />
              Room {room?.code}
            </div>
            <button
              type="button"
              onClick={actions.copyInviteLink}
              className="focus-ring inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5 text-xs font-medium text-white transition hover:bg-white/[0.09]"
            >
              <Sparkles className="h-3.5 w-3.5 text-brand-300" />
              Invite someone with the room link
            </button>
          </div>
        )}
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-4 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-brand-400/60 bg-brand-500/10 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 text-brand-100">
            <Download className="h-8 w-8" />
            <span className="text-sm font-semibold">Drop the movie to load it</span>
          </div>
        </div>
      )}
    </div>
  )
}

function HostCachingOverlay() {
  const { movie, onlineOthers, readyPeers, peerCount, allPeersReady } = useParty()
  if (!movie || peerCount === 0 || allPeersReady) return null

  const progresses = onlineOthers.map((member) =>
    member.ready && member.transferId === movie.transferId
      ? 1
      : Math.max(0, Math.min(1, member.preload)),
  )
  const slowest = progresses.length ? Math.min(...progresses) : 0

  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-gradient-to-b from-ink-950/75 via-ink-950/92 to-ink-950 px-6 text-center">
      <div className="pointer-events-none absolute inset-0 bg-radial-fade" />
      <div className="relative flex w-full max-w-md flex-col items-center">
        <ProgressRing progress={slowest} />
        <h3 className="mt-4 font-display text-xl font-semibold text-white">Caching the movie to friends</h3>
        <p className="mt-1.5 max-w-sm text-[12.5px] leading-relaxed text-ink-400">
          Playback unlocks automatically when everyone has the full movie cached. Keep this tab open — the file
          streams peer-to-peer and never touches a server.
        </p>

        <div className="mt-3 flex items-center gap-3 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-[11px] text-ink-300">
          <span>
            {readyPeers} of {peerCount} ready
          </span>
          <span className="h-3 w-px bg-white/10" />
          <span>{formatBytes(movie.size)} total</span>
        </div>

        <div className="mt-4 w-full space-y-2 rounded-2xl border border-white/10 bg-ink-900/70 p-3.5 text-left backdrop-blur">
          {onlineOthers.map((member) => {
            const ready = member.ready && member.transferId === movie.transferId
            const progress = ready ? 1 : Math.max(0, Math.min(1, member.preload))
            return (
              <div key={member.key} className="flex items-center gap-2.5">
                <span className="w-20 shrink-0 truncate text-[11px] text-ink-300">{member.name}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      ready ? 'bg-mint' : 'bg-gradient-to-r from-brand-400 to-brand-300',
                    )}
                    style={{ width: `${Math.max(2, progress * 100)}%` }}
                  />
                </div>
                <span
                  className={cn(
                    'w-11 text-right text-[10px] tabular-nums',
                    ready ? 'text-mint' : 'text-ink-400',
                  )}
                >
                  {ready ? 'Ready' : `${Math.round(progress * 100)}%`}
                </span>
              </div>
            )
          })}
        </div>

        <p className="mt-3 max-w-xs truncate text-[11px] text-ink-500">{movie.name}</p>
      </div>
    </div>
  )
}

function PeerCachingOverlay() {
  const { movie, preload, isHost } = useParty()
  if (!movie || isHost) return null
  const progress = preload.total > 0 ? preload.progress : 0
  const waiting = preload.status === 'waiting' || preload.status === 'idle'

  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-gradient-to-b from-ink-950/70 via-ink-950/90 to-ink-950 px-6 text-center">
      <div className="pointer-events-none absolute inset-0 bg-radial-fade" />
      <div className="relative flex flex-col items-center">
        <ProgressRing progress={progress} />
        <h3 className="mt-4 font-display text-xl font-semibold text-white">
          {waiting ? 'Connecting to the host’s cache…' : 'Caching the movie'}
        </h3>
        <p className="mt-1.5 max-w-sm text-[12.5px] leading-relaxed text-ink-400">
          {waiting
            ? 'The host is opening a direct peer-to-peer channel. This can take a moment.'
            : 'The room starts together once everyone has the full movie cached. Keep this tab open — the rest continues in the background.'}
        </p>
        {preload.total > 0 && (
          <div className="mt-4 flex items-center gap-3 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-[11px] text-ink-300">
            <span className="inline-flex items-center gap-1.5">
              <Download className="h-3.5 w-3.5 text-brand-300" />
              {formatBytes(preload.received)} / {formatBytes(preload.total)}
            </span>
            <span className="h-3 w-px bg-white/10" />
            <span>{formatBytes(preload.speed)}/s</span>
          </div>
        )}
        <p className="mt-3 max-w-xs truncate text-[11px] text-ink-500">{movie.name}</p>
      </div>
    </div>
  )
}

function GestureOverlay() {
  const { needsGesture, actions, peerCount } = useParty()
  if (!needsGesture) return null
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-ink-950/80 p-6 backdrop-blur-sm">
      <div className="max-w-sm text-center">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-brand-400/30 bg-brand-500/15 text-brand-100">
          <Play className="h-7 w-7 fill-current" />
        </div>
        <h3 className="mt-4 font-display text-xl font-semibold text-white">Tap to join playback</h3>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-400">
          Your browser needs one tap before it can play synchronized audio. {peerCount > 0 ? 'The room is already watching.' : ''}
        </p>
        <button
          type="button"
          onClick={actions.resumePeerPlayback}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-brand-400 to-brand-600 px-5 py-2.5 text-sm font-semibold text-white shadow-glow-sm transition hover:brightness-110"
        >
          <Play className="h-4 w-4 fill-current" />
          Join the room audio
        </button>
      </div>
    </div>
  )
}

export function MovieStage() {
  const {
    isHost,
    movie,
    hostMovieUrl,
    peerMovieUrl,
    trackMovieUrl,
    movieLoaded,
    hasStarted,
    playback,
    needsGesture,
    stageRef,
    videoRef,
    allPeersReady,
    onlineOthers,
    preload,
    peerCount,
    actions,
  } = useParty()
  const inputRef = useRef<HTMLInputElement>(null)
  const [changing, setChanging] = useState(false)

  const source = trackMovieUrl ?? hostMovieUrl ?? peerMovieUrl
  const minPeerProgress = onlineOthers.length
    ? Math.min(
        ...onlineOthers.map((member) =>
          member.ready && member.transferId === movie?.transferId ? 1 : member.preload,
        ),
      )
    : 1
  const quality = movie?.height
    ? movie.height >= 2000
      ? '4K'
      : movie.height >= 1000
        ? '1080p'
        : movie.height >= 700
          ? '720p'
          : `${movie.height}p`
    : 'HD'
  const waitingForPeers = isHost && !hasStarted && peerCount > 0
  const hostReadyToStart = isHost && !hasStarted && movieLoaded && (allPeersReady || peerCount === 0)
  const peerWaiting = !isHost && movieLoaded && !hasStarted
  const pausedByHost = !isHost && hasStarted && !playback.playing && movieLoaded

  async function handleFile(file: File | undefined) {
    if (!file) return
    setChanging(true)
    try {
      await actions.selectMovie(file)
    } finally {
      setChanging(false)
    }
  }

  return (
    <section
      ref={stageRef}
      className="stage-shell screen-shine relative flex h-[48vh] min-h-[330px] shrink-0 flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-ink-900/70 shadow-panel lg:h-auto lg:min-h-0 lg:flex-1"
    >
      <ReactionLayer />

      <div className="stage-screen relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-2xl bg-black">
        <div className="relative min-h-0 flex-1">
          {!movie && <EmptyStage />}

          {movie && source && (
            <video
              ref={videoRef}
              src={source}
              playsInline
              preload="auto"
              className="absolute inset-0 h-full w-full bg-black object-contain"
              onClick={() => {
                if (needsGesture) void actions.resumePeerPlayback()
              }}
            />
          )}

          {movie && !source && isHost && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center px-6 text-center">
              <FileVideo className="h-10 w-10 text-brand-300" />
              <h3 className="mt-4 font-display text-xl font-semibold text-white">Re-select the movie file</h3>
              <p className="mt-1.5 max-w-sm text-[12.5px] text-ink-400">
                The browser released your local file after a reload. Pick it again to resume seeding the room.
              </p>
              <input
                ref={inputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.m4v,.mov,.mkv"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  void handleFile(file)
                }}
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-xs font-semibold text-white"
              >
                <UploadCloud className="h-4 w-4" /> Choose file
              </button>
            </div>
          )}

          {movie && !source && !isHost && <PeerCachingOverlay />}

          {movie && source && !movieLoaded && !isHost && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-ink-950/50 px-4 backdrop-blur-[2px]">
              <div className="flex w-full max-w-[260px] flex-col gap-2 rounded-xl border border-white/10 bg-ink-900/85 px-4 py-3 shadow-panel backdrop-blur">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-ink-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-300" />
                    {preload.total > 0 ? 'Caching' : 'Connecting to the host'}
                  </span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-white">
                    {Math.round((preload.total > 0 ? preload.progress : 0) * 100)}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-brand-400 to-brand-300 transition-all duration-300"
                    style={{
                      width: `${Math.max(2, (preload.total > 0 ? preload.progress : 0) * 100)}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 text-[10.5px] text-ink-400">
                  <span className="font-mono tabular-nums">
                    {preload.total > 0
                      ? `${formatBytes(preload.received)} / ${formatBytes(preload.total)}`
                      : 'Waiting for the host'}
                  </span>
                  <span className="font-mono tabular-nums text-brand-200">{formatBytes(preload.speed)}/s</span>
                </div>
              </div>
            </div>
          )}

          {movie && (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-3 bg-gradient-to-b from-black/85 via-black/35 to-transparent p-3 sm:p-4">
              <div className="pointer-events-auto min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-black/45 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/90 backdrop-blur">
                    {isHost ? <Crown className="h-3 w-3 text-gold" /> : <Radio className="h-3 w-3 text-mint" />}
                    {isHost ? 'You are hosting' : 'Host controls playback'}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/45 px-2 py-1 text-[10px] font-medium text-white/80 backdrop-blur">
                    {quality} · Original
                  </span>
                </div>
                <p className="mt-1.5 max-w-[42vw] truncate text-[13px] font-medium text-white/90 drop-shadow lg:max-w-[420px]">
                  {movie.name}
                </p>
              </div>

              {isHost && (
                <div className="pointer-events-auto flex items-center gap-1.5">
                  <input
                    ref={inputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.m4v,.mov,.mkv"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      void handleFile(file)
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    disabled={changing}
                    className="focus-ring inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[10.5px] font-medium text-white/80 backdrop-blur transition hover:bg-black/65 hover:text-white disabled:opacity-50"
                  >
                    {changing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Clapperboard className="h-3 w-3" />}
                    Change
                  </button>
                </div>
              )}
            </div>
          )}

          {waitingForPeers && <HostCachingOverlay />}

          {hostReadyToStart && peerCount === 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center">
              <div className="rounded-full border border-white/10 bg-black/55 px-3.5 py-1.5 text-[11px] text-ink-200 backdrop-blur">
                Press play to start the room
              </div>
            </div>
          )}

          {peerWaiting && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-mint/20 bg-ink-950/70 px-3.5 py-1.5 text-[11px] text-mint backdrop-blur">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {preload.status === 'ready'
                  ? 'Cached in original quality · waiting for the host'
                  : preload.total > 0
                    ? `Caching · ${Math.round(preload.progress * 100)}% · waiting for the host`
                    : 'Ready to stream · waiting for the host'}
              </div>
            </div>
          )}

          {pausedByHost && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-ink-950/70 px-3.5 py-1.5 text-[11px] text-ink-200 backdrop-blur">
                <span className="h-2 w-2 rounded-full bg-gold" />
                Paused by the host
              </div>
            </div>
          )}

          {!isHost && preload.status === 'downloading' && preload.total > 0 && (
            <div className="pointer-events-none absolute right-3 top-16 z-20 hidden items-center gap-2 rounded-full border border-white/10 bg-black/50 px-3 py-1.5 text-[10px] text-ink-200 backdrop-blur sm:flex">
              <Download className="h-3 w-3 text-brand-300" />
              {Math.round(preload.progress * 100)}% · {formatBytes(preload.speed)}/s
            </div>
          )}

          {isHost && hasStarted && !allPeersReady && peerCount > 0 && (
            <div className="pointer-events-none absolute right-3 top-16 z-20 hidden items-center gap-2 rounded-full border border-white/10 bg-black/50 px-3 py-1.5 text-[10px] text-ink-200 backdrop-blur sm:flex">
              <Download className="h-3 w-3 text-brand-300" />
              Caching to friends · {Math.round(minPeerProgress * 100)}%
            </div>
          )}

          {!movie && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2">
              <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/30 px-3 py-1.5 text-[10px] text-ink-400 backdrop-blur">
                <Users className="h-3 w-3" />
                Up to 8 friends · camera, chat and reactions included
              </div>
            </div>
          )}

          <GestureOverlay />
        </div>

        <PlayerControls />
      </div>
    </section>
  )
}
