/**
 * Dedicated worker that owns an OPFS file with a synchronous access handle.
 *
 * A regular `createWritable()` stream hides the file contents until it is
 * closed, which makes it impossible for the service worker to stream a movie
 * that is still downloading. A synchronous access handle writes at arbitrary
 * offsets and flushes while the file is open, so the SW can read every chunk
 * as soon as it lands on disk.
 */

interface SyncAccessHandle {
  write(buffer: Uint8Array, options?: { at?: number }): number
  truncate(size: number): void
  getSize(): number
  flush(): void
  close(): void
}

interface OpfsFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>
}

interface OpfsDirHandle {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandle>
  removeEntry(name: string): Promise<void>
}

interface Request {
  id: number
  op: 'open' | 'write' | 'close' | 'remove'
  name: string
  offset?: number
  buffer?: ArrayBuffer
}

interface Reply {
  id: number
  ok: boolean
  size?: number
  error?: string
}

const worker = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null
  postMessage: (message: Reply) => void
}

const CACHE_DIR = 'cinesync-cache'
const FLUSH_EVERY = 512 * 1024
const handles = new Map<string, SyncAccessHandle>()
const lastFlush = new Map<string, number>()

async function cacheDir(): Promise<OpfsDirHandle> {
  const storage = navigator.storage as unknown as { getDirectory: () => Promise<{ getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDirHandle> }> }
  const root = await storage.getDirectory()
  return root.getDirectoryHandle(CACHE_DIR, { create: true })
}

async function openFile(name: string): Promise<number> {
  const previous = handles.get(name)
  if (previous) {
    try {
      previous.close()
    } catch {
      /* noop */
    }
    handles.delete(name)
  }
  const dir = await cacheDir()
  const file = await dir.getFileHandle(name, { create: true })
  const access = await file.createSyncAccessHandle()
  access.truncate(0)
  handles.set(name, access)
  lastFlush.set(name, 0)
  return access.getSize()
}

async function writeFile(name: string, offset: number, buffer: ArrayBuffer): Promise<number> {
  const access = handles.get(name)
  if (!access) throw new Error('Cache file is not open')
  const view = new Uint8Array(buffer)
  let written = 0
  while (written < view.byteLength) {
    const count = access.write(view.subarray(written), { at: offset + written })
    if (!count) throw new Error('OPFS write returned zero bytes')
    written += count
  }
  const size = access.getSize()
  const flushed = lastFlush.get(name) ?? 0
  if (size - flushed >= FLUSH_EVERY) {
    access.flush()
    lastFlush.set(name, size)
  }
  return size
}

function closeFile(name: string): number {
  const access = handles.get(name)
  if (!access) return 0
  const size = access.getSize()
  try {
    access.flush()
  } catch {
    /* noop */
  }
  try {
    access.close()
  } catch {
    /* noop */
  }
  handles.delete(name)
  lastFlush.delete(name)
  return size
}

async function removeFile(name: string): Promise<void> {
  closeFile(name)
  try {
    const dir = await cacheDir()
    await dir.removeEntry(name)
  } catch {
    /* noop */
  }
}

worker.onmessage = async (event: MessageEvent<Request>) => {
  const msg = event.data
  if (!msg || typeof msg.id !== 'number') return
  try {
    if (msg.op === 'open') {
      const size = await openFile(msg.name)
      worker.postMessage({ id: msg.id, ok: true, size })
    } else if (msg.op === 'write') {
      if (!msg.buffer) throw new Error('Missing chunk')
      const size = await writeFile(msg.name, Number(msg.offset) || 0, msg.buffer)
      worker.postMessage({ id: msg.id, ok: true, size })
    } else if (msg.op === 'close') {
      const size = closeFile(msg.name)
      worker.postMessage({ id: msg.id, ok: true, size })
    } else if (msg.op === 'remove') {
      await removeFile(msg.name)
      worker.postMessage({ id: msg.id, ok: true })
    } else {
      throw new Error('Unknown operation')
    }
  } catch (error) {
    worker.postMessage({
      id: msg.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
