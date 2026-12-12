import { type CSSProperties, useEffect, useRef, useState } from 'react'
import {
  Crown,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useParty } from '../../PartyContext'
import { serverNow } from '../../lib/socket'
import { cn, formatTime } from '../../lib/utils'
import { TrackMenu } from './TrackMenu'

export function PlayerControls() {
  const {
    isHost,
    movie,
    movieReady,
    movieLoaded,
    hasStarted,
    allPeersReady,
    onlineOthers,
    readyPeers,
    peerCount,
    startLocked,
    playback,
    preload,
    videoPaused,
    videoTime,
    videoDuration,
    volume,
    hostVideoInfo,
    actions,
  } = useParty()

  const [lastVolume, setLastVolume] = useState(0.8)
  const [requestSent, setRequestSent] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const requestTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  useEffect(() => {
    return () => {
      if (requestTimer.current) clearTimeout(requestTimer.current)
    }
  }, [])

  const duration = videoDuration || Number(movie?.duration) || hostVideoInfo?.duration || 0
  const fallbackTime = playback.position + (playback.playing ? (serverNow() - playback.at) / 1000 : 0)
  const current = Math.max(0, Math.min(movieReady ? videoTime : fallbackTime, duration || Number.MAX_SAFE_INTEGER))
  const percent = duration > 0 ? (current / duration) * 100 : 0
  const cacheProgress = onlineOthers.length
    ? Math.min(
        ...onlineOthers.map((member) =>
          member.ready && member.transferId === movie?.transferId ? 1 : member.preload,
        ),
      )
    : 0
  const playDisabled = !movieLoaded || startLocked
  const peerCanAsk = !isHost && movieReady && movieLoaded
  const askAction = playback.playing ? 'pause' : 'play'

  function toggleMute() {
    if (volume > 0) {
      setLastVolume(volume)
      actions.setVolume(0)
    } else {
      actions.setVolume(lastVolume || 0.8)
    }
  }

  async function ask(action: 'play' | 'pause') {
    if (!peerCanAsk || requestSent) return
    await actions.requestPlayback(action)
    setRequestSent(true)
    if (requestTimer.current) clearTimeout(requestTimer.current)
    requestTimer.current = setTimeout(() => setRequestSent(false), 5000)
  }

  return (
    <div className="player-bar relative z-30 shrink-0 border-t border-white/[0.06] bg-ink-950/95 px-3 pb-2 pt-2 backdrop-blur-xl sm:px-4">
      <div className="flex items-center gap-2 sm:gap-2.5">
        {isHost ? (
          <button
            type="button"
            onClick={() => (hasStarted ? actions.toggleHostPlayback() : actions.startMovie())}
            disabled={playDisabled}
            title={
              startLocked
                ? `Caching to friends — ${Math.round(cacheProgress * 100)}%`
                : !movieLoaded
                  ? 'Loading the movie'
                  : hasStarted
                    ? videoPaused
                      ? 'Play for everyone (Space)'
                      : 'Pause for everyone (Space)'
                    : 'Start the movie for everyone (Space)'
            }
            className="focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-300 to-brand-600 text-white shadow-glow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 disabled:shadow-none"
          >
            {startLocked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : !movieLoaded ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : videoPaused ? (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            ) : (
              <Pause className="h-4 w-4 fill-current" />
            )}
          </button>
        ) : (
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-ink-400">
            <Lock className="h-3.5 w-3.5" />
          </div>
        )}

        {isHost && (
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => actions.skip(-10)}
              disabled={!movieLoaded || startLocked}
              title="Back 10 seconds (← 5s)"
              className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-ink-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => actions.skip(10)}
              disabled={!movieLoaded || startLocked}
              title="Forward 10 seconds (→ 5s)"
              className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-ink-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
            >
              <RotateCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void actions.syncNow()}
              disabled={!movieLoaded || !hasStarted}
              title="Re-send your current position to everyone"
              className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-ink-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        )}

        <span className="hidden w-10 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-ink-300 sm:inline">
          {formatTime(current)}
        </span>

        <input
          type="range"
          className="seek min-w-0 flex-1"
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(current, duration || 1)}
          disabled={!isHost || !movieLoaded || startLocked}
          onChange={(event) => actions.seekTo(Number(event.target.value))}
          style={{ '--progress': `${percent}%` } as CSSProperties}
          aria-label="Seek movie"
        />

        <span className="hidden w-10 shrink-0 font-mono text-[10.5px] tabular-nums text-ink-500 sm:inline">
          {formatTime(duration)}
        </span>

        <div className="group flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={toggleMute}
            className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-ink-300 transition hover:bg-white/[0.06] hover:text-white"
            title={volume > 0 ? 'Mute your audio' : 'Unmute your audio'}
          >
            {volume === 0 ? (
              <VolumeX className="h-4 w-4" />
            ) : volume < 0.5 ? (
              <Volume1 className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>
          <input
            type="range"
            className="seek seek-sm hidden w-16 lg:block"
            min={0}
            max={1}
            step={0.02}
            value={volume}
            onChange={(event) => {
              const next = Number(event.target.value)
              if (next > 0) setLastVolume(next)
              actions.setVolume(next)
            }}
            style={{ '--progress': `${volume * 100}%` } as CSSProperties}
            aria-label="Volume"
          />
        </div>

        <TrackMenu />

        <button
          type="button"
          onClick={actions.toggleFullscreen}
          className="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-300 transition hover:bg-white/[0.06] hover:text-white"
          title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        >
          {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>

      <div className="mt-1 flex min-h-[22px] items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[10px] text-ink-500">
          {isHost ? (
            <>
              <Crown className="h-3 w-3 shrink-0 text-gold" />
              <span className="truncate">
                {!movie
                  ? 'Choose a movie to unlock the room'
                  : startLocked
                    ? `Caching to friends · ${Math.round(cacheProgress * 100)}% (${readyPeers}/${peerCount} ready)`
                    : hasStarted
                      ? allPeersReady
                        ? 'Everyone follows your controls, frame for frame'
                        : 'Streaming live — the rest keeps caching in the background'
                      : peerCount === 0
                        ? 'No one else here yet — press play when you are ready'
                        : 'Everyone is cached — start when you are ready'}
              </span>
            </>
          ) : (
            <>
              <Lock className="h-3 w-3 shrink-0 text-brand-300" />
              <span className="truncate">
                {!movie
                  ? 'Waiting for the host to choose a movie'
                  : playback.playing
                    ? preload.status === 'ready'
                      ? 'Playing in sync with the host'
                      : 'Playing in sync · caching the rest in the background'
                    : hasStarted
                      ? 'Paused by the host'
                      : movieReady
                        ? preload.status === 'ready'
                          ? 'Cached and ready for showtime'
                          : `Caching · ${Math.round(preload.progress * 100)}% · waiting for the host`
                        : 'Caching the movie from the host'}
              </span>
            </>
          )}
        </div>

        {!isHost && (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void actions.syncNow()}
              disabled={!movieReady || !movieLoaded}
              title="Snap the video back to the host's position"
              className="focus-ring inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-ink-300 transition hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RefreshCw className="h-3 w-3" />
              Sync
            </button>
            <button
              type="button"
              onClick={() => ask(askAction)}
              disabled={!peerCanAsk || requestSent}
              className={cn(
                'focus-ring inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
                askAction === 'pause'
                  ? 'border-amber-300/20 bg-amber-300/[0.07] text-amber-200 hover:bg-amber-300/[0.12]'
                  : 'border-mint/20 bg-mint/[0.07] text-mint hover:bg-mint/[0.12]',
              )}
            >
              {requestSent ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : askAction === 'pause' ? (
                <Pause className="h-3 w-3" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              {requestSent ? 'Sent to host' : askAction === 'pause' ? 'Ask to pause' : 'Ask to play'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
