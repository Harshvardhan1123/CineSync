import {
  type ChangeEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Captions, Check, Loader2, Music2, Upload } from 'lucide-react'
import { useParty } from '../../PartyContext'
import { cn } from '../../lib/utils'
import {
  type EmbeddedSubtitleTrack,
  type TrackInspection,
  extractSubtitleVtt,
  inspectTracks,
  remuxAudioTrack,
  srtToVtt,
} from '../../lib/mediaTracks'

interface SubtitleSelection {
  kind: 'embedded' | 'file'
  id?: string
}

export function TrackMenu() {
  const { videoRef, movie, movieReady, canReadMovieFile, actions } = useParty()
  const [open, setOpen] = useState(false)
  const [inspection, setInspection] = useState<TrackInspection | null>(null)
  const [inspecting, setInspecting] = useState(false)
  const [inspectError, setInspectError] = useState<string | null>(null)
  const [activeAudio, setActiveAudio] = useState(0)
  const [activeSubtitle, setActiveSubtitle] = useState<SubtitleSelection | null>(null)
  const [fileLabel, setFileLabel] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const rootRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const trackElRef = useRef<HTMLTrackElement | null>(null)
  const fileTrackRef = useRef<{ label: string; url: string } | null>(null)
  const remuxRef = useRef<{ index: number; url: string } | null>(null)
  const vttCacheRef = useRef(new Map<string, string>())
  const inspectTokenRef = useRef(0)

  const revoke = (url: string) => {
    try {
      URL.revokeObjectURL(url)
    } catch {
      /* noop */
    }
  }

  const dropTrackElement = useCallback(() => {
    trackElRef.current?.remove()
    trackElRef.current = null
  }, [])

  const resetForMovie = useCallback(() => {
    inspectTokenRef.current += 1
    setInspection(null)
    setInspectError(null)
    setError(null)
    setBusy(null)
    setProgress(0)
    setActiveAudio(0)
    setActiveSubtitle(null)
    setFileLabel(null)
    dropTrackElement()
    if (fileTrackRef.current) {
      revoke(fileTrackRef.current.url)
      fileTrackRef.current = null
    }
    if (remuxRef.current) {
      revoke(remuxRef.current.url)
      remuxRef.current = null
    }
    for (const url of vttCacheRef.current.values()) revoke(url)
    vttCacheRef.current.clear()
    actions.setTrackSource(null)
  }, [actions, dropTrackElement])

  useEffect(() => {
    resetForMovie()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie?.transferId])

  const inspect = useCallback(async () => {
    if (!movie || !movieReady || !canReadMovieFile) return
    const token = ++inspectTokenRef.current
    setInspecting(true)
    setInspectError(null)
    try {
      const file = await actions.getMovieFile()
      if (!file) throw new Error('The movie file is not available in this browser yet.')
      const result = await inspectTracks(file)
      if (token !== inspectTokenRef.current) return
      setInspection(result)
    } catch (err) {
      if (token !== inspectTokenRef.current) return
      setInspectError(err instanceof Error ? err.message : 'Could not read the embedded tracks.')
    } finally {
      if (token === inspectTokenRef.current) setInspecting(false)
    }
  }, [actions, canReadMovieFile, movie, movieReady])

  useEffect(() => {
    if (!open) return
    void inspect()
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
  }, [open, inspect])

  // Release every blob URL when the component goes away.
  useEffect(() => {
    return () => {
      trackElRef.current?.remove()
      trackElRef.current = null
      if (fileTrackRef.current) revoke(fileTrackRef.current.url)
      if (remuxRef.current) revoke(remuxRef.current.url)
      for (const url of vttCacheRef.current.values()) revoke(url)
      vttCacheRef.current.clear()
      fileTrackRef.current = null
      remuxRef.current = null
    }
  }, [])

  function selectSubtitleIndex(index: number | null) {
    const video = videoRef.current
    if (!video) return
    for (let i = 0; i < video.textTracks.length; i += 1) {
      try {
        video.textTracks[i].mode = i === index ? 'showing' : 'disabled'
      } catch {
        /* noop */
      }
    }
  }

  function showSubtitleUrl(label: string, url: string): Promise<void> {
    return new Promise((resolve) => {
      const video = videoRef.current
      if (!video) {
        resolve()
        return
      }
      dropTrackElement()
      const element = document.createElement('track')
      element.kind = 'subtitles'
      element.label = label
      element.srclang = 'und'
      element.src = url
      element.default = true
      const done = () => {
        if (trackElRef.current !== element) {
          resolve()
          return
        }
        const index = Array.from(video.textTracks).findIndex((track) => track === element.track)
        selectSubtitleIndex(index >= 0 ? index : null)
        resolve()
      }
      element.addEventListener('load', done, { once: true })
      element.addEventListener('error', done, { once: true })
      video.appendChild(element)
      trackElRef.current = element
    })
  }

  async function loadSubtitleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const raw = await file.text()
      const vtt = /^\uFEFF?WEBVTT/i.test(raw.trimStart()) ? raw : srtToVtt(raw)
      if (fileTrackRef.current) revoke(fileTrackRef.current.url)
      const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }))
      const label = file.name.replace(/\.(vtt|srt)$/i, '') || 'Subtitles'
      fileTrackRef.current = { label, url }
      setFileLabel(label)
      await showSubtitleUrl(label, url)
      setActiveSubtitle({ kind: 'file' })
      setError(null)
    } catch {
      setError('Could not read that subtitle file.')
    }
  }

  async function selectEmbeddedSubtitle(track: EmbeddedSubtitleTrack) {
    if (activeSubtitle?.kind === 'embedded' && activeSubtitle.id === track.id) {
      turnSubtitlesOff()
      return
    }
    setError(null)
    try {
      let url = vttCacheRef.current.get(track.id)
      if (!url) {
        setBusy(`Extracting ${track.label}…`)
        setProgress(0)
        const file = await actions.getMovieFile()
        if (!file) throw new Error('The movie file is not available in this browser yet.')
        const vtt = await extractSubtitleVtt(file, track, (value) => setProgress(value))
        url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }))
        vttCacheRef.current.set(track.id, url)
      }
      await showSubtitleUrl(track.label, url)
      setActiveSubtitle({ kind: 'embedded', id: track.id })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that subtitle track.')
    } finally {
      setBusy(null)
    }
  }

  function turnSubtitlesOff() {
    selectSubtitleIndex(null)
    setActiveSubtitle(null)
  }

  async function applySourceWithRestore(url: string) {
    const video = videoRef.current
    if (!video) return
    const time = Number.isFinite(video.currentTime) ? video.currentTime : 0
    const wasPlaying = !video.paused
    const onLoaded = () => {
      try {
        const max = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : time
        video.currentTime = Math.min(time, max)
      } catch {
        /* noop */
      }
      if (wasPlaying) void video.play().catch(() => undefined)
    }
    video.addEventListener('loadedmetadata', onLoaded, { once: true })
    window.setTimeout(() => video.removeEventListener('loadedmetadata', onLoaded), 10000)
    actions.setTrackSource(url)
  }

  async function selectAudio(index: number) {
    if (index === activeAudio) return
    setError(null)
    if (index === 0) {
      setActiveAudio(0)
      if (remuxRef.current) {
        revoke(remuxRef.current.url)
        remuxRef.current = null
      }
      const video = videoRef.current
      if (video) {
        const time = Number.isFinite(video.currentTime) ? video.currentTime : 0
        const wasPlaying = !video.paused
        const onLoaded = () => {
          try {
            video.currentTime = Math.min(time, Number.isFinite(video.duration) ? video.duration : time)
          } catch {
            /* noop */
          }
          if (wasPlaying) void video.play().catch(() => undefined)
        }
        video.addEventListener('loadedmetadata', onLoaded, { once: true })
        window.setTimeout(() => video.removeEventListener('loadedmetadata', onLoaded), 10000)
      }
      actions.setTrackSource(null)
      return
    }
    try {
      const cached = remuxRef.current
      if (cached && cached.index === index) {
        setActiveAudio(index)
        await applySourceWithRestore(cached.url)
        return
      }
      setBusy('Preparing alternate audio…')
      setProgress(0)
      const file = await actions.getMovieFile()
      if (!file) throw new Error('The movie file is not available in this browser yet.')
      const { blob } = await remuxAudioTrack(file, index, (value) => setProgress(value))
      if (remuxRef.current) revoke(remuxRef.current.url)
      const url = URL.createObjectURL(blob)
      remuxRef.current = { index, url }
      setActiveAudio(index)
      await applySourceWithRestore(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch the audio track.')
    } finally {
      setBusy(null)
    }
  }

  if (!movie || !movieReady) return null

  const embeddedAudio = inspection?.audio ?? []
  const embeddedSubtitles = inspection?.subtitles ?? []
  const hasSubtitleTrack = activeSubtitle !== null

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((value) => !value)
          if (!inspection) void inspect()
        }}
        className={cn(
          'focus-ring relative grid h-8 w-8 place-items-center rounded-lg transition hover:bg-white/[0.06] hover:text-white',
          hasSubtitleTrack ? 'text-mint' : 'text-ink-300',
          open && 'bg-white/[0.06] text-white',
        )}
        title="Subtitles and audio tracks"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Captions className="h-4 w-4" />
        {hasSubtitleTrack && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-mint" />}
      </button>

      {open && (
        <div className="absolute bottom-full right-0 z-50 mb-2 w-80 overflow-hidden rounded-2xl border border-white/10 bg-ink-900/95 shadow-panel backdrop-blur-2xl">
          <div className="border-b border-white/[0.06] px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-400">Subtitles &amp; audio</p>
          </div>

          {busy && (
            <div className="border-b border-white/[0.06] bg-brand-500/[0.06] px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-[11.5px] text-brand-100">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span className="truncate">{busy}</span>
                {progress > 0 && (
                  <span className="ml-auto shrink-0 font-mono text-[10.5px] text-brand-200">
                    {Math.round(progress * 100)}%
                  </span>
                )}
              </div>
              {progress > 0 && (
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-brand-300 to-brand-500 transition-[width] duration-200"
                    style={{ width: `${Math.round(progress * 100)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          <div className="max-h-[50vh] overflow-y-auto overscroll-contain p-2">
            <div className="flex items-center gap-2 px-1.5 py-1">
              <Captions className="h-3.5 w-3.5 text-brand-300" />
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-400">Subtitles</span>
              {inspecting && <Loader2 className="ml-auto h-3 w-3 animate-spin text-ink-500" />}
            </div>

            <TrackRow active={activeSubtitle === null} onClick={turnSubtitlesOff}>
              Off
            </TrackRow>

            {embeddedSubtitles.map((track) => (
              <TrackRow
                key={track.id}
                active={activeSubtitle?.kind === 'embedded' && activeSubtitle.id === track.id}
                onClick={() => void selectEmbeddedSubtitle(track)}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{track.label}</span>
                  <span className="shrink-0 rounded bg-white/[0.06] px-1 py-px text-[9px] uppercase tracking-wide text-ink-400">
                    embedded
                  </span>
                </span>
              </TrackRow>
            ))}

            {fileLabel && fileTrackRef.current && (
              <TrackRow
                active={activeSubtitle?.kind === 'file'}
                onClick={() => {
                  const fileTrack = fileTrackRef.current
                  if (!fileTrack) return
                  void showSubtitleUrl(fileTrack.label, fileTrack.url).then(() =>
                    setActiveSubtitle({ kind: 'file' }),
                  )
                }}
              >
                {fileLabel}
              </TrackRow>
            )}

            {!inspecting && embeddedSubtitles.length === 0 && !fileLabel && (
              <p className="px-2 py-1.5 text-[11px] leading-relaxed text-ink-500">
                No embedded subtitle tracks were found. You can still load a .vtt or .srt file below.
              </p>
            )}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-brand-200 transition hover:bg-white/[0.06]"
            >
              <Upload className="h-3.5 w-3.5" />
              Load .vtt or .srt file
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".vtt,.srt,text/vtt,application/x-subrip"
              className="hidden"
              onChange={loadSubtitleFile}
            />

            <div className="my-2 h-px bg-white/[0.06]" />

            <div className="flex items-center gap-2 px-1.5 py-1">
              <Music2 className="h-3.5 w-3.5 text-brand-300" />
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-400">Audio</span>
            </div>

            {inspecting && embeddedAudio.length === 0 ? (
              <p className="px-2 py-1.5 text-[11px] text-ink-500">Reading embedded tracks…</p>
            ) : embeddedAudio.length > 1 ? (
              embeddedAudio.map((track) => (
                <TrackRow
                  key={`audio-${track.index}`}
                  active={activeAudio === track.index}
                  onClick={() => void selectAudio(track.index)}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">{track.label}</span>
                    {track.index === 0 && (
                      <span className="shrink-0 rounded bg-white/[0.06] px-1 py-px text-[9px] uppercase tracking-wide text-ink-400">
                        default
                      </span>
                    )}
                  </span>
                </TrackRow>
              ))
            ) : (
              <p className="px-2 py-1.5 text-[11px] leading-relaxed text-ink-500">
                {embeddedAudio.length === 1
                  ? 'This movie has a single audio track.'
                  : canReadMovieFile
                    ? 'No embedded audio tracks were found.'
                    : 'Audio switching unlocks once the movie has finished caching in this browser.'}
              </p>
            )}

            {!canReadMovieFile && (
              <p className="px-2 pt-1 text-[10.5px] text-ink-500">
                Track switching unlocks after the movie finishes caching here.
              </p>
            )}

            {inspectError && <p className="px-2 pt-2 text-[11px] text-amber-200/90">{inspectError}</p>}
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
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {active && <Check className="h-3.5 w-3.5 shrink-0 text-mint" />}
    </button>
  )
}
