import type { MovieMeta } from '../types'

const STREAM_PREFIX = '/__cinesync_stream__/'
let ready = false
let readyPromise: Promise<boolean> | null = null

/**
 * Register the range-streaming service worker. It serves a virtual URL that
 * reads the growing OPFS cache, so a video element can start before the full
 * file has arrived.
 *
 * The worker is intentionally updated eagerly. A stale worker from an older
 * build cannot answer the probe below (and may lack the tail-cache support),
 * so we force an update check and wait for the new worker to claim this page.
 */
export function initStreamCache(): Promise<boolean> {
  if (readyPromise) return readyPromise
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    readyPromise = Promise.resolve(false)
    return readyPromise
  }

  const waitForController = (timeout: number) =>
    new Promise<void>((resolve) => {
      if (navigator.serviceWorker.controller) return resolve()
      const timer = setTimeout(resolve, timeout)
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
    })

  readyPromise = navigator.serviceWorker
    .register('/cinesync-sw.js', { scope: '/', updateViaCache: 'none' })
    .then(async (registration) => {
      try {
        await registration.update()
      } catch {
        /* offline or no update available */
      }

      const pending = registration.installing || registration.waiting
      if (pending) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 5000)
          const done = () => {
            if (pending.state === 'activated') {
              clearTimeout(timer)
              resolve()
            }
          }
          pending.addEventListener('statechange', done)
          done()
        })
      }

      await navigator.serviceWorker.ready
      if (!navigator.serviceWorker.controller) await waitForController(3000)
      if (!navigator.serviceWorker.controller) return false

      // The worker must be able to read OPFS, not just be registered. Some
      // browsers expose OPFS on the page but not inside a service worker; in
      // that case the virtual stream URL would never produce bytes, so fall
      // back to waiting for the normal cached blob instead.
      for (let attempt = 0; attempt < 8; attempt += 1) {
        try {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), 2500)
          const response = await fetch(`${STREAM_PREFIX}__probe__?t=${Date.now()}`, {
            cache: 'no-store',
            signal: controller.signal,
          })
          clearTimeout(timer)
          if (response.status === 204) {
            ready = true
            return true
          }
          if (response.status === 503) {
            // The worker is running but OPFS is unavailable to it.
            ready = false
            return false
          }
          if (response.status === 400) {
            // An older CineSync worker answered, which proves a worker is
            // intercepting stream URLs even though it predates the probe.
            ready = true
            return true
          }
        } catch {
          /* retry */
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      ready = false
      return false
    })
    .catch(() => false)

  return readyPromise
}

export function isStreamCacheReady(): boolean {
  return ready
}

export function canStreamFromCache(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
}

export function makeStreamUrl(meta: MovieMeta, priority?: { start: number; end: number } | null): string {
  const params = new URLSearchParams({
    size: String(meta.size),
    mime: meta.mime || 'application/octet-stream',
  })
  if (priority && priority.end > priority.start) {
    params.set('prioStart', String(priority.start))
    params.set('prioEnd', String(priority.end))
  }
  return `${STREAM_PREFIX}${encodeURIComponent(meta.transferId)}?${params.toString()}`
}
