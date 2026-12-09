import { type ChangeEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Captions, Check, Music2, Upload } from 'lucide-react'
import { useParty } from '../../PartyContext'
import { cn } from '../../lib/utils'

interface TrackOption {
  index: number
  label: string
  language: string
}

interface AudioTrackLike {
  label: string
  language: string
  enabled: boolean
}

interface AudioTrackListLike {
  length: number
  [index: number]: AudioTrackLike
}

type VideoWithAudioTracks = HTMLVideoElement & { audioTracks?: AudioTrackListLike }

function getAudioTracks(video: HTMLVideoElement | null): AudioTrackListLike | null {
  if (!video) return null
  const list = (video as VideoWithAudioTracks).audioTracks
  return list && list.length > 0 ? list : null
}

function textTrackLabel(track: TextTrack, index: number): string {
  const label = (track.label || '').trim()
  const language = (track.language || '').trim()
  if (label && language && label.toLowerCase() !== language.toLowerCase()) return `${label} · ${language}`
  return label || language || `Track ${index + 1}`
}

function audioTrackLabel(track: AudioTrackLike, index: number): string {
  const label = (track.label || '').trim()
  const language = (track.language || '').trim()
  if (label && language && label.toLowerCase() !== language.toLowerCase()) return `${label} · ${language}`
  return label || language || `Audio ${index + 1}`
}

/** Convert a SubRip subtitle file into WebVTT so the browser can display it. */
function srtToVtt(input: string): string {
  const body = input
    .replace(/\r+/g, '')
    .replace(/^\uFEFF/, '')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .trim()
  return `WEBVTT\n\n${body}\n`
}

export function TrackMenu() {
  const { videoRef, movie, movieReady } = useParty()
  const [open, setOpen] = useState(false)
  const [subtitles, setSubtitles] = useState<TrackOption[]>([])
  const [audios, setAudios] = useState<TrackOption[]>([])
  const [activeSubtitle, setActiveSubtitle] = useState<number | null>(null)
  const [activeAudio, setActiveAudio] = useState<number | null>(null)
  const [audioSupported, setAudioSupported] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const sidecarRef = useRef<{ el: HTMLTrackElement; url: string } | null>(null)

  const refresh = useCallback(() => {
    const video = videoRef.current
    if (!video) return

    const textList = Array.from(video.textTracks)
    setSubtitles(textList.map((track, index) => ({ index, label: textTrackLabel(track, index), language: track.language || '' })))
    const showing = textList.findIndex((track) => track.mode === 'showing')
    setActiveSubtitle(showing >= 0 ? showing : null)

    const audioList = getAudioTracks(video)
    setAudioSupported(Boolean(audioList))
    if (audioList) {
      const options: TrackOption[] = []
      let enabled: number | null = null
      for (let index = 0; index < audioList.length; index += 1) {
        const track = audioList[index]
        options.push({ index, label: audioTrackLabel(track, index), language: track.language || '' })
        if (track.enabled) enabled = index
      }
      setAudios(options)
      setActiveAudio(enabled)
    } else {
      setAudios([])
      setActiveAudio(null)
    }
  }, [videoRef])

  const clearSidecar = useCallback(() => {
    const sidecar = sidecarRef.current
    if (!sidecar) return
    sidecarRef.current = null
    sidecar.el.remove()
    try {
      URL.revokeObjectURL(sidecar.url)
    } catch {
      /* noop */
    }
  }, [])

  // Re-read embedded tracks whenever the movie element changes or the browser
  // discovers new tracks in the container.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    refresh()
    const onChange = () => refresh()
    video.textTracks.addEventListener?.('change', onChange)
    video.addEventListener('loadedmetadata', onChange)
    return () => {
      video.textTracks.removeEventListener?.('change', onChange)
      video.removeEventListener('loadedmetadata', onChange)
    }
  }, [refresh, videoRef, movie?.transferId, movieReady])

  // A new movie means the old sidecar subtitles and track choices no longer apply.
  useEffect(() => {
    clearSidecar()
    setError(null)
    setOpen(false)
    const timer = window.setTimeout(refresh, 80)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie?.transferId])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    return () => {
      const sidecar = sidecarRef.current
      if (!sidecar) return
      sidecar.el.remove()
      try {
        URL.revokeObjectURL(sidecar.url)
      } catch {
        /* noop */
      }
      sidecarRef.current = null
    }
  }, [])

  function selectSubtitle(index: number | null) {
    const video = videoRef.current
    if (!video) return
    for (let i = 0; i < video.textTracks.length; i += 1) {
      try {
        video.textTracks[i].mode = i === index ? 'showing' : 'disabled'
      } catch {
        /* noop */
      }
    }
    setActiveSubtitle(index)
  }

  async function loadSubtitleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const video = videoRef.current
    if (!video) return
    try {
      const raw = await file.text()
      const vtt = /^\uFEFF?WEBVTT/i.test(raw.trimStart()) ? raw : srtToVtt(raw)
      clearSidecar()
      const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }))
      const element = document.createElement('track')
      element.kind = 'subtitles'
      element.label = file.name.replace(/\.(vtt|srt)$/i, '') || 'Subtitles'
      element.srclang = 'und'
      element.src = url
      element.default = true
      element.addEventListener(
        'load',
        () => {
          if (sidecarRef.current?.el !== element) return
          selectSubtitle(video.textTracks.length - 1)
          refresh()
        },
        { once: true },
      )
      video.appendChild(element)
      sidecarRef.current = { el: element, url }
      setError(null)
      setOpen(true)
      refresh()
    } catch {
      setError('Could not read that subtitle file.')
    }
  }

  function selectAudio(index: number) {
    const video = videoRef.current
    const list = getAudioTracks(video)
    if (!list) return
    for (let i = 0; i < list.length; i += 1) {
      list[i].enabled = i === index
    }
    setActiveAudio(index)
  }

  if (!movie || !movieReady) return null

  const subtitlesOn = activeSubtitle !== null

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((value) => !value)
          refresh()
        }}
        className={cn(
          'focus-ring relative grid h-8 w-8 place-items-center rounded-lg transition hover:bg-white/[0.06] hover:text-white',
          subtitlesOn ? 'text-mint' : 'text-ink-300',
          open && 'bg-white/[0.06] text-white',
        )}
        title="Subtitles and audio tracks"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Captions className="h-4 w-4" />
        {subtitlesOn && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-mint" />}
      </button>

      {open && (
        <div className="absolute bottom-full right-0 z-50 mb-2 w-72 overflow-hidden rounded-2xl border border-white/10 bg-ink-900/95 shadow-panel backdrop-blur-2xl">
          <div className="border-b border-white/[0.06] px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-400">Subtitles &amp; audio</p>
          </div>

          <div className="max-h-[42vh] overflow-y-auto overscroll-contain p-2">
            <div className="flex items-center gap-2 px-1.5 py-1">
              <Captions className="h-3.5 w-3.5 text-brand-300" />
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-400">Subtitles</span>
            </div>

            <TrackRow active={activeSubtitle === null} onClick={() => selectSubtitle(null)}>
              Off
            </TrackRow>

            {subtitles.map((track) => (
              <TrackRow
                key={`text-${track.index}-${track.label}`}
                active={activeSubtitle === track.index}
                onClick={() => selectSubtitle(track.index)}
              >
                {track.label}
              </TrackRow>
            ))}

            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-brand-200 transition hover:bg-white/[0.06]"
            >
              <Upload className="h-3.5 w-3.5" />
              Load .vtt or .srt file
            </button>
            <input ref={fileRef} type="file" accept=".vtt,.srt,text/vtt,application/x-subrip" className="hidden" onChange={loadSubtitleFile} />

            <div className="my-2 h-px bg-white/[0.06]" />

            <div className="flex items-center gap-2 px-1.5 py-1">
              <Music2 className="h-3.5 w-3.5 text-brand-300" />
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-400">Audio</span>
            </div>

            {audioSupported ? (
              audios.map((track) => (
                <TrackRow
                  key={`audio-${track.index}-${track.label}`}
                  active={activeAudio === track.index}
                  onClick={() => selectAudio(track.index)}
                >
                  {track.label}
                </TrackRow>
              ))
            ) : (
              <p className="px-2 py-1.5 text-[11px] leading-relaxed text-ink-500">
                This browser exposes a single audio track for the file. Multi-track switching needs a browser that supports
                the audio-tracks API.
              </p>
            )}

            {error && <p className="px-2 pt-2 text-[11px] text-rose-300">{error}</p>}
          </div>
        </div>
      )}
    </div>
  )
}

function TrackRow({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition',
        active ? 'bg-brand-500/15 text-white' : 'text-ink-300 hover:bg-white/[0.06] hover:text-white',
      )}
    >
      <span className="truncate">{children}</span>
      {active && <Check className="h-3.5 w-3.5 shrink-0 text-mint" />}
    </button>
  )
}
