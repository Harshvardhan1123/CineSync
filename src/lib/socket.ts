import { io, type Socket } from 'socket.io-client'

export const socket: Socket = io({
  autoConnect: true,
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionDelay: 400,
  reconnectionDelayMax: 3000,
  timeout: 8000,
})

let clockOffset = 0
let bestRtt = Number.POSITIVE_INFINITY

export function serverNow(): number {
  return Date.now() + clockOffset
}

export function getClockOffset(): number {
  return clockOffset
}

export function emitAck<T = unknown>(event: string, payload: unknown, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error(`${event} timed out`))
    }, timeoutMs)

    socket.timeout(timeoutMs).emit(event, payload, (err: Error | null, response: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(response)
    })
  })
}

/** Estimates the server clock using the lowest-RTT of a few pings. */
export async function syncClock(samples = 3): Promise<number> {
  bestRtt = Number.POSITIVE_INFINITY
  for (let i = 0; i < samples; i += 1) {
    const t0 = Date.now()
    try {
      const res = await emitAck<{ t0: number; t1: number }>('clock:sync', { t0 }, 4000)
      const t3 = Date.now()
      const rtt = t3 - t0
      if (rtt < bestRtt) {
        bestRtt = rtt
        clockOffset = res.t1 - (res.t0 + t3) / 2
      }
    } catch {
      /* keep previous offset */
    }
    if (i < samples - 1) await new Promise((r) => setTimeout(r, 80))
  }
  return clockOffset
}

export function ensureConnected(timeoutMs = 9000): Promise<void> {
  if (socket.connected) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('connect', onConnect)
      reject(new Error('Could not reach the CineSync server.'))
    }, timeoutMs)
    const onConnect = () => {
      clearTimeout(timer)
      resolve()
    }
    socket.once('connect', onConnect)
    socket.connect()
  })
}
