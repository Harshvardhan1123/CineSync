import type { MovieMeta, PreloadSnapshot, PreloadStatus } from '../types'
import { isStreamCacheReady, makeStreamUrl } from './streamCache'

export const CHUNK_SIZE = 64 * 1024
const BUFFER_HIGH_WATER = 2 * 1024 * 1024
const BUFFER_LOW_WATER = 1024 * 1024
const ACK_WINDOW = 10 * 1024 * 1024
const ACK_EVERY = 1024 * 1024
const STREAM_MIN_BYTES = 8 * 1024 * 1024
const STREAM_MAX_BYTES = 64 * 1024 * 1024
const STREAM_FRACTION = 0.04
// Non-"faststart" MP4 files keep their `moov` metadata at the end. Reading only
// the growing prefix would make the browser wait for nearly the whole download
// before it can start. We send a tail window early so metadata is available
// immediately, while the normal sequential transfer keeps filling the cache.
const MP4_PRIORITY_TAIL_BYTES = 16 * 1024 * 1024
const MP4_MIN_PRIORITY_SIZE = 8 * 1024 * 1024

interface ByteRange {
  start: number
  end: number
}

/**
 * Walk the top-level MP4 boxes (headers only) and return the tail range that
 * needs to be fetched early when `moov` lives near the end of the file.
 */
async function findPriorityRange(file: Blob): Promise<ByteRange | null> {
  const name = ((file as File).name || '').toLowerCase()
  const mime = (file.type || '').toLowerCase()
  const isMp4 = mime.includes('mp4') || mime.includes('quicktime') || /\.(mp4|m4v|mov)$/.test(name)
  if (!isMp4 || file.size < MP4_MIN_PRIORITY_SIZE) return null

  let offset = 0
  for (let guard = 0; guard < 4096 && offset + 8 <= file.size; guard += 1) {
    let head: DataView
    try {
      head = new DataView(await file.slice(offset, Math.min(offset + 16, file.size)).arrayBuffer())
    } catch {
      return null
    }
    if (head.byteLength < 8) return null

    let size = head.getUint32(0)
    let headerSize = 8
    const type = String.fromCharCode(head.getUint8(4), head.getUint8(5), head.getUint8(6), head.getUint8(7))
    if (size === 1) {
      if (head.byteLength < 16) return null
      size = head.getUint32(8) * 0x100000000 + head.getUint32(12)
      headerSize = 16
    } else if (size === 0) {
      size = file.size - offset
    }
    if (size < headerSize) return null

    if (type === 'moov') {
      // Faststart files keep metadata at the front, so sequential delivery is
      // already enough. Only prefetch when the metadata sits in the latter half.
      if (offset < file.size / 2) return null
      const tail = Math.max(MP4_PRIORITY_TAIL_BYTES, size + 1024 * 1024)
      return { start: Math.max(0, Math.min(offset, file.size - tail)), end: file.size }
    }
    offset += size
  }
  return null
}

/* ------------------------------------------------------------------ */
/* Host side: stream a local movie file over WebRTC data channels     */
/* ------------------------------------------------------------------ */

interface HostSession {
  key: string
  dc: RTCDataChannel
  generation: number
  activeGen: number | null
  sent: number
  acked: number
  peerReady: boolean
  waiters: Set<() => void>
  drainWaiters: Set<() => void>
}

export class HostTransfer {
  private file: Blob | null = null
  private meta: MovieMeta | null = null
  private sessions = new Map<string, HostSession>()
  private priorityPromise: Promise<ByteRange | null> | null = null

  get hasSource(): boolean {
    return Boolean(this.file && this.meta)
  }

  setSource(file: Blob, meta: MovieMeta): void {
    this.file = file
    this.meta = meta
    this.priorityPromise = null
    for (const session of this.sessions.values()) {
      session.generation += 1
      session.activeGen = null
      session.sent = 0
      session.acked = 0
      session.peerReady = false
      this.notify(session)
      this.sendMeta(session)
    }
  }

  clearSource(): void {
    this.file = null
    this.meta = null
    this.priorityPromise = null
    for (const session of this.sessions.values()) {
      session.generation += 1
      session.activeGen = null
      this.notify(session)
    }
  }

  attachPeer(key: string, dc: RTCDataChannel): void {
    const previous = this.sessions.get(key)
    if (previous) {
      if (previous.dc !== dc) {
        try {
          previous.dc.close()
        } catch {
          /* noop */
        }
      }
      this.sessions.delete(key)
      this.notify(previous)
    }

    const session: HostSession = {
      key,
      dc,
      generation: 0,
      activeGen: null,
      sent: 0,
      acked: 0,
      peerReady: false,
      waiters: new Set(),
      drainWaiters: new Set(),
    }
    this.sessions.set(key, session)
    dc.binaryType = 'arraybuffer'
    dc.bufferedAmountLowThreshold = BUFFER_LOW_WATER

    dc.onmessage = (event) => {
      if (typeof event.data !== 'string') return
      let msg: { t?: string; transferId?: string; bytes?: number } | null = null
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      if (!msg) return
      if (msg.t === 'want') {
        if (!this.meta || (msg.transferId && msg.transferId !== this.meta.transferId)) return
        void this.start(session)
      } else if (msg.t === 'ack') {
        const bytes = Number(msg.bytes) || 0
        session.acked = Math.max(session.acked, bytes)
        this.notify(session)
      } else if (msg.t === 'ready') {
        session.peerReady = true
        this.notify(session)
      } else if (msg.t === 'cancel') {
        session.generation += 1
        session.activeGen = null
        this.notify(session)
      }
    }

    dc.onclose = () => {
      if (this.sessions.get(key) === session) this.sessions.delete(key)
      this.notify(session)
    }

    if (dc.readyState === 'open') {
      this.sendMeta(session)
    } else {
      dc.onopen = () => this.sendMeta(session)
    }
  }

  detachPeer(key: string): void {
    const session = this.sessions.get(key)
    if (!session) return
    this.sessions.delete(key)
    this.notify(session)
  }

  reset(): void {
    this.clearSource()
    for (const session of [...this.sessions.values()]) {
      try {
        session.dc.close()
      } catch {
        /* noop */
      }
    }
    this.sessions.clear()
  }

  private sendMeta(session: HostSession): void {
    if (!this.meta || session.dc.readyState !== 'open') return
    try {
      session.dc.send(JSON.stringify({ t: 'meta', ...this.meta }))
    } catch {
      /* channel closing */
    }
  }

  private notify(session: HostSession): void {
    const waiters = [...session.waiters]
    session.waiters.clear()
    for (const resolve of waiters) resolve()
    for (const check of [...session.drainWaiters]) check()
  }

  /**
   * Wait for room in the data channel's send buffer. This is event-driven
   * (`bufferedamountlow`) instead of polling with setTimeout: Chrome throttles
   * timers in background tabs (down to once a minute once intensive throttling
   * kicks in), which used to freeze a transfer whenever the host switched
   * tabs. The low-water event is delivered as a normal task, so it keeps
   * firing while hidden.
   */
  private waitForBuffer(session: HostSession, generation: number): Promise<void> {
    const dc = session.dc
    if (
      session.generation !== generation ||
      dc.readyState !== 'open' ||
      dc.bufferedAmount <= BUFFER_HIGH_WATER
    ) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        dc.removeEventListener('bufferedamountlow', check)
        dc.removeEventListener('close', check)
        session.drainWaiters.delete(check)
        resolve()
      }
      const check = () => {
        if (
          session.generation !== generation ||
          dc.readyState !== 'open' ||
          dc.bufferedAmount <= BUFFER_LOW_WATER
        ) {
          finish()
        }
      }
      session.drainWaiters.add(check)
      dc.addEventListener('bufferedamountlow', check)
      dc.addEventListener('close', check)
      // The buffer may have drained between the check above and attaching the
      // listener; re-check so a missed edge can never hang the stream.
      check()
    })
  }

  private waitFor(session: HostSession, predicate: () => boolean, timeout = 600): Promise<void> {
    if (predicate()) return Promise.resolve()
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        session.waiters.delete(check)
        resolve()
      }
      const check = () => {
        if (predicate()) finish()
      }
      const timer = setTimeout(() => {
        session.waiters.delete(check)
        finish()
      }, timeout)
      session.waiters.add(check)
    })
  }

  private async start(session: HostSession): Promise<void> {
    if (!this.file || !this.meta) return
    const generation = session.generation
    if (session.activeGen === generation) return
    session.activeGen = generation
    session.sent = 0
    session.acked = 0

    try {
      await this.stream(session, generation)
    } finally {
      if (session.activeGen === generation) session.activeGen = null
    }
  }

  private getPriority(): Promise<ByteRange | null> {
    const file = this.file
    if (!file) return Promise.resolve(null)
    if (!this.priorityPromise) this.priorityPromise = findPriorityRange(file)
    return this.priorityPromise
  }

  private async sendPriority(session: HostSession, generation: number, priority: ByteRange, chunkSize: number): Promise<boolean> {
    const file = this.file
    const dc = session.dc
    if (!file) return false
    for (let offset = priority.start; offset < priority.end; offset += chunkSize) {
      if (session.generation !== generation || dc.readyState !== 'open') return false
      await this.waitForBuffer(session, generation)
      if (session.generation !== generation || dc.readyState !== 'open') return false

      let buffer: ArrayBuffer
      try {
        buffer = await file.slice(offset, Math.min(offset + chunkSize, priority.end)).arrayBuffer()
      } catch {
        return false
      }
      if (session.generation !== generation || dc.readyState !== 'open') return false
      try {
        // A `put` header followed by its binary chunk tells the receiver to write
        // this range at its absolute offset without advancing the sequential count.
        dc.send(JSON.stringify({ t: 'put', offset, end: priority.end }))
        dc.send(buffer)
      } catch {
        return false
      }
    }
    return true
  }

  private async stream(session: HostSession, generation: number): Promise<void> {
    const file = this.file
    const meta = this.meta
    if (!file || !meta) return
    const dc = session.dc

    const priority = await this.getPriority()
    if (session.generation !== generation || dc.readyState !== 'open') return
    if (priority && !(await this.sendPriority(session, generation, priority, meta.chunkSize))) return

    for (let offset = 0; offset < meta.size; offset += meta.chunkSize) {
      if (session.generation !== generation || dc.readyState !== 'open') return

      await this.waitForBuffer(session, generation)
      if (session.generation !== generation || dc.readyState !== 'open') return

      while (dc.readyState === 'open' && session.generation === generation && session.sent - session.acked > ACK_WINDOW) {
        await this.waitFor(
          session,
          () =>
            session.generation !== generation ||
            dc.readyState !== 'open' ||
            session.sent - session.acked <= ACK_WINDOW,
          500,
        )
      }

      if (session.generation !== generation || dc.readyState !== 'open') return

      let buffer: ArrayBuffer
      try {
        buffer = await file.slice(offset, Math.min(offset + meta.chunkSize, meta.size)).arrayBuffer()
      } catch {
        return
      }

      if (session.generation !== generation || dc.readyState !== 'open') return

      try {
        dc.send(buffer)
        session.sent += buffer.byteLength
      } catch {
        return
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Peer side: persist incoming chunks (OPFS, RAM fallback)             */
/* ------------------------------------------------------------------ */

interface Sink {
  streamable: boolean
  write(buffer: ArrayBuffer): Promise<void>
  /** Optional out-of-order write used to land MP4 metadata at the tail early. */
  writeAt?(offset: number, buffer: ArrayBuffer): Promise<void>
  /** Flush and close the cache without materialising a blob. */
  seal(): Promise<void>
  finish(mime: string): Promise<Blob>
  dispose(): Promise<void>
}

interface OpfsFileHandle {
  createSyncAccessHandle: () => Promise<unknown>
  getFile: () => Promise<File>
}

interface OpfsDir {
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsFileHandle>
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsDir>
  removeEntry: (name: string) => Promise<void>
}

function opfsSupported(): boolean {
  try {
    return typeof navigator !== 'undefined' && Boolean(navigator.storage) && 'getDirectory' in navigator.storage
  } catch {
    return false
  }
}

async function readCachedFile(name: string): Promise<File> {
  const storage = navigator.storage as unknown as { getDirectory: () => Promise<OpfsDir> }
  const root = await storage.getDirectory()
  const dir = await root.getDirectoryHandle('cinesync-cache', { create: true })
  const handle = await dir.getFileHandle(name, { create: true })
  return handle.getFile()
}

class OpfsWriterClient {
  private worker: Worker
  private sequence = 0
  private pending = new Map<number, { resolve: (size: number) => void; reject: (error: Error) => void }>()

  constructor() {
    this.worker = new Worker(new URL('./opfsWriter.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; size?: number; error?: string }>) => {
      const reply = event.data
      const waiter = reply && this.pending.get(reply.id)
      if (!waiter) return
      this.pending.delete(reply.id)
      if (reply.ok) waiter.resolve(Number(reply.size) || 0)
      else waiter.reject(new Error(reply.error || 'OPFS operation failed'))
    }
    this.worker.onerror = (event) => {
      console.error('[cinesync:opfs] worker error', event.message)
      for (const waiter of this.pending.values()) waiter.reject(new Error('OPFS worker crashed'))
      this.pending.clear()
    }
  }

  open(name: string): Promise<number> {
    return this.request('open', name)
  }

  write(name: string, offset: number, buffer: ArrayBuffer): Promise<number> {
    return this.request('write', name, offset, buffer)
  }

  close(name: string): Promise<number> {
    return this.request('close', name)
  }

  remove(name: string): Promise<number> {
    return this.request('remove', name)
  }

  terminate(): void {
    for (const waiter of this.pending.values()) waiter.reject(new Error('OPFS worker stopped'))
    this.pending.clear()
    this.worker.terminate()
  }

  private request(
    op: 'open' | 'write' | 'close' | 'remove',
    name: string,
    offset?: number,
    buffer?: ArrayBuffer,
  ): Promise<number> {
    const id = ++this.sequence
    return new Promise<number>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      try {
        this.worker.postMessage({ id, op, name, offset, buffer }, buffer ? [buffer] : [])
      } catch (error) {
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }
}

async function createSink(transferId: string): Promise<Sink> {
  if (opfsSupported()) {
    let client: OpfsWriterClient | null = new OpfsWriterClient()
    const name = `${transferId}.bin`
    const priorityName = `${transferId}.pre`
    try {
      await client.open(name)
      await client.open(priorityName)
      let closed = false
      let offset = 0
      const sealCache = async () => {
        if (closed || !client) return
        closed = true
        // Flush and close the early-tail sidecar too, so the service worker
        // can keep serving the metadata range right up to the last byte.
        try {
          await client.close(priorityName)
        } catch {
          /* it may never have been written */
        }
        await client.close(name)
      }
      return {
        streamable: true,
        async write(buffer) {
          if (closed || !client) return
          const length = buffer.byteLength
          await client.write(name, offset, buffer)
          offset += length
        },
        async writeAt(relativeOffset, buffer) {
          if (closed || !client) return
          await client.write(priorityName, relativeOffset, buffer)
        },
        seal: sealCache,
        async finish(mime) {
          if (closed || !client) throw new Error('Cache already closed')
          await sealCache()
          const file = await readCachedFile(name)
          return file.type === mime ? file : file.slice(0, file.size, mime)
        },
        async dispose() {
          if (!client) return
          closed = true
          const active = client
          client = null
          try {
            await active.remove(name)
          } finally {
            try {
              await active.remove(priorityName)
            } finally {
              active.terminate()
            }
          }
        },
      }
    } catch {
      client.terminate()
      /* fall back to RAM */
    }
  }

  const parts: ArrayBuffer[] = []
  return {
    streamable: false,
    async write(buffer) {
      parts.push(buffer)
    },
    async seal() {
      /* nothing to flush for the in-memory fallback */
    },
    async finish(mime) {
      const blob = new Blob(parts, { type: mime })
      // Release the chunk list once it is referenced by the blob so a large
      // movie does not occupy twice the memory.
      parts.length = 0
      return blob
    },
    async dispose() {
      parts.length = 0
    },
  }
}

type ReceiverState = {
  onState?: (snapshot: PreloadSnapshot) => void
}

export class PreloadReceiver {
  private dc: RTCDataChannel | null = null
  private sink: Sink | null = null
  private meta: MovieMeta | null = null
  private readyUrl: string | null = null
  private readyId: string | null = null
  private streamUrl: string | null = null
  private streamReady = false
  private streamTimer: ReturnType<typeof setTimeout> | null = null
  private status: PreloadStatus = 'idle'
  private queue: ArrayBuffer[] = []
  private draining = false
  private finalizing = false
  private written = 0
  private received = 0
  private lastAck = 0
  private generation = 0
  private priority: ByteRange | null = null
  private pendingPut: number | null = null
  private speed = 0
  private speedAt = 0
  private speedBytes = 0
  private lastEmitAt = 0
  private error: string | undefined
  private listeners: ReceiverState = {}

  setOnState(listener: ((snapshot: PreloadSnapshot) => void) | undefined): void {
    this.listeners.onState = listener
    if (listener && this.status !== 'idle') this.emit(true)
  }

  get readyTransferId(): string | null {
    return this.readyId
  }

  get currentTransferId(): string | null {
    return this.meta?.transferId ?? null
  }

  get blobUrl(): string | null {
    return this.readyUrl
  }

  /** The best URL for playback: a live stream while downloading, else the cached blob. */
  get playbackUrl(): string | null {
    return this.streamReady && this.streamUrl ? this.streamUrl : this.readyUrl
  }

  /**
   * Materialise the finished OPFS cache as a blob URL on demand. Used as a
   * fallback when the media element rejects the byte-range stream; it is never
   * created eagerly because large movies can exhaust renderer blob memory.
   */
  async ensureBlobUrl(): Promise<string | null> {
    if (this.readyUrl) return this.readyUrl
    const meta = this.meta
    if (this.status !== 'ready' || !meta) return null
    try {
      const file = await readCachedFile(`${meta.transferId}.bin`)
      if (file.size === 0) return null
      const blob = file.type === meta.mime ? file : file.slice(0, file.size, meta.mime)
      if (!this.readyUrl) this.readyUrl = URL.createObjectURL(blob)
      return this.readyUrl
    } catch {
      return null
    }
  }

  get isStreaming(): boolean {
    return this.streamReady || this.status === 'ready'
  }

  /** The completed OPFS cache as a Blob, used for track remuxing / hosting. */
  async getCachedFile(): Promise<Blob | null> {
    const meta = this.meta
    if (!meta || this.status !== 'ready') return null
    try {
      const file = await readCachedFile(`${meta.transferId}.bin`)
      if (!file.size) return null
      return file.type === meta.mime ? file : file.slice(0, file.size, meta.mime)
    } catch {
      return null
    }
  }

  hasTransfer(transferId: string): boolean {
    return Boolean(this.readyId === transferId && (this.readyUrl || (this.streamReady && this.streamUrl)))
  }

  attach(dc: RTCDataChannel): void {
    this.detachChannel()
    if (this.status === 'downloading' || this.status === 'waiting') {
      // A new channel means the previous transfer was interrupted. Restart cleanly:
      // partial chunks would otherwise be followed by a stream from byte zero.
      this.generation += 1
      const sink = this.sink
      this.sink = null
      if (sink) void sink.dispose()
      this.resetStreamState()
      this.meta = null
      this.queue = []
      this.written = 0
      this.received = 0
      this.lastAck = 0
      this.finalizing = false
      this.priority = null
      this.pendingPut = null
      this.speed = 0
      this.status = 'waiting'
      this.emit(true)
    }
    this.dc = dc
    dc.binaryType = 'arraybuffer'
    dc.onmessage = (event) => {
      if (typeof event.data === 'string') {
        this.handleControl(event.data)
      } else if (event.data instanceof ArrayBuffer) {
        if (this.pendingPut !== null) {
          const offset = this.pendingPut
          this.pendingPut = null
          void this.writePriority(offset, event.data)
        } else {
          this.handleChunk(event.data)
        }
      }
    }
    dc.onclose = () => {
      if (this.dc !== dc) return
      if (this.status === 'downloading' || this.status === 'waiting') {
        this.generation += 1
        const sink = this.sink
        this.sink = null
        if (sink) void sink.dispose()
        this.resetStreamState()
        this.meta = null
        this.queue = []
        this.written = 0
        this.received = 0
        this.lastAck = 0
        this.finalizing = false
        this.priority = null
        this.pendingPut = null
        this.speed = 0
        this.status = 'waiting'
        this.emit(true)
      }
    }
  }

  /** Tell the host we already have the current transfer cached. */
  announceIfReady(): void {
    if (this.readyId && (this.readyUrl || this.streamUrl) && this.dc?.readyState === 'open') {
      try {
        this.dc.send(JSON.stringify({ t: 'ready', transferId: this.readyId }))
      } catch {
        /* noop */
      }
    }
  }

  resetForMovie(transferId: string | null): void {
    if (!transferId) {
      this.reset()
      return
    }
    if (this.readyId && this.readyId !== transferId) this.reset()
    else if (this.meta && this.meta.transferId !== transferId) this.reset()
  }

  private resetStreamState(): void {
    if (this.streamTimer) {
      clearTimeout(this.streamTimer)
      this.streamTimer = null
    }
    this.streamUrl = null
    this.streamReady = false
  }

  reset(): void {
    this.generation += 1
    this.resetStreamState()
    const sink = this.sink
    this.sink = null
    if (sink) void sink.dispose()
    if (this.readyUrl) {
      try {
        URL.revokeObjectURL(this.readyUrl)
      } catch {
        /* noop */
      }
    }
    this.readyUrl = null
    this.readyId = null
    this.meta = null
    this.queue = []
    this.written = 0
    this.received = 0
    this.lastAck = 0
    this.speed = 0
    this.speedBytes = 0
    this.finalizing = false
    this.priority = null
    this.pendingPut = null
    this.status = 'idle'
    this.error = undefined
    this.emit(true)
  }

  dispose(): void {
    this.detachChannel()
    this.reset()
    this.listeners = {}
  }

  private detachChannel(): void {
    if (this.dc) {
      this.dc.onmessage = null
      this.dc.onclose = null
    }
    this.dc = null
  }

  private send(data: unknown): void {
    if (!this.dc || this.dc.readyState !== 'open') return
    try {
      this.dc.send(JSON.stringify(data))
    } catch {
      /* noop */
    }
  }

  private handleControl(raw: string): void {
    let msg: Record<string, unknown> | null = null
    try {
      msg = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return
    }
    if (!msg) return
    if (msg.t === 'put') {
      const offset = Number(msg.offset)
      const end = Number(msg.end)
      if (!Number.isFinite(offset) || !Number.isFinite(end) || end <= offset) return
      if (!this.priority) this.priority = { start: offset, end }
      this.pendingPut = offset
      return
    }
    if (msg.t !== 'meta') return

    const meta: MovieMeta = {
      name: String(msg.name || 'movie'),
      size: Math.max(0, Number(msg.size) || 0),
      mime: String(msg.mime || 'video/mp4'),
      totalChunks: Math.max(0, Number(msg.totalChunks) || 0),
      chunkSize: Math.max(1, Number(msg.chunkSize) || CHUNK_SIZE),
      transferId: String(msg.transferId || ''),
      duration: msg.duration == null ? null : Number(msg.duration),
      width: msg.width == null ? null : Number(msg.width),
      height: msg.height == null ? null : Number(msg.height),
    }
    if (!meta.transferId || meta.size <= 0) return

    if (this.status === 'ready' && this.readyId === meta.transferId) {
      this.announceIfReady()
      return
    }

    if (this.meta?.transferId === meta.transferId && (this.status === 'downloading' || this.status === 'waiting')) {
      // Duplicate meta on the same transfer (e.g. channel resend) — keep going.
      return
    }

    void this.beginTransfer(meta)
  }

  private async beginTransfer(meta: MovieMeta): Promise<void> {
    const token = ++this.generation
    this.resetStreamState()
    const previous = this.sink
    this.sink = null
    if (previous) void previous.dispose()
    if (this.readyId && this.readyId !== meta.transferId) {
      if (this.readyUrl) {
        try {
          URL.revokeObjectURL(this.readyUrl)
        } catch {
          /* noop */
        }
      }
      this.readyUrl = null
      this.readyId = null
    }
    this.meta = meta
    this.queue = []
    this.written = 0
    this.received = 0
    this.lastAck = 0
    this.finalizing = false
    this.priority = null
    this.pendingPut = null
    this.speed = 0
    this.speedBytes = 0
    this.speedAt = Date.now()
    this.status = 'waiting'
    this.error = undefined
    this.emit(true)

    let sink: Sink
    try {
      sink = await createSink(meta.transferId)
    } catch (err) {
      if (token !== this.generation) return
      this.status = 'error'
      this.error = 'Could not open a cache for this movie.'
      this.emit(true)
      return
    }

    if (token !== this.generation || !this.dc) {
      void sink.dispose()
      return
    }

    this.sink = sink
    this.status = 'downloading'
    this.speedAt = Date.now()
    this.emit(true)
    this.send({ t: 'want', transferId: meta.transferId })
  }

  private handleChunk(buffer: ArrayBuffer): void {
    if (!this.meta || !this.sink || this.status !== 'downloading') return
    if (this.received + buffer.byteLength > this.meta.size + 1) return
    this.received += buffer.byteLength
    this.queue.push(buffer)
    void this.drain()
  }

  /**
   * Write an out-of-order chunk (the MP4 tail) into a sidecar cache file. It is
   * not counted toward the sequential progress; the normal transfer still sends
   * every byte so the final cache is complete.
   */
  private async writePriority(offset: number, buffer: ArrayBuffer): Promise<void> {
    const sink = this.sink
    const priority = this.priority
    if (!sink?.writeAt || !priority || this.status !== 'downloading') return
    if (offset < priority.start || offset >= priority.end) return
    try {
      await sink.writeAt(offset - priority.start, buffer)
    } catch {
      // The sequential copy follows later, so a failed early write is harmless.
    }
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    const token = this.generation
    try {
      while (this.queue.length > 0 && this.sink && token === this.generation) {
        const chunk = this.queue.shift()
        if (!chunk) continue
        const length = chunk.byteLength
        await this.sink.write(chunk)
        this.written += length
        this.speedBytes += length

        if (!this.streamReady) this.maybeStream()

        const now = Date.now()
        if (this.written - this.lastAck >= ACK_EVERY) {
          this.lastAck = this.written
          this.send({ t: 'ack', bytes: this.written })
        }
        if (now - this.speedAt >= 800) {
          this.speed = (this.speedBytes / (now - this.speedAt)) * 1000
          this.speedBytes = 0
          this.speedAt = now
        }
        this.emit(false)

        if (this.written >= (this.meta?.size ?? 0) && !this.finalizing) {
          this.finalizing = true
          await this.finalize(token)
        }
      }
    } catch {
      if (token === this.generation) {
        this.status = 'error'
        this.error = 'Writing the movie cache failed. Try again.'
        this.emit(true)
      }
    } finally {
      this.draining = false
      if (this.queue.length > 0 && token === this.generation) void this.drain()
    }
  }

  private streamThreshold(total: number): number {
    return Math.min(total, Math.max(STREAM_MIN_BYTES, Math.min(STREAM_MAX_BYTES, total * STREAM_FRACTION)))
  }

  private maybeStream(): void {
    const meta = this.meta
    if (!meta || this.streamReady || !this.sink?.streamable || this.status === 'ready') return
    if (this.written < this.streamThreshold(meta.size)) return

    if (!isStreamCacheReady()) {
      if (!this.streamTimer) {
        this.streamTimer = setTimeout(() => {
          this.streamTimer = null
          this.maybeStream()
        }, 500)
      }
      return
    }

    this.streamReady = true
    this.streamUrl = makeStreamUrl(meta, this.priority)
    this.emit(true)
  }

  private async finalize(token: number): Promise<void> {
    const sink = this.sink
    const meta = this.meta
    if (!sink || !meta) return
    if (this.streamTimer) {
      clearTimeout(this.streamTimer)
      this.streamTimer = null
    }
    try {
      // A background tab can delay the streaming-threshold timer. At 100% the
      // cache is complete, so never materialise a huge blob when the OPFS
      // stream is available.
      if (!this.streamReady && sink.streamable && isStreamCacheReady()) {
        if (this.streamTimer) {
          clearTimeout(this.streamTimer)
          this.streamTimer = null
        }
        this.streamReady = true
        this.streamUrl = makeStreamUrl(meta, this.priority)
      }
      const useStream = Boolean(this.streamReady && this.streamUrl)
      let blob: Blob | null = null
      if (useStream) {
        // Close the OPFS writer so the tail sidecar is flushed, but never
        // materialise the whole movie into a blob: large files exceed the
        // renderer's blob memory limit (ERR_BLOB_OUT_OF_MEMORY). The service
        // worker keeps serving ranges straight from the closed OPFS file.
        await sink.seal()
      } else {
        blob = await sink.finish(meta.mime)
      }
      if (token !== this.generation) return
      if (this.readyUrl) {
        try {
          URL.revokeObjectURL(this.readyUrl)
        } catch {
          /* noop */
        }
      }
      this.readyUrl = !useStream && blob ? URL.createObjectURL(blob) : null
      this.readyId = meta.transferId
      this.status = 'ready'
      this.speed = 0
      this.received = meta.size
      this.written = meta.size
      this.lastAck = meta.size
      this.send({ t: 'ack', bytes: meta.size })
      this.emit(true)
    } catch {
      if (token !== this.generation) return
      this.status = 'error'
      this.error = 'Could not finalize the cached movie.'
      this.emit(true)
    }
  }

  private emit(force: boolean): void {
    const listener = this.listeners.onState
    if (!listener) return
    const now = Date.now()
    if (!force && now - this.lastEmitAt < 280) return
    this.lastEmitAt = now
    const total = this.meta?.size ?? 0
    const progress = total > 0 ? Math.min(1, this.written / total) : 0
    listener({
      status: this.status,
      progress,
      received: this.written,
      total,
      speed: this.speed,
      transferId: this.meta?.transferId ?? this.readyId ?? null,
      name: this.meta?.name,
      size: this.meta?.size,
      error: this.error,
      streamReady: this.streamReady || this.status === 'ready',
    })
  }
}

export function makeMovieMeta(file: File, info: { duration?: number; width?: number; height?: number }): MovieMeta {
  return {
    name: file.name,
    size: file.size,
    mime: file.type || 'video/mp4',
    chunkSize: CHUNK_SIZE,
    totalChunks: Math.ceil(file.size / CHUNK_SIZE),
    transferId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    duration: info.duration ?? null,
    width: info.width ?? null,
    height: info.height ?? null,
  }
}

export const PRELOAD_IDLE: PreloadSnapshot = {
  status: 'idle',
  progress: 0,
  received: 0,
  total: 0,
  speed: 0,
  transferId: null,
  streamReady: false,
}
