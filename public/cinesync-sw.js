/* CineSync streaming cache service worker.
 *
 * The receiver writes the movie into OPFS in 64 KB packets. This worker exposes
 * that growing file as a normal HTTP resource with byte-range support, so the
 * <video> element can start as soon as the first packets land and keep reading
 * while the rest of the movie is cached in the background.
 *
 * Non-"faststart" MP4 files keep their `moov` metadata at the end. The host
 * sends that tail early into a sidecar `.pre` file; requests inside that range
 * are served from there so the browser can parse metadata immediately.
 */

const STREAM_PREFIX = '/__cinesync_stream__/'
const CACHE_DIR = 'cinesync-cache'
const READ_AHEAD = 1024 * 1024
const POLL_MS = 120
const STALL_MS = 60_000

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || !url.pathname.startsWith(STREAM_PREFIX)) return
  event.respondWith(handleStream(event.request, url))
})

async function cacheFile(name) {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle(CACHE_DIR, { create: true })
  const handle = await dir.getFileHandle(name, { create: true })
  return handle.getFile()
}

function parseRange(header, size) {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim())
  if (!match) return null
  const rawStart = match[1]
  const rawEnd = match[2]
  if (!rawStart && !rawEnd) return { invalid: true }

  let start
  let end
  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true }
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
    return { invalid: true }
  }
  return { start, end }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Serve the requested byte range from the growing sequential cache and/or the
 * early tail cache.
 *
 * Sequential writes are contiguous from byte zero, so the `.bin` file is always
 * valid for any offset below its size. Prefer it whenever it covers the offset,
 * and fall back to the `.pre` sidecar only for the tail that has not been
 * reached sequentially yet. That way playback never depends on the sidecar once
 * the main cache has caught up. Waits (rather than returning holes) until the
 * required bytes have landed.
 */
function streamBody(name, start, end, size, priority) {
  let offset = start
  let cancelled = false
  let lastAvailable = -1
  let lastGrowth = Date.now()

  return new ReadableStream({
    async pull(controller) {
      while (!cancelled) {
        let source = null

        try {
          const seq = await cacheFile(name)
          if (offset < seq.size) source = { file: seq, base: 0, limit: Math.min(seq.size, size) }
        } catch {
          /* not created yet */
        }

        if (!source && priority && offset >= priority.start && offset < priority.end) {
          try {
            const pre = await cacheFile(priority.name)
            if (pre.size > offset - priority.start) {
              source = {
                file: pre,
                base: priority.start,
                limit: Math.min(priority.end, priority.start + pre.size),
              }
            }
          } catch {
            /* sidecar not created yet */
          }
        }

        const available = source ? source.limit : 0
        if (available !== lastAvailable) {
          lastAvailable = available
          lastGrowth = Date.now()
        }

        if (source) {
          const take = Math.min(end + 1, source.limit, offset + READ_AHEAD)
          if (take > offset) {
            try {
              const buffer = await source.file.slice(offset - source.base, take - source.base).arrayBuffer()
              if (cancelled) return
              offset = take
              controller.enqueue(new Uint8Array(buffer))
              return
            } catch {
              await sleep(POLL_MS)
              continue
            }
          }
        }

        if (offset > end) {
          controller.close()
          return
        }

        if (lastAvailable >= size && offset >= lastAvailable) {
          controller.error(new Error('Cached movie ended unexpectedly'))
          return
        }

        if (Date.now() - lastGrowth > STALL_MS) {
          controller.error(new Error('Movie cache stalled'))
          return
        }

        await sleep(POLL_MS)
      }
    },
    cancel() {
      cancelled = true
    },
  })
}

async function handleStream(request, url) {
  const transferId = decodeURIComponent(url.pathname.slice(STREAM_PREFIX.length))

  // Registration probe: prove that OPFS is readable from the service-worker
  // context before the app starts handing video elements virtual stream URLs.
  if (transferId === '__probe__') {
    try {
      const root = await navigator.storage.getDirectory()
      await root.getDirectoryHandle(CACHE_DIR, { create: true })
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    } catch {
      return new Response('OPFS unavailable in service worker', {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      })
    }
  }

  const size = Number(url.searchParams.get('size')) || 0
  const mime = url.searchParams.get('mime') || 'application/octet-stream'
  if (!transferId || size <= 0) {
    return new Response('Invalid movie stream', { status: 400 })
  }

  const rawPrioStart = url.searchParams.get('prioStart')
  const rawPrioEnd = url.searchParams.get('prioEnd')
  let priority = null
  if (rawPrioStart !== null && rawPrioEnd !== null) {
    const prioStart = Number(rawPrioStart)
    const prioEnd = Number(rawPrioEnd)
    if (Number.isFinite(prioStart) && Number.isFinite(prioEnd) && prioStart >= 0 && prioEnd > prioStart && prioEnd <= size) {
      priority = { start: prioStart, end: prioEnd, name: `${transferId}.pre` }
    }
  }

  const range = parseRange(request.headers.get('range'), size)
  if (range && range.invalid) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' },
    })
  }

  const start = range ? range.start : 0
  const end = range ? range.end : size - 1
  const headers = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Content-Length': String(end - start + 1),
    'Cross-Origin-Resource-Policy': 'same-origin',
  }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`

  if (request.method === 'HEAD') {
    return new Response(null, { status: range ? 206 : 200, headers })
  }

  const name = `${transferId}.bin`
  try {
    await cacheFile(name)
  } catch {
    return new Response('Movie cache is not ready', { status: 404 })
  }

  return new Response(streamBody(name, start, end, size, priority), {
    status: range ? 206 : 200,
    headers,
  })
}
