/**
 * Embedded audio/subtitle track support for uploaded movie files.
 *
 * Browsers only ever expose the first audio track and ignore in-band subtitles,
 * so we read the container ourselves:
 *
 *  - Audio tracks and remuxing use `mediabunny` (stream-copy where possible).
 *  - MP4/MOV subtitle samples are read straight from the file with `mp4box`.
 *  - Matroska/WebM subtitles use the bundled `matroska-subtitles` parser.
 *
 * All heavy dependencies are imported lazily so the initial bundle stays small.
 */

export interface EmbeddedAudioTrack {
  index: number
  label: string
  language: string
  codec: string
  channels: number
  sampleRate: number
}

export type SubtitleSource = 'mp4' | 'matroska'

export interface EmbeddedSubtitleTrack {
  id: string
  label: string
  language: string
  source: SubtitleSource
  /** MP4 track id or Matroska track number. */
  ref: number
  codec: string
}

export interface TrackInspection {
  container: 'mp4' | 'matroska' | 'other'
  audio: EmbeddedAudioTrack[]
  subtitles: EmbeddedSubtitleTrack[]
}

export interface WebVttCue {
  start: number
  end: number
  text: string
}

const MP4_CHUNK = 4 * 1024 * 1024
const MATROSKA_PROBE_LIMIT = 24 * 1024 * 1024

const languageNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' })
  } catch {
    return null
  }
})()

function languageLabel(code: string | null | undefined): string {
  const value = String(code || '').trim()
  if (!value || value === 'und' || value === 'undetermined') return ''
  try {
    return languageNames?.of(value) ?? value.toUpperCase()
  } catch {
    return value.toUpperCase()
  }
}

function detectContainer(file: Blob): 'mp4' | 'matroska' | 'other' {
  const name = ((file as File).name || '').toLowerCase()
  const mime = (file.type || '').toLowerCase()
  if (
    mime.includes('mp4') ||
    mime.includes('quicktime') ||
    /\.(mp4|m4v|mov|m4a)$/.test(name)
  ) {
    return 'mp4'
  }
  if (mime.includes('webm') || mime.includes('matroska') || /\.(mkv|webm)$/.test(name)) {
    return 'matroska'
  }
  // Matroska sniff: look for the EBML magic at the start of the file.
  return 'other'
}

function audioLabel(
  language: string,
  codec: string,
  channels: number,
  fallback: string,
): string {
  const parts: string[] = []
  const lang = languageLabel(language)
  if (lang) parts.push(lang)
  if (codec) parts.push(codec.toUpperCase())
  if (channels > 2) parts.push(channels === 6 ? '5.1' : `${channels}ch`)
  return parts.join(' · ') || fallback
}

/* ------------------------------------------------------------------ */
/* Audio: inspection + remux via mediabunny                            */
/* ------------------------------------------------------------------ */

async function mediabunny() {
  return import('mediabunny')
}

export async function inspectAudioTracks(file: Blob): Promise<EmbeddedAudioTrack[]> {
  const { Input, ALL_FORMATS, BlobSource } = await mediabunny()
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const tracks = await input.getAudioTracks()
  const result: EmbeddedAudioTrack[] = []
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index]
    const codec = (await track.getCodec()) ?? ''
    const language = (await track.getLanguageCode()) || ''
    const name = (await track.getName()) || ''
    let channels = 0
    let sampleRate = 0
    try {
      channels = await track.getNumberOfChannels()
    } catch {
      channels = 0
    }
    try {
      sampleRate = await track.getSampleRate()
    } catch {
      sampleRate = 0
    }
    result.push({
      index,
      language,
      codec,
      channels,
      sampleRate,
      label: name || audioLabel(language, codec, channels, `Audio ${index + 1}`),
    })
  }
  return result
}

function pickOutputFormat(
  videoCodec: string,
  audioCodec: string,
): 'mp4' | 'webm' {
  const v = videoCodec.toLowerCase()
  const a = audioCodec.toLowerCase()
  if ((v === 'vp8' || v === 'vp9') && (a === 'opus' || a === 'vorbis')) return 'webm'
  return 'mp4'
}

/**
 * Remux the file keeping the video stream and only the chosen audio track.
 * Streams are copied when the target container can hold them.
 */
const MAX_REMUX_BYTES = 1.5 * 1024 * 1024 * 1024

export async function remuxAudioTrack(
  file: Blob,
  audioIndex: number,
  onProgress?: (progress: number) => void,
): Promise<{ blob: Blob; mime: string }> {
  if (file.size > MAX_REMUX_BYTES) {
    throw new Error('This movie is too large to switch audio tracks in the browser.')
  }
  const {
    Input,
    Output,
    Conversion,
    ALL_FORMATS,
    BlobSource,
    BufferTarget,
    Mp4OutputFormat,
    WebMOutputFormat,
  } = await mediabunny()

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const audioTracks = await input.getAudioTracks()
  if (!audioTracks.length) throw new Error('No audio tracks found in this movie.')
  const chosen = audioTracks[Math.min(Math.max(0, audioIndex), audioTracks.length - 1)]

  const videoTracks = await input.getVideoTracks()
  const videoCodec = (await videoTracks[0]?.getCodec()) ?? ''
  const audioCodec = (await chosen.getCodec()) ?? ''
  const container = pickOutputFormat(videoCodec, audioCodec)

  const target = new BufferTarget()
  const output = new Output({
    format: container === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat(),
    target,
  })

  const conversion = await Conversion.init({
    input,
    output,
    video: {},
    audio: (track) => (track === chosen ? {} : { discard: true }),
    showWarnings: false,
  })

  if (!conversion.isValid) {
    throw new Error('This audio track could not be prepared in your browser.')
  }

  conversion.onProgress = (progress) => onProgress?.(progress)
  await conversion.execute()

  const buffer = target.buffer
  if (!buffer) throw new Error('Audio track conversion produced no output.')
  const mime = container === 'webm' ? 'video/webm' : 'video/mp4'
  return { blob: new Blob([buffer], { type: mime }), mime }
}

/* ------------------------------------------------------------------ */
/* MP4 subtitle extraction with mp4box                                 */
/* ------------------------------------------------------------------ */

interface Mp4TrackInfo {
  id: number
  codec: string
  language: string
  name: string
  timescale: number
}

interface ParsedMp4 {
  file: unknown
  tracks: Mp4TrackInfo[]
  subtitleTracks: Mp4TrackInfo[]
}

const mp4Cache = new WeakMap<Blob, Promise<ParsedMp4>>()

async function parseMp4(file: Blob): Promise<ParsedMp4> {
  const MP4Box = await import('mp4box')
  const file2 = MP4Box.createFile()
  let ready: { tracks: unknown[] } | null = null
  let failed: Error | null = null
  file2.onError = (error: unknown) => {
    failed = new Error(String((error as { message?: string })?.message || error))
  }
  const readyPromise = new Promise<void>((resolve) => {
    file2.onReady = (info: { tracks: unknown[] }) => {
      ready = info
      resolve()
    }
  })

  let offset = 0
  while (!ready && !failed && offset < file.size) {
    const slice = await file.slice(offset, offset + MP4_CHUNK).arrayBuffer()
    ;(slice as ArrayBuffer & { fileStart: number }).fileStart = offset
    try {
      file2.appendBuffer(slice as Parameters<typeof file2.appendBuffer>[0])
    } catch (error) {
      failed = error instanceof Error ? error : new Error('Could not read the MP4 file.')
    }
    offset += MP4_CHUNK
  }
  await readyPromise
  if (!ready) throw failed ?? new Error('Could not read the MP4 metadata.')

  const tracks: Mp4TrackInfo[] = (ready as { tracks: Array<Record<string, unknown>> }).tracks.map(
    (track) => ({
      id: Number(track.id),
      codec: String(track.codec || ''),
      language: String(track.language || ''),
      name: String(track.name || ''),
      timescale: Number(track.timescale) || 1,
    }),
  )
  const subtitleTracks = tracks.filter((track) => /tx3g|wvtt|stpp|subtitle|text/i.test(track.codec))
  return { file: file2, tracks, subtitleTracks }
}

function getParsedMp4(file: Blob): Promise<ParsedMp4> {
  let cached = mp4Cache.get(file)
  if (!cached) {
    cached = parseMp4(file)
    mp4Cache.set(file, cached)
  }
  return cached
}

interface Mp4Sample {
  offset: number
  size: number
  cts: number
  duration: number
  timescale: number
}

function tx3gText(bytes: Uint8Array): string {
  if (bytes.byteLength < 2) return ''
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const length = view.getUint16(0)
  const start = 2
  const end = Math.min(bytes.byteLength, start + length)
  if (end <= start) return ''
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(start, end))
}

function readBoxes(bytes: Uint8Array, start: number, end: number): Array<{ type: string; start: number; end: number }> {
  const out: Array<{ type: string; start: number; end: number }> = []
  let offset = start
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  while (offset + 8 <= end) {
    const size = view.getUint32(offset)
    if (size < 8 || offset + size > end) break
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    )
    out.push({ type, start: offset + 8, end: offset + size })
    offset += size
  }
  return out
}

function wvttText(bytes: Uint8Array): string {
  const text: string[] = []
  const decoder = new TextDecoder('utf-8', { fatal: false })
  const top = readBoxes(bytes, 0, bytes.byteLength)
  const boxes = top.length ? top : [{ type: '', start: 0, end: bytes.byteLength }]
  for (const box of boxes) {
    if (box.type === 'vtte') continue
    const children = box.type === 'vttc' || box.type === ''
      ? readBoxes(bytes, box.start, box.end)
      : []
    const inner = children.length ? children : [box]
    for (const child of inner) {
      if (child.type === 'payl') {
        text.push(decoder.decode(bytes.subarray(child.start, child.end)))
      }
    }
  }
  return text.join('\n')
}

function sanitizeCueText(raw: string): string {
  return raw
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N|\\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\r/g, '')
    .trim()
}

function samplesToCues(
  samples: Array<Mp4Sample & { text: string }>,
  fallbackTimescale: number,
): WebVttCue[] {
  const cues: WebVttCue[] = []
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]
    const time = (value: number) => value / (sample.timescale || fallbackTimescale || 1000)
    const text = sanitizeCueText(sample.text)
    if (!text) continue
    const start = time(sample.cts)
    const next = samples[i + 1]
    const end = next
      ? time(next.cts)
      : start + (sample.duration ? time(sample.duration) : 2.5)
    cues.push({ start, end: Math.max(end, start + 0.05), text })
  }
  return cues
}

async function extractMp4Subtitle(file: Blob, trackId: number): Promise<WebVttCue[]> {
  const parsed = await getParsedMp4(file)
  const meta = parsed.tracks.find((track) => track.id === trackId)
  const trak = (parsed.file as { getTrackById: (id: number) => { samples?: Mp4Sample[] } }).getTrackById(trackId)
  const rawSamples = trak?.samples ?? []
  if (!rawSamples.length) return []

  const decoder = new TextDecoder('utf-8', { fatal: false })
  const codec = (meta?.codec || '').toLowerCase()
  const out: Array<Mp4Sample & { text: string }> = []
  for (const sample of rawSamples) {
    if (!sample.size) {
      out.push({ ...sample, text: '' })
      continue
    }
    const bytes = new Uint8Array(await file.slice(sample.offset, sample.offset + sample.size).arrayBuffer())
    let text = ''
    if (codec.includes('tx3g') || codec.includes('text')) {
      text = tx3gText(bytes)
    } else if (codec.includes('wvtt')) {
      text = wvttText(bytes)
    } else {
      // Unknown in-band format: best effort, keep only printable text.
      text = decoder.decode(bytes).replace(/[^\P{C}\n]/gu, '')
    }
    out.push({ ...sample, text })
  }
  return samplesToCues(out, meta?.timescale ?? 1000)
}

/* ------------------------------------------------------------------ */
/* Matroska / WebM subtitles with matroska-subtitles                   */
/* ------------------------------------------------------------------ */

interface MatroskaTrack {
  number: number
  language?: string
  type: string
  name?: string
}

interface MatroskaParser {
  on: (event: string, listener: (...args: unknown[]) => void) => void
  write: (chunk: Uint8Array) => void
  end: () => void
  destroy?: () => void
}

declare global {
  interface Window {
    MatroskaSubtitles?: {
      SubtitleParser: new () => MatroskaParser
    }
  }
}

let matroskaScript: Promise<void> | null = null

function loadMatroskaScript(): Promise<void> {
  if (matroskaScript) return matroskaScript
  matroskaScript = new Promise((resolve, reject) => {
    if (window.MatroskaSubtitles) {
      resolve()
      return
    }
    const script = document.createElement('script')
    script.src = '/vendor/matroska-subtitles.min.js'
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Could not load the subtitle reader.'))
    document.head.appendChild(script)
  })
  return matroskaScript
}

async function createMatroskaParser(): Promise<MatroskaParser> {
  await loadMatroskaScript()
  const Ctor = window.MatroskaSubtitles?.SubtitleParser
  if (!Ctor) throw new Error('Subtitle reader unavailable.')
  return new Ctor()
}

async function inspectMatroskaSubtitles(file: Blob): Promise<EmbeddedSubtitleTrack[]> {
  const parser = await createMatroskaParser()
  let tracks: MatroskaTrack[] = []
  let found = false
  parser.on('tracks', (...args: unknown[]) => {
    tracks = (args[0] as MatroskaTrack[]) ?? []
    found = true
  })

  const reader = file.stream().getReader()
  let read = 0
  try {
    while (!found && read < MATROSKA_PROBE_LIMIT) {
      const { done, value } = await reader.read()
      if (done) break
      read += value.byteLength
      parser.write(value)
    }
  } catch {
    /* stop early on malformed headers */
  } finally {
    void reader.cancel().catch(() => undefined)
    try {
      parser.end()
    } catch {
      /* noop */
    }
  }

  return tracks.map((track) => ({
    id: `mkv:${track.number}`,
    ref: track.number,
    language: track.language || '',
    codec: track.type || 'subtitle',
    source: 'matroska' as const,
    label:
      track.name ||
      [languageLabel(track.language), (track.type || 'subtitle').toUpperCase()]
        .filter(Boolean)
        .join(' · ') ||
      `Subtitle ${track.number}`,
  }))
}

async function extractMatroskaSubtitle(
  file: Blob,
  trackNumber: number,
  onProgress?: (progress: number) => void,
): Promise<WebVttCue[]> {
  const parser = await createMatroskaParser()
  const cues: WebVttCue[] = []
  parser.on('subtitle', (...args: unknown[]) => {
    const subtitle = args[0] as { text: string; time: number; duration: number }
    const number = args[1] as number
    if (number !== trackNumber || !subtitle?.text) return
    const text = sanitizeCueText(subtitle.text)
    if (!text) return
    const start = subtitle.time / 1000
    const end = start + (subtitle.duration || 2000) / 1000
    cues.push({ start, end: Math.max(end, start + 0.05), text })
  })

  const reader = file.stream().getReader()
  let read = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      read += value.byteLength
      parser.write(value)
      if (file.size > 0) onProgress?.(Math.min(1, read / file.size))
    }
  } finally {
    void reader.cancel().catch(() => undefined)
    try {
      parser.end()
    } catch {
      /* noop */
    }
  }
  return cues
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/** Convert a SubRip subtitle file into WebVTT so the browser can display it. */
export function srtToVtt(input: string): string {
  const body = input
    .replace(/\r+/g, '')
    .replace(/^\uFEFF/, '')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .trim()
  return `WEBVTT\n\n${body}\n`
}

export function cuesToVtt(cues: WebVttCue[]): string {
  const time = (value: number) => {
    const total = Math.max(0, value)
    const hours = Math.floor(total / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    const seconds = Math.floor(total % 60)
    const millis = Math.round((total - Math.floor(total)) * 1000)
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`
  }
  const blocks = cues.map((cue, index) => {
    const text = cue.text.replace(/-->/g, '→').trim()
    return `${index + 1}\n${time(cue.start)} --> ${time(cue.end)}\n${text}`
  })
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`
}

export async function inspectTracks(file: Blob): Promise<TrackInspection> {
  let container = detectContainer(file)
  if (container === 'other' && file.size >= 4) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
    if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
      container = 'matroska'
    }
  }

  const audio = await inspectAudioTracks(file).catch(() => [] as EmbeddedAudioTrack[])
  let subtitles: EmbeddedSubtitleTrack[] = []
  if (container === 'mp4') {
    const parsed = await getParsedMp4(file).catch(() => null)
    if (parsed) {
      subtitles = parsed.subtitleTracks.map((track) => ({
        id: `mp4:${track.id}`,
        ref: track.id,
        language: track.language,
        codec: track.codec,
        source: 'mp4' as const,
        label:
          [languageLabel(track.language), track.codec.toUpperCase()]
            .filter(Boolean)
            .join(' · ') ||
          track.name ||
          `Subtitle ${track.id}`,
      }))
    }
  } else if (container === 'matroska') {
    subtitles = await inspectMatroskaSubtitles(file).catch(() => [] as EmbeddedSubtitleTrack[])
  }

  return { container, audio, subtitles }
}

export async function extractSubtitleVtt(
  file: Blob,
  track: EmbeddedSubtitleTrack,
  onProgress?: (progress: number) => void,
): Promise<string> {
  const cues =
    track.source === 'mp4'
      ? await extractMp4Subtitle(file, track.ref)
      : await extractMatroskaSubtitle(file, track.ref, onProgress)
  if (!cues.length) throw new Error('No subtitle cues were found in that track.')
  return cuesToVtt(cues)
}
