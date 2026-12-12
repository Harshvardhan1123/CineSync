import { useEffect, useRef } from 'react'
import {
  Check,
  Crown,
  Download,
  Link2,
  Loader2,
  Mic,
  MicOff,
  ShieldCheck,
  Users,
  Video as VideoIcon,
  VideoOff,
} from 'lucide-react'
import { useParty } from '../../PartyContext'
import { avatarGradient, cn, initials } from '../../lib/utils'

function StreamVideo({
  stream,
  muted = false,
  mirror = false,
}: {
  stream: MediaStream
  muted?: boolean
  mirror?: boolean
}) {
  const ref = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (video.srcObject !== stream) video.srcObject = stream
    const attempt = video.play()
    if (attempt) attempt.catch(() => undefined)
  }, [stream])

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={cn('h-full w-full object-cover', mirror && '-scale-x-100')}
    />
  )
}

function Avatar({ name, memberKey, small = false }: { name: string; memberKey: string; small?: boolean }) {
  return (
    <div
      className={cn(
        'absolute inset-0 grid place-items-center bg-gradient-to-br',
        avatarGradient(memberKey),
      )}
    >
      <div className="absolute inset-0 bg-ink-950/45" />
      <span
        className={cn(
          'relative grid place-items-center rounded-full border border-white/20 bg-black/20 font-display font-semibold text-white/95 backdrop-blur-sm',
          small ? 'h-7 w-7 text-[10px]' : 'h-10 w-10 text-sm',
        )}
      >
        {initials(name)}
      </span>
    </div>
  )
}

function LocalTile() {
  const { localStream, camOn, micOn, self, isHost } = useParty()
  if (!self) return null

  return (
    <div className="absolute bottom-2 right-2 z-10 w-[86px] overflow-hidden rounded-lg border border-brand-400/40 bg-ink-900 shadow-[0_8px_30px_rgba(0,0,0,0.55)] ring-1 ring-black/40 sm:w-[96px]">
      <div className="relative aspect-video overflow-hidden bg-ink-800">
        {localStream && camOn ? (
          <StreamVideo stream={localStream} muted mirror />
        ) : (
          <Avatar name={self.name} memberKey={self.key} small />
        )}
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/85 to-transparent px-1.5 pb-0.5 pt-2">
          <span className="min-w-0 flex-1 truncate text-[8.5px] font-medium text-white/90">You</span>
          {isHost && <Crown className="h-2.5 w-2.5 shrink-0 text-gold" />}
          {micOn ? (
            <Mic className="h-2.5 w-2.5 shrink-0 text-mint" />
          ) : (
            <MicOff className="h-2.5 w-2.5 shrink-0 text-rose-300" />
          )}
        </div>
      </div>
    </div>
  )
}

function ParticipantTile({ memberKey }: { memberKey: string }) {
  const { members, remoteStreams, peerStates, movie } = useParty()
  const member = members.find((m) => m.key === memberKey)
  if (!member) return null
  const stream = remoteStreams[member.key]
  const showVideo = Boolean(stream && member.camOn)
  const state = peerStates[member.key]

  return (
    <div
      data-member-key={member.key}
      data-cam={member.camOn ? '1' : '0'}
      data-stream={stream ? '1' : '0'}
      className={cn(
        'group relative aspect-video overflow-hidden rounded-xl border bg-ink-800 transition',
        member.online ? 'border-white/[0.08]' : 'border-white/[0.04] opacity-60',
        state === 'connected' && 'border-white/[0.12]',
      )}
    >
      <div className="absolute inset-0">
        {showVideo && stream ? <StreamVideo stream={stream} /> : <Avatar name={member.name} memberKey={member.key} />}
      </div>

      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25" />

      {state === 'connecting' && member.online && (
        <div className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-black/55">
          <Loader2 className="h-3 w-3 animate-spin text-brand-200" />
        </div>
      )}
      {state === 'failed' && (
        <div className="absolute right-1.5 top-1.5 rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[8px] font-medium text-rose-200">
          reconnecting
        </div>
      )}

      {movie && !member.isHost && member.online && (
        <div
          className={cn(
            'absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[8.5px] font-medium backdrop-blur',
            member.ready
              ? 'border-mint/25 bg-mint/15 text-mint'
              : 'border-white/10 bg-black/50 text-white/70',
          )}
        >
          {member.ready ? <Check className="h-2.5 w-2.5" /> : <Download className="h-2.5 w-2.5" />}
          {member.ready ? 'Cached' : `${Math.round(member.preload * 100)}%`}
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 flex items-end gap-1.5 px-2 pb-1.5 pt-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-[10.5px] font-semibold text-white/95">{member.name}</span>
            {member.isHost && <Crown className="h-3 w-3 shrink-0 text-gold" />}
          </div>
          {!member.online && <span className="text-[8.5px] text-amber-200/80">Reconnecting…</span>}
        </div>
        <span
          className={cn(
            'grid h-4 w-4 shrink-0 place-items-center rounded-full',
            member.micOn ? 'bg-black/45 text-mint' : 'bg-rose-500/25 text-rose-200',
          )}
        >
          {member.micOn ? <Mic className="h-2.5 w-2.5" /> : <MicOff className="h-2.5 w-2.5" />}
        </span>
      </div>
    </div>
  )
}

function EmptyCall() {
  const { otherMembers, room, isHost, actions } = useParty()
  const reconnecting = otherMembers.some((m) => !m.online)
  return (
    <div className="relative flex min-h-[104px] flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-4 py-5 text-center">
      <div className="flex -space-x-2">
        <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-ink-900 bg-gradient-to-br from-violet-500 to-indigo-600 text-[9px] font-semibold text-white">
          Y
        </span>
        <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-ink-900 bg-gradient-to-br from-cyan-400 to-blue-600 text-[9px] font-semibold text-white">
          +
        </span>
        <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-dashed border-white/20 bg-ink-800 text-ink-400">
          <Users className="h-3.5 w-3.5" />
        </span>
      </div>
      <p className="mt-2.5 text-[11.5px] font-medium text-ink-200">
        {reconnecting ? 'Waiting for the room to reconnect' : 'It’s quiet in here'}
      </p>
      <p className="mt-0.5 text-[10px] text-ink-500">
        {isHost ? 'Share the code to bring your people in.' : 'The host is waiting for the room.'}
      </p>
      {room && (
        <button
          type="button"
          onClick={actions.copyInviteLink}
          className="focus-ring mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[9.5px] font-medium text-ink-200 transition hover:bg-white/[0.08]"
        >
          <Link2 className="h-3 w-3 text-brand-300" />
          Copy invite · {room.code}
        </button>
      )}
    </div>
  )
}

export function VideoCallPanel({ expanded = false }: { expanded?: boolean }) {
  const {
    otherMembers,
    onlineOthers,
    members,
    micOn,
    camOn,
    mediaError,
    connection,
    isHost,
    actions,
  } = useParty()

  const allOnline = members.filter((m) => m.online).length
  const remotes = otherMembers

  return (
    <section
      className={cn(
        'glass flex shrink-0 flex-col rounded-2xl p-3',
        // When the chat is minimized the panel border stretches to the bottom
        // of the column, but the call tiles below keep their fixed 16:9 size.
        expanded && 'lg:min-h-0 lg:flex-1',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-brand-200">
            <VideoIcon className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[12.5px] font-semibold leading-tight text-white">Party call</h2>
            <p className="text-[9.5px] text-ink-500">
              {onlineOthers.length === 0 ? 'Just you for now' : `${allOnline} in the room`}
            </p>
          </div>
        </div>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[8.5px] font-medium',
            connection === 'online'
              ? 'border-mint/20 bg-mint/[0.06] text-mint'
              : 'border-gold/25 bg-gold/[0.07] text-gold',
          )}
        >
          <span
            className={cn(
              'live-dot h-1 w-1 rounded-full',
              connection === 'online' ? 'bg-mint' : 'bg-gold',
            )}
          />
          {connection === 'online' ? 'P2P HD' : 'Reconnecting'}
        </span>
      </div>

      <div className={cn('relative mt-2.5 flex min-h-0 flex-col', expanded && 'lg:flex-1')}>
        {remotes.length === 0 ? (
          <EmptyCall />
        ) : (
          // Tiles stay at their natural 16:9 size with no height cap; the grid
          // fills the panel and scrolls only if the tiles no longer fit.
          <div className="grid min-h-0 grid-cols-1 gap-1.5 overflow-y-auto pr-1">
            {remotes.map((member) => (
              <ParticipantTile key={member.key} memberKey={member.key} />
            ))}
          </div>
        )}
        <LocalTile />
      </div>

      <div className="mt-3 flex items-center gap-1.5">
        <button
          type="button"
          onClick={actions.toggleMic}
          aria-pressed={micOn}
          title={micOn ? 'Mute microphone' : 'Unmute microphone'}
          className={cn(
            'focus-ring grid h-8 w-8 place-items-center rounded-lg border transition',
            micOn
              ? 'border-white/10 bg-white/[0.07] text-white hover:bg-white/[0.11]'
              : 'border-rose-400/25 bg-rose-500/10 text-rose-200 hover:bg-rose-500/15',
          )}
        >
          {micOn ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={actions.toggleCam}
          aria-pressed={camOn}
          title={camOn ? 'Turn camera off' : 'Turn camera on'}
          className={cn(
            'focus-ring grid h-8 w-8 place-items-center rounded-lg border transition',
            camOn
              ? 'border-white/10 bg-white/[0.07] text-white hover:bg-white/[0.11]'
              : 'border-rose-400/25 bg-rose-500/10 text-rose-200 hover:bg-rose-500/15',
          )}
        >
          {camOn ? <VideoIcon className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
        </button>

        <span className="mx-0.5 h-4 w-px bg-white/10" />

        <button
          type="button"
          onClick={actions.copyInviteLink}
          className="focus-ring inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10px] font-medium text-ink-300 transition hover:bg-white/[0.06] hover:text-white"
        >
          <Link2 className="h-3.5 w-3.5" />
          Invite
        </button>

        <span className="ml-auto inline-flex items-center gap-1 text-[8.5px] font-medium uppercase tracking-[0.12em] text-ink-500">
          <ShieldCheck className="h-3 w-3 text-mint" />
          {isHost ? 'Host' : 'Member'}
        </span>
      </div>

      {mediaError && (
        <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-300/15 bg-amber-300/[0.05] px-2.5 py-2">
          <p className="flex-1 text-[9.5px] leading-relaxed text-amber-100/80">{mediaError}</p>
          <button
            type="button"
            onClick={actions.initMedia}
            className="shrink-0 rounded border border-amber-300/20 px-1.5 py-0.5 text-[9px] font-medium text-amber-100 transition hover:bg-amber-300/10"
          >
            Retry
          </button>
        </div>
      )}
    </section>
  )
}
