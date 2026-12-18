import express from 'express'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { Server } from 'socket.io'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 3001)
const ROOM_TTL_MS = 12 * 60 * 60 * 1000
const RECONNECT_GRACE_MS = 25_000
const MAX_MEMBERS = 8
const MAX_CHAT = 250

const app = express()
const httpServer = createServer(app)
const io = new Server(httpServer, {
  maxHttpBufferSize: 1e6,
  cors: { origin: true, credentials: true },
  // Background tabs throttle timers to roughly once a minute in Chrome. Give
  // heartbeats enough slack that a host/guest waiting on a long cache doesn't
  // get dropped (and have the transfer reset) while the tab is hidden.
  pingInterval: 25_000,
  pingTimeout: 120_000,
})

/** @type {Map<string, Room>} */
const rooms = new Map()
/** socket.id -> { code, key } */
const socketMeta = new Map()

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const REACTION_SET = new Set(['👍', '❤️', '😂', '😮', '🔥', '🎉', '😭', '🍿', '👏', '💀', '🤯'])

function makeCode() {
  let code = ''
  for (let i = 0; i < 6; i += 1) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]
  }
  return rooms.has(code) ? makeCode() : code
}

function cleanName(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24)
}

function cleanKey(value) {
  return String(value || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 64)
}

function memberView(room, m) {
  return {
    key: m.key,
    socketId: m.socketId,
    name: m.name,
    isHost: m.key === room.hostKey,
    micOn: m.micOn,
    camOn: m.camOn,
    preload: m.preload,
    ready: m.ready,
    streamReady: m.streamReady,
    transferId: m.transferId,
    online: m.online,
  }
}

function memberList(room) {
  return [...room.members.values()].map((m) => memberView(room, m))
}

function membersBroadcast(room) {
  io.to(room.code).emit('room:members', memberList(room))
}

function pushChat(room, message) {
  const msg = {
    id: message.id || crypto.randomUUID(),
    at: Date.now(),
    ...message,
  }
  room.chat.push(msg)
  if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT)
  io.to(room.code).emit('chat:message', msg)
  return msg
}

function systemChat(room, text) {
  return pushChat(room, { kind: 'system', text })
}

function roomState(room, selfKey) {
  return {
    ok: true,
    code: room.code,
    hostKey: room.hostKey,
    selfKey,
    members: memberList(room),
    movie: room.movie,
    playback: room.playback,
    chat: room.chat,
  }
}

function removeMember(room, key, reason = 'left') {
  const member = room.members.get(key)
  if (!member) return
  room.members.delete(key)
  const timer = room.offlineTimers.get(key)
  if (timer) {
    clearTimeout(timer)
    room.offlineTimers.delete(key)
  }
  const oldSocket = io.sockets.sockets.get(member.socketId)
  if (oldSocket) {
    oldSocket.leave(room.code)
    socketMeta.delete(oldSocket.id)
  }
  io.to(room.code).emit('peer:left', { key })
  membersBroadcast(room)

  if (key === room.hostKey) {
    closeRoom(room, 'The host ended the session.')
    return
  }

  if (reason === 'timeout') {
    systemChat(room, `${member.name} left the party.`)
  } else {
    systemChat(room, `${member.name} left the party.`)
  }

  if (room.members.size === 0) {
    rooms.delete(room.code)
  }
}

function closeRoom(room, reason) {
  io.to(room.code).emit('room:closed', { reason })
  for (const member of room.members.values()) {
    const timer = room.offlineTimers.get(member.key)
    if (timer) clearTimeout(timer)
    const s = io.sockets.sockets.get(member.socketId)
    if (s) {
      s.leave(room.code)
      socketMeta.delete(s.id)
    }
  }
  room.members.clear()
  rooms.delete(room.code)
}

function resolveMatchingRequests(room, playing) {
  const action = playing ? 'play' : 'pause'
  for (const request of room.requests.values()) {
    if (request.status !== 'pending' || request.action !== action) continue
    request.status = 'accepted'
    const chat = room.chat.find((m) => m.kind === 'request' && m.requestId === request.id)
    if (chat) {
      chat.status = 'accepted'
      io.to(room.code).emit('chat:update', { id: chat.id, status: 'accepted' })
    }
    io.to(room.code).emit('request:resolved', { id: request.id, status: 'accepted' })
  }
}

function getContext(socket) {
  const meta = socketMeta.get(socket.id)
  if (!meta) return null
  const room = rooms.get(meta.code)
  if (!room) return null
  const member = room.members.get(meta.key)
  if (!member || member.socketId !== socket.id) return null
  return { room, member, key: meta.key }
}

function isHost(ctx) {
  return ctx && ctx.member.key === ctx.room.hostKey
}

function ack(cb, payload) {
  if (typeof cb === 'function') cb(payload)
}

io.on('connection', (socket) => {
  socket.on('clock:sync', ({ t0 } = {}, cb) => {
    ack(cb, { t0: Number(t0) || 0, t1: Date.now() })
  })

  socket.on('room:create', (payload = {}, cb) => {
    const key = cleanKey(payload.key)
    const name = cleanName(payload.name)
    if (!key) return ack(cb, { ok: false, error: 'Missing client key. Please reload.' })
    if (!name) return ack(cb, { ok: false, error: 'Please enter your name.' })

    const existing = socketMeta.get(socket.id)
    if (existing) socket.leave(existing.code)

    const code = makeCode()
    /** @type {Room} */
    const room = {
      code,
      hostKey: key,
      members: new Map(),
      movie: null,
      playback: { playing: false, position: 0, at: Date.now() },
      chat: [],
      requests: new Map(),
      offlineTimers: new Map(),
      createdAt: Date.now(),
      lastActivity: Date.now(),
    }
    const member = {
      key,
      socketId: socket.id,
      name,
      micOn: false,
      camOn: false,
      preload: 0,
      ready: false,
      streamReady: false,
      transferId: null,
      online: true,
    }
    room.members.set(key, member)
    rooms.set(code, room)
    socket.join(code)
    socketMeta.set(socket.id, { code, key })

    ack(cb, roomState(room, key))
    systemChat(room, `${name} started the room.`)
  })

  socket.on('room:join', (payload = {}, cb) => {
    const code = String(payload.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
    const key = cleanKey(payload.key)
    const name = cleanName(payload.name)
    const haveTransferId = payload.haveTransferId ? String(payload.haveTransferId).slice(0, 64) : null
    if (!code) return ack(cb, { ok: false, error: 'Enter a room code.' })
    if (!key) return ack(cb, { ok: false, error: 'Missing client key. Please reload.' })
    if (!name) return ack(cb, { ok: false, error: 'Please enter your name.' })

    const room = rooms.get(code)
    if (!room) return ack(cb, { ok: false, error: 'That room does not exist (or already ended).' })

    const existing = room.members.get(key)
    if (existing) {
      // Reconnect: same browser tab identity, possibly a brand new socket.
      const timer = room.offlineTimers.get(key)
      if (timer) {
        clearTimeout(timer)
        room.offlineTimers.delete(key)
      }
      if (existing.socketId !== socket.id) {
        const stale = io.sockets.sockets.get(existing.socketId)
        if (stale) {
          stale.emit('session:replaced')
          stale.leave(code)
          socketMeta.delete(stale.id)
        }
      }
      existing.socketId = socket.id
      existing.name = name
      existing.online = true
      existing.preload = 0
      existing.ready = Boolean(room.movie && haveTransferId && haveTransferId === room.movie.transferId)
      existing.streamReady = existing.ready
      existing.transferId = existing.ready ? haveTransferId : null
      socket.join(code)
      socketMeta.set(socket.id, { code, key })
      room.lastActivity = Date.now()

      ack(cb, { ...roomState(room, key), reconnected: true })
      socket.to(code).emit('peer:joined', { member: memberView(room, existing), reconnect: true })
      membersBroadcast(room)
      return
    }

    if (room.members.size >= MAX_MEMBERS) {
      return ack(cb, { ok: false, error: `This room is full (max ${MAX_MEMBERS} people).` })
    }

    const member = {
      key,
      socketId: socket.id,
      name,
      micOn: Boolean(payload.micOn),
      camOn: Boolean(payload.camOn),
      preload: 0,
      ready: false,
      streamReady: false,
      transferId: null,
      online: true,
    }
    room.members.set(key, member)
    socket.join(code)
    socketMeta.set(socket.id, { code, key })
    room.lastActivity = Date.now()

    ack(cb, roomState(room, key))
    socket.to(code).emit('peer:joined', { member: memberView(room, member), reconnect: false })
    membersBroadcast(room)
    systemChat(room, `${name} joined the party.`)
  })

  socket.on('room:leave', () => {
    const meta = socketMeta.get(socket.id)
    if (!meta) return
    const room = rooms.get(meta.code)
    socketMeta.delete(socket.id)
    if (!room) return
    socket.leave(room.code)
    removeMember(room, meta.key)
  })

  socket.on('room:movie', (payload = {}, cb) => {
    const ctx = getContext(socket)
    if (!ctx) return ack(cb, { ok: false, error: 'Not in a room.' })
    if (!isHost(ctx)) return ack(cb, { ok: false, error: 'Only the host can choose the movie.' })

    const meta = payload.movie
    if (!meta || !meta.transferId || !meta.name) return ack(cb, { ok: false, error: 'Invalid movie.' })

    const movie = {
      name: String(meta.name).slice(0, 180),
      size: Math.max(0, Number(meta.size) || 0),
      mime: String(meta.mime || 'video/mp4').slice(0, 80),
      totalChunks: Math.max(0, Number(meta.totalChunks) || 0),
      chunkSize: Math.max(0, Number(meta.chunkSize) || 0),
      transferId: String(meta.transferId).slice(0, 64),
      duration: Number.isFinite(Number(meta.duration)) ? Number(meta.duration) : null,
      width: Number(meta.width) || null,
      height: Number(meta.height) || null,
    }

    ctx.room.movie = movie
    ctx.room.playback = { playing: false, position: 0, at: Date.now() }
    for (const m of ctx.room.members.values()) {
      m.preload = 0
      m.ready = false
      m.streamReady = false
      m.transferId = null
    }
    ctx.room.lastActivity = Date.now()

    io.to(ctx.room.code).emit('room:movie', { movie })
    membersBroadcast(ctx.room)
    io.to(ctx.room.code).emit('playback:state', ctx.room.playback)
    systemChat(ctx.room, `🎬 ${ctx.member.name} loaded “${movie.name}”.`)
    ack(cb, { ok: true })
  })

  socket.on('movie:clear', () => {
    const ctx = getContext(socket)
    if (!ctx || !isHost(ctx)) return
    ctx.room.movie = null
    ctx.room.playback = { playing: false, position: 0, at: Date.now() }
    for (const m of ctx.room.members.values()) {
      m.preload = 0
      m.ready = false
      m.streamReady = false
      m.transferId = null
    }
    io.to(ctx.room.code).emit('room:movie', { movie: null })
    membersBroadcast(ctx.room)
    io.to(ctx.room.code).emit('playback:state', ctx.room.playback)
  })

  socket.on('playback:update', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx || !isHost(ctx)) return
    if (!ctx.room.movie) return
    const playing = Boolean(payload.playing)
    const position = Math.max(0, Number(payload.position) || 0)
    const state = { playing, position, at: Date.now() }
    ctx.room.playback = state
    ctx.room.lastActivity = Date.now()
    io.to(ctx.room.code).emit('playback:state', state)
    resolveMatchingRequests(ctx.room, playing)
  })

  socket.on('room:transfer-host', (payload = {}, cb) => {
    const ctx = getContext(socket)
    if (!ctx || !isHost(ctx)) {
      return ack(cb, { ok: false, error: 'Only the host can transfer ownership.' })
    }
    const targetKey = cleanKey(payload.key)
    if (!targetKey || targetKey === ctx.member.key) {
      return ack(cb, { ok: false, error: 'Pick another member of the room.' })
    }
    const target = ctx.room.members.get(targetKey)
    if (!target || !target.online) {
      return ack(cb, { ok: false, error: 'That member is not online right now.' })
    }
    if (
      ctx.room.movie &&
      !(target.ready && target.transferId === ctx.room.movie.transferId)
    ) {
      return ack(cb, { ok: false, error: 'That member is still caching the movie.' })
    }

    // The outgoing host always holds the complete movie; reflect that so the
    // cache gate keeps working correctly for the new host.
    if (ctx.room.movie) {
      ctx.member.ready = true
      ctx.member.preload = 1
      ctx.member.streamReady = true
      ctx.member.transferId = ctx.room.movie.transferId
      target.ready = true
      target.preload = 1
      target.streamReady = true
      target.transferId = ctx.room.movie.transferId
    }

    ctx.room.hostKey = targetKey
    ctx.room.lastActivity = Date.now()

    io.to(ctx.room.code).emit('room:host', { hostKey: targetKey })
    membersBroadcast(ctx.room)
    systemChat(ctx.room, `👑 ${ctx.member.name} handed the host role to ${target.name}.`)
    ack(cb, { ok: true, hostKey: targetKey })
  })

  socket.on('signal', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx) return
    const to = String(payload.to || '')
    const data = payload.data
    if (!to || !data || typeof data !== 'object') return
    const type = data.type
    if (type !== 'offer' && type !== 'answer' && type !== 'candidate') return
    // Only relay signaling to another member of the same room.
    let target = null
    for (const member of ctx.room.members.values()) {
      if (member.socketId === to && member.online && member.key !== ctx.member.key) {
        target = member
        break
      }
    }
    if (!target) return
    io.to(target.socketId).emit('signal', {
      from: socket.id,
      fromKey: ctx.member.key,
      data,
    })
  })

  socket.on('media:state', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx) return
    ctx.member.micOn = Boolean(payload.micOn)
    ctx.member.camOn = Boolean(payload.camOn)
    membersBroadcast(ctx.room)
  })

  socket.on('preload:update', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx) return
    const { room, member } = ctx
    if (!room.movie) return
    if (String(payload.transferId || '') !== room.movie.transferId) return

    const progress = Math.max(0, Math.min(1, Number(payload.preload) || 0))
    member.preload = progress
    member.ready = Boolean(payload.ready)
    member.streamReady = Boolean(payload.streamReady) || member.ready
    member.transferId = member.ready ? room.movie.transferId : null
    room.lastActivity = Date.now()

    io.to(room.code).emit('preload:update', {
      key: member.key,
      preload: progress,
      ready: member.ready,
      streamReady: member.streamReady,
      transferId: member.transferId,
    })
  })

  socket.on('chat:send', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx) return
    const text = String(payload.text || '').replace(/\s+/g, ' ').trim().slice(0, 600)
    if (!text) return
    ctx.room.lastActivity = Date.now()
    pushChat(ctx.room, {
      kind: 'message',
      authorKey: ctx.member.key,
      authorName: ctx.member.name,
      text,
    })
  })

  socket.on('reaction:send', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx) return
    const emoji = String(payload.emoji || '')
    if (!REACTION_SET.has(emoji)) return
    io.to(ctx.room.code).emit('reaction', {
      id: crypto.randomUUID(),
      emoji,
      name: ctx.member.name,
      key: ctx.member.key,
      at: Date.now(),
    })
  })

  socket.on('request:create', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx || isHost(ctx)) return
    const action = payload.action === 'play' ? 'play' : payload.action === 'pause' ? 'pause' : null
    if (!action) return
    const request = {
      id: crypto.randomUUID(),
      action,
      memberKey: ctx.member.key,
      memberName: ctx.member.name,
      at: Date.now(),
      status: 'pending',
    }
    ctx.room.requests.set(request.id, request)
    const chat = pushChat(ctx.room, {
      kind: 'request',
      authorKey: ctx.member.key,
      authorName: ctx.member.name,
      text: `is asking to ${action} the movie`,
      action,
      requestId: request.id,
      status: 'pending',
    })
    const host = ctx.room.members.get(ctx.room.hostKey)
    if (host && host.online) {
      io.to(host.socketId).emit('request:new', { request, chatId: chat.id })
    }
    io.to(ctx.room.code).emit('request:created', { request, chatId: chat.id })
  })

  socket.on('request:resolve', (payload = {}) => {
    const ctx = getContext(socket)
    if (!ctx || !isHost(ctx)) return
    const request = ctx.room.requests.get(String(payload.id || ''))
    if (!request || request.status !== 'pending') return
    const status = payload.accept ? 'accepted' : 'declined'
    request.status = status
    const chat = ctx.room.chat.find((m) => m.kind === 'request' && m.requestId === request.id)
    if (chat) {
      chat.status = status
      io.to(ctx.room.code).emit('chat:update', { id: chat.id, status })
    }
    io.to(ctx.room.code).emit('request:resolved', { id: request.id, status })
  })

  socket.on('disconnect', () => {
    const meta = socketMeta.get(socket.id)
    if (!meta) return
    socketMeta.delete(socket.id)
    const room = rooms.get(meta.code)
    if (!room) return
    const member = room.members.get(meta.key)
    if (!member || member.socketId !== socket.id) return

    member.online = false
    membersBroadcast(room)
    io.to(room.code).emit('peer:left', { key: member.key })

    const timer = setTimeout(() => {
      const current = room.members.get(meta.key)
      if (!current || current.socketId !== socket.id || current.online) return
      removeMember(room, meta.key, 'timeout')
    }, RECONNECT_GRACE_MS)
    room.offlineTimers.set(meta.key, timer)
  })
})

// Periodic cleanup of abandoned rooms.
setInterval(() => {
  const now = Date.now()
  for (const room of rooms.values()) {
    if (now - room.lastActivity > ROOM_TTL_MS) {
      closeRoom(room, 'This room expired after a long idle period.')
    }
  }
}, 60_000).unref?.()

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, uptime: process.uptime() })
})

const dist = path.join(__dirname, '..', 'dist')
if (existsSync(dist)) {
  app.use(express.static(dist, { maxAge: '1h', index: false }))
  app.get('*', (_req, res) => {
    res.sendFile(path.join(dist, 'index.html'))
  })
}

// Render recommends generous keep-alive/header timeouts to avoid intermittent
// "Connection reset by peer" responses on long-lived connections.
httpServer.keepAliveTimeout = 120_000
httpServer.headersTimeout = 125_000

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  🎬 CineSync signaling server running on http://0.0.0.0:${PORT}\n`)
})
