import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { emitAck, ensureConnected, serverNow, socket, syncClock } from '../lib/socket'
import { HostTransfer, PRELOAD_IDLE, PreloadReceiver, makeMovieMeta } from '../lib/transfer'
import type {
  ChatMessage,
  JoinResult,
  Member,
  MovieMeta,
  PeerStatus,
  PlaybackRequest,
  PlaybackState,
  PreloadSnapshot,
  Reaction,
  RoomSummary,
  Toast,
  VideoInfo,
} from '../types'
import {
  clamp,
  copyText,
  describeMediaError,
  sanitizeCode,
  setRoomInUrl,
  uid,
} from '../lib/utils'

const CLIENT_KEY_STORAGE = 'cinesync:client-key'

function getClientKey(): string {
  try {
    const existing = sessionStorage.getItem(CLIENT_KEY_STORAGE)
    if (existing) return existing
    const fresh = uid()
    sessionStorage.setItem(CLIENT_KEY_STORAGE, fresh)
    return fresh
  } catch {
    return uid()
  }
}

function regenerateClientKey(): string {
  const fresh = uid()
  try {
    sessionStorage.setItem(CLIENT_KEY_STORAGE, fresh)
  } catch {
    /* noop */
  }
  return fresh
}

function getIceServers(): RTCIceServer[] {
  const raw = import.meta.env.VITE_ICE_SERVERS as string | undefined
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    } catch {
      /* fall through */
    }
  }
  return [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ]
}

const ICE_SERVERS = getIceServers()

type SignalData =
  | { type: 'offer'; sdp: RTCSessionDescriptionInit }
  | { type: 'answer'; sdp: RTCSessionDescriptionInit }
  | { type: 'candidate'; candidate: RTCIceCandidateInit }

interface PeerEntry {
  key: string
  member: Member
  pc: RTCPeerConnection
  dc: RTCDataChannel | null
  remoteStream: MediaStream
  candidates: RTCIceCandidateInit[]
  remoteDescriptionSet: boolean
  initiator: boolean
  retried: boolean
  retryTimer: ReturnType<typeof setTimeout> | null
}

interface PendingSignal {
  from: string
  fromKey: string
  data: SignalData
}

function probeVideo(url: string): Promise<VideoInfo> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    video.playsInline = true
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      video.removeAttribute('src')
      video.load()
      fn()
    }
    const timer = setTimeout(() => finish(() => reject(new Error('The video took too long to read.'))), 20_000)
    video.onloadedmetadata = () =>
      finish(() =>
        resolve({
          duration: Number.isFinite(video.duration) ? video.duration : 0,
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
        }),
      )
    video.onerror = () => finish(() => reject(new Error('Your browser cannot play this file.')))
    video.src = url
  })
}

function mapConnectionState(state: RTCPeerConnectionState): PeerStatus {
  if (state === 'connected') return 'connected'
  if (state === 'failed') return 'failed'
  if (state === 'disconnected' || state === 'closed') return 'disconnected'
  return 'connecting'
}

function snapshotRequestMember(request: PlaybackRequest, members: Member[]): Member | undefined {
  return members.find((m) => m.key === request.memberKey)
}

export function useWatchParty() {
  const [phase, setPhase] = useState<'lobby' | 'room'>('lobby')
  const [connection, setConnection] = useState<'connecting' | 'online' | 'offline'>(
    socket.connected ? 'online' : 'connecting',
  )
  const [joining, setJoining] = useState(false)
  const [self, setSelf] = useState<{ key: string; name: string } | null>(null)
  const [room, setRoom] = useState<RoomSummary | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [movie, setMovie] = useState<MovieMeta | null>(null)
  const [playback, setPlayback] = useState<PlaybackState>({ playing: false, position: 0, at: Date.now() })
  const [chat, setChat] = useState<ChatMessage[]>([])
  const [reactions, setReactions] = useState<Reaction[]>([])
  const [requests, setRequests] = useState<PlaybackRequest[]>([])
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [micOn, setMicOn] = useState(false)
  const [camOn, setCamOn] = useState(false)
  const [mediaError, setMediaError] = useState<string | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})
  const [peerStates, setPeerStates] = useState<Record<string, PeerStatus>>({})
  const [hostMovieUrl, setHostMovieUrl] = useState<string | null>(null)
  const [hostVideoInfo, setHostVideoInfo] = useState<VideoInfo | null>(null)
  const [peerMovieUrl, setPeerMovieUrl] = useState<string | null>(null)
  const [trackMovieUrl, setTrackMovieUrl] = useState<string | null>(null)
  const [preload, setPreload] = useState<PreloadSnapshot>(PRELOAD_IDLE)
  const [needsGesture, setNeedsGesture] = useState(false)
  const [hasStarted, setHasStarted] = useState(false)
  const hasStartedRef = useRef(false)
  const [movieLoaded, setMovieLoaded] = useState(false)
  const [videoPaused, setVideoPaused] = useState(true)
  const [videoTime, setVideoTime] = useState(0)
  const [videoDuration, setVideoDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [copied, setCopied] = useState<'code' | 'link' | null>(null)

  const keyRef = useRef(getClientKey())
  const nameRef = useRef('')
  const selfRef = useRef<{ key: string; name: string } | null>(null)
  const roomRef = useRef<RoomSummary | null>(null)
  const isHostRef = useRef(false)
  const membersRef = useRef<Member[]>([])
  const movieRef = useRef<MovieMeta | null>(null)
  const playbackRef = useRef<PlaybackState>({ playing: false, position: 0, at: Date.now() })
  const hostMovieUrlRef = useRef<string | null>(null)
  const peerMovieUrlRef = useRef<string | null>(null)
  const trackMovieUrlRef = useRef<string | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const hostFileRef = useRef<Blob | null>(null)
  const peersRef = useRef(new Map<string, PeerEntry>())
  const pendingSignalsRef = useRef<PendingSignal[]>([])
  const pendingCandidatesRef = useRef(new Map<string, RTCIceCandidateInit[]>())
  const joiningRef = useRef(false)
  const leavingRef = useRef(false)
  const mediaRequestRef = useRef<Promise<void> | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reactionTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>())
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const streamFailedRef = useRef(false)

  const hostTransfer = useMemo(() => new HostTransfer(), [])
  const receiver = useMemo(() => new PreloadReceiver(), [])

  const pushToast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = uid()
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4600)
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  /* ---------------------------------------------------------------- */
  /* State helpers that keep refs in sync with React state            */
  /* ---------------------------------------------------------------- */

  function applyMembers(list: Member[]) {
    membersRef.current = list
    setMembers(list)
  }

  function applyMovie(next: MovieMeta | null) {
    if (movieRef.current?.transferId !== next?.transferId) setTrackMovie(null)
    movieRef.current = next
    setMovie(next)
  }

  function applyPlayback(next: PlaybackState) {
    playbackRef.current = next
    setPlayback(next)
  }

  function setPeerMovie(url: string | null) {
    peerMovieUrlRef.current = url
    setPeerMovieUrl(url)
  }

  function setHostMovie(url: string | null) {
    hostMovieUrlRef.current = url
    setHostMovieUrl(url)
  }

  /**
   * An alternate audio track is stored as a remuxed blob URL. It overrides the
   * original movie source until the user switches back to the default track.
   */
  function setTrackMovie(url: string | null) {
    trackMovieUrlRef.current = url
    setTrackMovieUrl(url)
  }

  function applyPreload(snapshot: PreloadSnapshot) {
    setPreload(snapshot)
  }

  /**
   * True when every online guest has the current movie fully cached. The host
   * must not start playback for itself while the room is still caching: the
   * show begins only once everyone can follow along from their local copy.
   */
  function peersFullyCached(): boolean {
    const current = movieRef.current
    if (!current) return true
    return membersRef.current
      .filter((member) => member.online && member.key !== keyRef.current)
      .every((member) => member.ready && member.transferId === current.transferId)
  }

  useEffect(() => {
    hasStartedRef.current = hasStarted
  }, [hasStarted])

  /* ---------------------------------------------------------------- */
  /* Media                                                            */
  /* ---------------------------------------------------------------- */

  function attachLocalTracks(pc: RTCPeerConnection) {
    const stream = localStreamRef.current
    if (!stream) return
    const audio = stream.getAudioTracks()[0] ?? null
    const video = stream.getVideoTracks()[0] ?? null
    for (const transceiver of pc.getTransceivers()) {
      const kind = transceiver.receiver.track?.kind
      if (kind === 'audio') void transceiver.sender.replaceTrack(audio).catch(() => undefined)
      if (kind === 'video') void transceiver.sender.replaceTrack(video).catch(() => undefined)
    }
  }

  function attachTracksToAllPeers() {
    for (const entry of peersRef.current.values()) attachLocalTracks(entry.pc)
  }

  async function initMedia(): Promise<void> {
    if (localStreamRef.current) return
    if (mediaRequestRef.current) return mediaRequestRef.current
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError('Camera and mic need a secure context (HTTPS or localhost). You can still watch and chat.')
      return
    }

    const task = (async () => {
      let stream: MediaStream | null = null
      let camera = true
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        })
      } catch (firstError) {
        const name = (firstError as { name?: string })?.name
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          setMediaError(describeMediaError(firstError))
          setMicOn(false)
          setCamOn(false)
          socket.emit('media:state', { micOn: false, camOn: false })
          return
        }
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          camera = false
        } catch (secondError) {
          setMediaError(describeMediaError(secondError))
          setMicOn(false)
          setCamOn(false)
          socket.emit('media:state', { micOn: false, camOn: false })
          return
        }
      }

      if (!stream) return
      if (!roomRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      localStreamRef.current = stream
      setLocalStream(stream)
      setMicOn(stream.getAudioTracks().length > 0)
      setCamOn(camera && stream.getVideoTracks().length > 0)
      setMediaError(null)
      attachTracksToAllPeers()
      socket.emit('media:state', {
        micOn: stream.getAudioTracks().length > 0,
        camOn: camera && stream.getVideoTracks().length > 0,
      })
    })()

    mediaRequestRef.current = task
    try {
      await task
    } finally {
      mediaRequestRef.current = null
    }
  }

  function stopMedia() {
    const stream = localStreamRef.current
    if (stream) stream.getTracks().forEach((track) => track.stop())
    localStreamRef.current = null
    setLocalStream(null)
    setMicOn(false)
    setCamOn(false)
  }

  async function toggleMic() {
    if (!localStreamRef.current) {
      await initMedia()
      return
    }
    const track = localStreamRef.current.getAudioTracks()[0]
    if (!track) {
      await initMedia()
      return
    }
    track.enabled = !track.enabled
    setMicOn(track.enabled)
    socket.emit('media:state', { micOn: track.enabled, camOn })
  }

  async function toggleCam() {
    if (!localStreamRef.current) {
      await initMedia()
      return
    }
    const track = localStreamRef.current.getVideoTracks()[0]
    if (!track) {
      await initMedia()
      if (!localStreamRef.current?.getVideoTracks()[0]) {
        pushToast('No camera was found. You can still join with audio.', 'error')
      }
      return
    }
    track.enabled = !track.enabled
    setCamOn(track.enabled)
    socket.emit('media:state', { micOn, camOn: track.enabled })
  }

  /* ---------------------------------------------------------------- */
  /* Peer connections                                                 */
  /* ---------------------------------------------------------------- */

  function currentMember(key: string): Member | undefined {
    return membersRef.current.find((m) => m.key === key)
  }

  function shouldInitiate(member: Member): boolean {
    if (!member.online || member.key === keyRef.current) return false
    if (member.isHost) return false
    if (isHostRef.current) return true
    return keyRef.current < member.key
  }

  function sendSignal(toKey: string, data: SignalData, socketId?: string) {
    const target = socketId || currentMember(toKey)?.socketId
    if (!target) return
    socket.emit('signal', { to: target, data })
  }

  function setupPeer(entry: PeerEntry) {
    const { pc } = entry

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal(entry.key, { type: 'candidate', candidate: event.candidate.toJSON() }, entry.member.socketId)
      }
    }

    pc.ontrack = (event) => {
      const tracks = [...entry.remoteStream.getTracks().filter((t) => t.id !== event.track.id), event.track]
      entry.remoteStream = new MediaStream(tracks)
      setRemoteStreams((prev) => ({ ...prev, [entry.key]: entry.remoteStream }))
    }

    pc.onconnectionstatechange = () => {
      const mapped = mapConnectionState(pc.connectionState)
      setPeerStates((prev) => ({ ...prev, [entry.key]: mapped }))

      if (pc.connectionState === 'connected') {
        entry.retried = false
      }

      if (pc.connectionState === 'failed' && entry.initiator && !entry.retried && roomRef.current) {
        entry.retried = true
        if (entry.retryTimer) clearTimeout(entry.retryTimer)
        entry.retryTimer = setTimeout(() => {
          if (peersRef.current.get(entry.key) !== entry || !roomRef.current) return
          const member = currentMember(entry.key)
          if (!member || !member.online) return
          closePeer(entry.key)
          void createOffer(member)
        }, 1500)
      }
    }

    pc.ondatachannel = (event) => {
      if (isHostRef.current) hostTransfer.attachPeer(entry.key, event.channel)
      else receiver.attach(event.channel)
    }

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        setPeerStates((prev) => ({ ...prev, [entry.key]: 'failed' }))
      }
    }
  }

  function makePeer(member: Member, initiator: boolean): PeerEntry {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, iceCandidatePoolSize: 2 })
    const entry: PeerEntry = {
      key: member.key,
      member,
      pc,
      dc: null,
      remoteStream: new MediaStream(),
      candidates: [],
      remoteDescriptionSet: false,
      initiator,
      retried: false,
      retryTimer: null,
    }
    peersRef.current.set(member.key, entry)
    setupPeer(entry)
    return entry
  }

  function closePeer(key: string) {
    const entry = peersRef.current.get(key)
    if (!entry) return
    peersRef.current.delete(key)
    if (entry.retryTimer) clearTimeout(entry.retryTimer)
    try {
      entry.dc?.close()
    } catch {
      /* noop */
    }
    try {
      entry.pc.close()
    } catch {
      /* noop */
    }
    hostTransfer.detachPeer(key)
    setRemoteStreams((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
    setPeerStates((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  function closeAllPeers() {
    for (const key of [...peersRef.current.keys()]) closePeer(key)
    peersRef.current.clear()
    pendingCandidatesRef.current.clear()
  }

  async function handleOffer(from: string, fromKey: string, sdp: RTCSessionDescriptionInit) {
    if (fromKey === keyRef.current) return
    const member =
      currentMember(fromKey) ??
      ({
        key: fromKey,
        socketId: from,
        name: 'Guest',
        isHost: false,
        micOn: false,
        camOn: false,
        preload: 0,
        ready: false,
        streamReady: false,
        transferId: null,
        online: true,
      } satisfies Member)

    closePeer(fromKey)
    const entry = makePeer({ ...member, socketId: from }, false)

    try {
      await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp))
      entry.remoteDescriptionSet = true
      // A transceiver created by a remote offer starts as `recvonly`; without
      // flipping it to `sendrecv` the answer would never send our own tracks.
      for (const transceiver of entry.pc.getTransceivers()) {
        if (transceiver.direction === 'recvonly') {
          try {
            transceiver.direction = 'sendrecv'
          } catch {
            /* noop */
          }
        }
      }
      attachLocalTracks(entry.pc)
      const queued = pendingCandidatesRef.current.get(fromKey)
      if (queued) {
        pendingCandidatesRef.current.delete(fromKey)
        for (const candidate of queued) {
          try {
            await entry.pc.addIceCandidate(candidate)
          } catch {
            /* noop */
          }
        }
      }
      const answer = await entry.pc.createAnswer()
      await entry.pc.setLocalDescription(answer)
      if (peersRef.current.get(fromKey) !== entry) return
      sendSignal(fromKey, { type: 'answer', sdp: entry.pc.localDescription ?? answer }, from)
    } catch {
      if (peersRef.current.get(fromKey) === entry) closePeer(fromKey)
    }
  }

  async function createOffer(member: Member) {
    if (!roomRef.current) return
    if (peersRef.current.has(member.key)) return
    const entry = makePeer(member, true)
    entry.pc.addTransceiver('audio', { direction: 'sendrecv' })
    entry.pc.addTransceiver('video', { direction: 'sendrecv' })
    attachLocalTracks(entry.pc)

    if (isHostRef.current) {
      const dc = entry.pc.createDataChannel('file', { ordered: true })
      entry.dc = dc
      hostTransfer.attachPeer(member.key, dc)
    }

    try {
      const offer = await entry.pc.createOffer()
      await entry.pc.setLocalDescription(offer)
      if (peersRef.current.get(member.key) !== entry) return
      sendSignal(member.key, { type: 'offer', sdp: entry.pc.localDescription ?? offer }, member.socketId)
    } catch {
      if (peersRef.current.get(member.key) === entry) closePeer(member.key)
    }
  }

  function ensureConnection(member: Member) {
    if (!shouldInitiate(member)) return
    const existing = peersRef.current.get(member.key)
    if (existing && existing.pc.connectionState !== 'failed' && existing.pc.connectionState !== 'closed') return
    if (existing) closePeer(member.key)
    void createOffer(member)
  }

  function syncConnections(list: Member[]) {
    for (const key of [...peersRef.current.keys()]) {
      const member = list.find((m) => m.key === key)
      if (!member || !member.online) closePeer(key)
    }
    for (const member of list) {
      if (member.online && member.key !== keyRef.current) ensureConnection(member)
    }
  }

  function handleMembers(list: Member[]) {
    applyMembers(list)
    for (const entry of peersRef.current.values()) {
      const updated = list.find((m) => m.key === entry.key)
      if (updated) entry.member = updated
    }
    syncConnections(list)
  }

  function handlePeerJoined(payload: { member: Member; reconnect?: boolean }) {
    const member = payload.member
    if (!member || member.key === keyRef.current) return
    closePeer(member.key)
    ensureConnection(member)
  }

  function handlePeerLeft(key: string) {
    closePeer(key)
  }

  function handleSignal(payload: PendingSignal) {
    if (!payload || !payload.data) return
    if (joiningRef.current || !roomRef.current) {
      pendingSignalsRef.current.push(payload)
      return
    }
    const fromKey = payload.fromKey
    if (!fromKey || fromKey === keyRef.current) return
    const data = payload.data

    if (data.type === 'offer') {
      void handleOffer(payload.from, fromKey, data.sdp)
      return
    }

    const entry = peersRef.current.get(fromKey)
    if (!entry) {
      if (data.type === 'candidate') {
        const queued = pendingCandidatesRef.current.get(fromKey) ?? []
        queued.push(data.candidate)
        pendingCandidatesRef.current.set(fromKey, queued)
      }
      return
    }

    if (data.type === 'answer') {
      void (async () => {
        try {
          if (entry.pc.signalingState === 'have-local-offer') {
            await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
            entry.remoteDescriptionSet = true
            const queued = entry.candidates
            entry.candidates = []
            for (const candidate of queued) {
              try {
                await entry.pc.addIceCandidate(candidate)
              } catch {
                /* noop */
              }
            }
          }
        } catch {
          closePeer(entry.key)
        }
      })()
      return
    }

    if (data.type === 'candidate') {
      if (entry.remoteDescriptionSet) {
        void entry.pc.addIceCandidate(data.candidate).catch(() => undefined)
      } else {
        entry.candidates.push(data.candidate)
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Room lifecycle                                                   */
  /* ---------------------------------------------------------------- */

  function flushPendingSignals() {
    const queued = pendingSignalsRef.current
    pendingSignalsRef.current = []
    for (const signal of queued) handleSignal(signal)
  }

  async function joinInternal(mode: 'create' | 'join', name: string, code: string): Promise<boolean> {
    if (joiningRef.current) return false
    const clean = name.trim().slice(0, 24)
    if (!clean) {
      pushToast('Please enter your name.', 'error')
      return false
    }
    joiningRef.current = true
    setJoining(true)

    try {
      await ensureConnected()
      await syncClock()
      setConnection('online')
      streamFailedRef.current = false

      const key = keyRef.current
      const payload: Record<string, unknown> = { name: clean, key }
      if (mode === 'join') payload.code = sanitizeCode(code)
      const readyId = receiver.readyTransferId
      if (readyId) payload.haveTransferId = readyId

      const result = await emitAck<JoinResult>(mode === 'create' ? 'room:create' : 'room:join', payload, 10_000)
      if (!result?.ok || !result.code || !result.hostKey) {
        throw new Error(result?.error || 'Could not join the room.')
      }

      nameRef.current = clean
      const nextSelf = { key, name: clean }
      selfRef.current = nextSelf
      const nextRoom = { code: result.code, hostKey: result.hostKey }
      roomRef.current = nextRoom
      const host = result.hostKey === key
      isHostRef.current = host

      closeAllPeers()
      setRemoteStreams({})
      setPeerStates({})
      applySelfState(nextSelf)
      setRoom(nextRoom)
      applyMembers(result.members ?? [])
      applyMovie(result.movie ?? null)
      applyPlayback(result.playback ?? { playing: false, position: 0, at: Date.now() })
      setChat(result.chat ?? [])
      setRequests(
        host
          ? (result.chat ?? [])
              .filter((m) => m.kind === 'request' && m.status === 'pending' && m.requestId)
              .map((m) => ({
                id: m.requestId as string,
                action: m.action === 'play' ? 'play' : 'pause',
                memberKey: m.authorKey || '',
                memberName: m.authorName || 'Guest',
                at: m.at,
                status: 'pending' as const,
              }))
          : [],
      )
      setPhase('room')
      setRoomInUrl(result.code)
      setNeedsGesture(false)
      setHasStarted(Boolean(result.playback?.playing || (result.playback?.position ?? 0) > 0.5))
      setVideoTime(0)
      setVideoPaused(true)

      if (!host) {
        if (result.movie && receiver.hasTransfer(result.movie.transferId)) {
          setPeerMovie(receiver.playbackUrl)
        } else {
          setPeerMovie(null)
        }
      }

      if (host && result.movie && !hostFileRef.current) {
        pushToast('Your local movie file was released. Please choose it again.', 'info')
        socket.emit('movie:clear')
      }

      joiningRef.current = false
      setJoining(false)
      flushPendingSignals()

      void initMedia()

      const list = result.members ?? []
      window.setTimeout(() => {
        syncConnections(membersRef.current.length ? membersRef.current : list)
      }, 0)

      if (result.movie?.transferId) receiver.resetForMovie(result.movie.transferId)
      return true
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not join the room.', 'error')
      if (roomRef.current) {
        hardLeave(false)
      } else {
        setPhase('lobby')
      }
      return false
    } finally {
      joiningRef.current = false
      setJoining(false)
    }
  }

  function applySelfState(next: { key: string; name: string } | null) {
    selfRef.current = next
    setSelf(next)
  }

  function hardLeave(notifyServer = true) {
    if (notifyServer) {
      socket.emit('room:leave')
    }
    leavingRef.current = true
    closeAllPeers()
    setRemoteStreams({})
    setPeerStates({})

    roomRef.current = null
    isHostRef.current = false
    membersRef.current = []
    movieRef.current = null
    playbackRef.current = { playing: false, position: 0, at: Date.now() }
    selfRef.current = null
    nameRef.current = ''

    setPhase('lobby')
    setRoom(null)
    setMembers([])
    setMovie(null)
    setPlayback({ playing: false, position: 0, at: Date.now() })
    setChat([])
    setRequests([])
    setReactions([])
    setSelf(null)
    setRoomInUrl(null)
    setNeedsGesture(false)
    setHasStarted(false)
    setMovieLoaded(false)
    setVideoPaused(true)
    setVideoTime(0)
    setVideoDuration(0)
    setHostVideoInfo(null)
    setCopied(null)

    stopMedia()
    hostTransfer.reset()
    receiver.reset()
    receiver.setOnState(receiverOnStateRef.current)
    releaseObjectUrl(hostMovieUrlRef.current)
    setHostMovie(null)
    setPeerMovie(null)
    setTrackMovie(null)
    setPreload(PRELOAD_IDLE)
    hostFileRef.current = null
    pendingSignalsRef.current = []
    pendingCandidatesRef.current.clear()

    if (videoRef.current) {
      try {
        videoRef.current.pause()
      } catch {
        /* noop */
      }
    }

    leavingRef.current = false
  }

  function releaseObjectUrl(url: string | null) {
    if (!url) return
    try {
      URL.revokeObjectURL(url)
    } catch {
      /* noop */
    }
  }

  async function createRoom(name: string) {
    return joinInternal('create', name, '')
  }

  async function joinRoom(code: string, name: string) {
    if (!sanitizeCode(code)) {
      pushToast('Enter the 6-character room code.', 'error')
      return false
    }
    return joinInternal('join', name, code)
  }

  async function rejoin(): Promise<void> {
    const current = roomRef.current
    if (!current || joiningRef.current || leavingRef.current) return
    const ok = await joinInternal('join', nameRef.current || 'Guest', current.code)
    if (!ok && roomRef.current) hardLeave(false)
  }

  function leaveRoom() {
    hardLeave(true)
  }

  /* ---------------------------------------------------------------- */
  /* Movie selection + distribution                                   */
  /* ---------------------------------------------------------------- */

  async function selectMovie(file: File) {
    if (!isHostRef.current) return
    if (!file) return
    if (file.size < 1024) {
      pushToast('That file looks too small to be a movie.', 'error')
      return
    }
    const url = URL.createObjectURL(file)
    let info: VideoInfo
    try {
      info = await probeVideo(url)
    } catch {
      releaseObjectUrl(url)
      pushToast('This file could not be read by your browser. Try an MP4 (H.264) or WebM file.', 'error')
      return
    }

    const meta = makeMovieMeta(file, info)
    releaseObjectUrl(hostMovieUrlRef.current)
    hostFileRef.current = file
    setHostMovie(url)
    setHostVideoInfo(info)
    setMovieLoaded(false)
    setHasStarted(false)
    setVideoTime(0)
    setVideoPaused(true)
    setVideoDuration(info.duration)

    hostTransfer.setSource(file, meta)
    applyMovie(meta)
    applyPlayback({ playing: false, position: 0, at: Date.now() })

    try {
      await emitAck('room:movie', { movie: meta }, 8000)
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not share the movie.', 'error')
    }
  }

  function clearMovie() {
    if (!isHostRef.current) return
    socket.emit('movie:clear')
    hostTransfer.clearSource()
    hostFileRef.current = null
    releaseObjectUrl(hostMovieUrlRef.current)
    setHostMovie(null)
    setTrackMovie(null)
    setHostVideoInfo(null)
    applyMovie(null)
    setMovieLoaded(false)
    if (videoRef.current) {
      try {
        videoRef.current.pause()
      } catch {
        /* noop */
      }
    }
  }

  /** The local copy of the movie, used to inspect and remux embedded tracks. */
  async function getMovieFile(): Promise<Blob | null> {
    if (hostFileRef.current) return hostFileRef.current
    if (!movieRef.current) return null
    return receiver.getCachedFile()
  }

  async function transferHost(key: string): Promise<boolean> {
    if (!isHostRef.current || !key || key === keyRef.current) return false
    try {
      const result = await emitAck<{ ok: boolean; error?: string }>(
        'room:transfer-host',
        { key },
        8000,
      )
      if (!result?.ok) throw new Error(result?.error || 'Could not transfer the host role.')
      pushToast('Host role transferred. Your friend is in control now.', 'success')
      return true
    } catch (error) {
      pushToast(
        error instanceof Error ? error.message : 'Could not transfer the host role.',
        'error',
      )
      return false
    }
  }

  /**
   * Applied for every client when the server announces a new owner. The new
   * host already has a complete cached copy, so it can keep playing locally and
   * serve the file to anyone who joins later.
   */
  async function handleHostChange(hostKey: string) {
    const current = roomRef.current
    if (!current || !hostKey || current.hostKey === hostKey) {
      if (current && hostKey) {
        roomRef.current = { ...current, hostKey }
        setRoom(roomRef.current)
        isHostRef.current = hostKey === keyRef.current
      }
      return
    }

    const wasHost = isHostRef.current
    const nextRoom = { ...current, hostKey }
    roomRef.current = nextRoom
    setRoom(nextRoom)
    isHostRef.current = hostKey === keyRef.current

    if (!isHostRef.current) {
      if (wasHost) {
        // Stop acting as the file source. Existing peers already have their
        // cached copies; future connections are served by the new host.
        hostTransfer.reset()
        if (!peerMovieUrlRef.current) setPeerMovie(hostMovieUrlRef.current)
        pushToast('You handed over the host role. The new host controls playback.', 'info')
      }
      return
    }

    const currentMovie = movieRef.current
    if (!currentMovie) {
      pushToast('You are now the host.', 'success')
      return
    }

    try {
      const cached = hostFileRef.current ?? (await receiver.getCachedFile())
      if (cached) {
        hostFileRef.current = cached
        hostTransfer.setSource(cached, currentMovie)
        const url =
          peerMovieUrlRef.current ??
          receiver.blobUrl ??
          URL.createObjectURL(cached)
        setHostMovie(url)
        if (!peerMovieUrlRef.current) setPeerMovie(url)
      }
      pushToast('You are now the host. Playback controls are yours.', 'success')
    } catch {
      pushToast('You are the host, but your cached movie could not be opened.', 'error')
    }
  }

  /* ---------------------------------------------------------------- */
  /* Playback control + sync                                          */
  /* ---------------------------------------------------------------- */

  function computeTarget(state: PlaybackState): number {
    return state.position + (state.playing ? (serverNow() - state.at) / 1000 : 0)
  }

  function applyPeerPlayback(state: PlaybackState, hard = false) {
    if (isHostRef.current) return
    const video = videoRef.current
    if (!video || (!peerMovieUrlRef.current && !hostMovieUrlRef.current)) return
    if (!Number.isFinite(video.duration) || video.readyState < 1) return

    const target = clamp(computeTarget(state), 0, Math.max(0, video.duration - 0.05))
    if (hard || Math.abs(video.currentTime - target) > 0.9) {
      try {
        video.currentTime = target
      } catch {
        /* noop */
      }
    }

    if (state.playing) {
      video.playbackRate = 1
      if (video.paused) {
        void video
          .play()
          .then(() => setNeedsGesture(false))
          .catch(() => setNeedsGesture(true))
      }
    } else {
      video.playbackRate = 1
      if (!video.paused) video.pause()
      if (Math.abs(video.currentTime - target) > 0.2) {
        try {
          video.currentTime = target
        } catch {
          /* noop */
        }
      }
    }
  }

  function handlePlaybackState(next: PlaybackState) {
    if (!next || !Number.isFinite(next.position)) return
    applyPlayback(next)
    if (isHostRef.current) return
    if (next.playing || next.position > 0.5) setHasStarted(true)
    window.setTimeout(() => applyPeerPlayback(next, false), 0)
  }

  async function startMovie() {
    if (!isHostRef.current) return
    if (!peersFullyCached()) {
      pushToast('Playback unlocks when everyone has finished caching the movie.', 'info')
      return
    }
    const video = videoRef.current
    if (!video) return
    try {
      video.currentTime = 0
    } catch {
      /* noop */
    }
    try {
      await video.play()
      setHasStarted(true)
      socket.emit('playback:update', { playing: true, position: video.currentTime })
    } catch {
      pushToast('Your browser blocked playback. Click play in the player.', 'error')
    }
  }

  async function toggleHostPlayback() {
    if (!isHostRef.current) return
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      if (!hasStartedRef.current && !peersFullyCached()) {
        pushToast('Playback unlocks when everyone has finished caching the movie.', 'info')
        return
      }
      try {
        await video.play()
      } catch {
        pushToast('Playback was blocked by the browser.', 'error')
      }
    } else {
      video.pause()
    }
  }

  function seekTo(position: number) {
    if (!isHostRef.current) return
    const video = videoRef.current
    if (!video) return
    const target = clamp(position, 0, Number.isFinite(video.duration) ? video.duration : position)
    try {
      video.currentTime = target
      setVideoTime(target)
    } catch {
      /* noop */
    }
  }

  function skip(seconds: number) {
    if (!isHostRef.current) return
    const video = videoRef.current
    if (!video) return
    seekTo((Number.isFinite(video.currentTime) ? video.currentTime : 0) + seconds)
  }

  async function resumePeerPlayback() {
    const video = videoRef.current
    if (!video) return
    try {
      await video.play()
      setNeedsGesture(false)
      applyPeerPlayback(playbackRef.current, true)
    } catch {
      setNeedsGesture(true)
    }
  }

  async function requestPlayback(action: 'play' | 'pause') {
    if (isHostRef.current || !roomRef.current) return
    socket.emit('request:create', { action })
  }

  /**
   * Force a fresh alignment with the host's clock. Members hard-seek their local
   * video and re-apply play/pause; the host re-broadcasts its current position so
   * every peer can snap back if a device drifted or got stuck.
   */
  async function syncNow() {
    const video = videoRef.current
    if (!video) return
    if (isHostRef.current) {
      if (!roomRef.current || !movieRef.current) return
      socket.emit('playback:update', {
        playing: !video.paused,
        position: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      })
      pushToast('Sent a fresh sync to everyone.', 'success')
      return
    }
    if (!peerMovieUrlRef.current && !hostMovieUrlRef.current) return
    applyPeerPlayback(playbackRef.current, true)
    pushToast('Synced to the host.', 'success')
  }

  function resolveRequest(id: string, accept: boolean) {
    if (!isHostRef.current) return
    const request = requests.find((r) => r.id === id)
    socket.emit('request:resolve', { id, accept })
    setRequests((prev) => prev.filter((r) => r.id !== id))
    if (!accept || !request) return
    const video = videoRef.current
    if (!video) return
    if (request.action === 'play') {
      void video.play().catch(() => pushToast('Playback could not start yet.', 'error'))
    } else {
      video.pause()
    }
  }

  /* ---------------------------------------------------------------- */
  /* Chat + reactions                                                 */
  /* ---------------------------------------------------------------- */

  function sendChat(text: string) {
    const clean = text.replace(/\s+/g, ' ').trim()
    if (!clean) return
    socket.emit('chat:send', { text: clean })
  }

  function sendReaction(emoji: string) {
    socket.emit('reaction:send', { emoji })
  }

  /* ---------------------------------------------------------------- */
  /* Clipboard                                                        */
  /* ---------------------------------------------------------------- */

  async function copyRoomCode() {
    if (!roomRef.current) return
    const ok = await copyText(roomRef.current.code)
    if (ok) {
      setCopied('code')
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(null), 2000)
      pushToast('Room code copied.', 'success')
    } else {
      pushToast('Could not copy the room code.', 'error')
    }
  }

  async function copyInviteLink() {
    if (!roomRef.current) return
    const url = `${window.location.origin}${window.location.pathname}?room=${roomRef.current.code}`
    const ok = await copyText(url)
    if (ok) {
      setCopied('link')
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(null), 2000)
      pushToast('Invite link copied.', 'success')
    } else {
      pushToast('Could not copy the invite link.', 'error')
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stageRef.current?.requestFullscreen()
    } catch {
      /* noop */
    }
  }

  /* ---------------------------------------------------------------- */
  /* Derived state                                                    */
  /* ---------------------------------------------------------------- */

  const otherMembers = members.filter((m) => m.key !== self?.key)
  const onlineOthers = otherMembers.filter((m) => m.online)
  const isHost = Boolean(room && self && room.hostKey === self.key)
  const selfMember = members.find((m) => m.key === self?.key) ?? null
  const movieReady = Boolean(movie && (hostMovieUrl || peerMovieUrl))
  const allPeersReady = Boolean(
    movie && onlineOthers.every((m) => m.ready && m.transferId === movie.transferId),
  )
  const allPeersStreamReady = Boolean(
    movie && onlineOthers.every((m) => m.ready || m.streamReady),
  )
  const readyPeers = movie
    ? onlineOthers.filter((m) => m.ready && m.transferId === movie.transferId).length
    : 0
  const canStart = Boolean(isHost && movieReady && movieLoaded && allPeersReady)
  const peerCount = onlineOthers.length
  const startLocked = Boolean(isHost && !hasStarted && peerCount > 0 && !allPeersReady)
  const canReadMovieFile = Boolean(
    movie && (Boolean(hostFileRef.current) || preload.status === 'ready'),
  )

  // Host transport shortcuts: Space toggles playback, arrows nudge 5 seconds.
  useEffect(() => {
    if (phase !== 'room' || !isHost) return
    const isTypingTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false
      if (target.isContentEditable) return true
      return /^(input|textarea|select)$/i.test(target.tagName)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return
      if (!movieLoaded || startLocked) return
      if (event.code === 'Space' || event.key === ' ') {
        if (event.repeat) return
        event.preventDefault()
        if (hasStarted) void toggleHostPlayback()
        else void startMovie()
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        skip(-5)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        skip(5)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, isHost, movieLoaded, startLocked, hasStarted])

  const receiverOnStateRef = useRef<(snapshot: PreloadSnapshot) => void>(() => undefined)
  receiverOnStateRef.current = (snapshot: PreloadSnapshot) => {
    applyPreload(snapshot)
    const blobUrl = receiver.blobUrl
    const streamUrl = receiver.playbackUrl

    if (streamFailedRef.current) {
      // The virtual stream URL failed. Use the completed blob if there is one;
      // otherwise keep the overlay until the download finishes and materialise
      // the finished OPFS cache as a blob.
      setPeerMovie(blobUrl)
      if (!blobUrl && snapshot.status === 'ready') {
        void receiver.ensureBlobUrl().then((url) => {
          if (url) setPeerMovie(url)
        })
      }
    } else if ((snapshot.status === 'ready' || snapshot.streamReady) && streamUrl) {
      // Prefer the range-streamed OPFS URL even at 100%. It stays out of the
      // renderer's blob memory, which matters for multi-gigabyte movies.
      setPeerMovie(streamUrl)
    } else if (snapshot.status === 'ready' && blobUrl) {
      setPeerMovie(blobUrl)
    } else if (snapshot.status === 'error') {
      setPeerMovie(null)
      pushToast(snapshot.error || 'Movie caching failed.', 'error')
    } else if (snapshot.status === 'idle' || (snapshot.status === 'waiting' && !receiver.isStreaming)) {
      setPeerMovie(null)
    }
    if (roomRef.current && snapshot.transferId) {
      socket.emit('preload:update', {
        preload: snapshot.progress,
        ready: snapshot.status === 'ready',
        streamReady: snapshot.status === 'ready' || snapshot.streamReady,
        transferId: snapshot.transferId,
      })
    }
  }

  /* ---------------------------------------------------------------- */
  /* Socket subscriptions                                             */
  /* ---------------------------------------------------------------- */

  const apiRef = useRef({
    handleMembers,
    handlePeerJoined,
    handlePeerLeft,
    handleSignal,
    handlePlaybackState,
    handleHostChange,
    rejoin,
    hardLeave,
    addRequest: (_request: PlaybackRequest) => undefined as void,
  })

  apiRef.current = {
    handleMembers,
    handlePeerJoined,
    handlePeerLeft,
    handleSignal,
    handlePlaybackState,
    handleHostChange,
    rejoin,
    hardLeave,
    addRequest: (request: PlaybackRequest) => {
      if (!isHostRef.current) return
      setRequests((prev) => [...prev.filter((r) => r.id !== request.id), request])
    },
  }

  useEffect(() => {
    receiver.setOnState((snapshot) => receiverOnStateRef.current(snapshot))
    if (receiver.readyTransferId && receiver.playbackUrl) setPeerMovie(receiver.playbackUrl)

    const onConnect = () => {
      setConnection('online')
      if (roomRef.current && !leavingRef.current && !joiningRef.current) {
        void apiRef.current.rejoin()
      }
    }
    const onDisconnect = () => {
      setConnection('offline')
      if (roomRef.current) {
        pushToast('Connection lost. Reconnecting…', 'error')
        closeAllPeers()
        setRemoteStreams({})
      }
    }
    const onConnectError = () => setConnection('offline')

    const onMembers = (list: Member[]) => apiRef.current.handleMembers(list)
    const onPeerJoined = (payload: { member: Member; reconnect?: boolean }) =>
      apiRef.current.handlePeerJoined(payload)
    const onPeerLeft = ({ key }: { key: string }) => apiRef.current.handlePeerLeft(key)
    const onSignal = (payload: PendingSignal) => apiRef.current.handleSignal(payload)
    const onHost = ({ hostKey }: { hostKey?: string }) => {
      if (hostKey) void apiRef.current.handleHostChange(hostKey)
    }
    const onMovie = ({ movie: next }: { movie: MovieMeta | null }) => {
      // The host also receives the room-wide broadcast for the movie it just
      // picked. Resetting here would race the media element's `loadedmetadata`
      // (which arrives after the echo on slower networks) and leave the host
      // stuck on "Loading the movie", so ignore our own echo.
      const echo = isHostRef.current && (next?.transferId ?? null) === (movieRef.current?.transferId ?? null)
      streamFailedRef.current = false
      applyMovie(next ?? null)
      receiver.resetForMovie(next?.transferId ?? null)
      if (echo) return
      setHasStarted(false)
      if (next) {
        setNeedsGesture(false)
        if (!isHostRef.current) {
          setMovieLoaded(false)
          setVideoTime(0)
          setVideoPaused(true)
          setVideoDuration(Number(next.duration) || 0)
          if (receiver.hasTransfer(next.transferId)) {
            setPeerMovie(receiver.playbackUrl)
          } else {
            setPeerMovie(null)
          }
        } else {
          setMovieLoaded(false)
          setVideoTime(0)
          setVideoPaused(true)
          setVideoDuration(Number(next.duration) || 0)
        }
      } else {
        setMovieLoaded(false)
        setVideoPaused(true)
        setVideoTime(0)
        setPeerMovie(null)
        if (isHostRef.current) {
          releaseObjectUrl(hostMovieUrlRef.current)
          setHostMovie(null)
          hostFileRef.current = null
          hostTransfer.clearSource()
        }
      }
    }
    const onPlayback = (state: PlaybackState) => apiRef.current.handlePlaybackState(state)
    const onPreloadUpdate = (payload: {
      key: string
      preload: number
      ready: boolean
      streamReady?: boolean
      transferId: string | null
    }) => {
      if (!payload?.key) return
      const list = membersRef.current.map((member) =>
        member.key === payload.key
          ? {
              ...member,
              preload: Number(payload.preload) || 0,
              ready: Boolean(payload.ready),
              streamReady: Boolean(payload.streamReady) || Boolean(payload.ready),
              transferId: payload.transferId ?? null,
            }
          : member,
      )
      membersRef.current = list
      setMembers(list)
    }
    const onChat = (message: ChatMessage) => setChat((prev) => [...prev, message].slice(-300))
    const onChatUpdate = ({ id, status }: { id: string; status: ChatMessage['status'] }) =>
      setChat((prev) => prev.map((m) => (m.id === id ? { ...m, status } : m)))
    const onReaction = (reaction: Reaction) => {
      setReactions((prev) => [...prev.slice(-14), reaction])
      const timer = setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== reaction.id))
        reactionTimersRef.current.delete(timer)
      }, 3600)
      reactionTimersRef.current.add(timer)
    }
    const onRequestCreated = ({ request }: { request: PlaybackRequest }) =>
      apiRef.current.addRequest(request)
    const onRequestResolved = ({ id }: { id: string }) =>
      setRequests((prev) => prev.filter((r) => r.id !== id))
    const onRoomClosed = ({ reason }: { reason: string }) => {
      pushToast(reason || 'The room was closed.', 'error')
      apiRef.current.hardLeave(false)
    }
    const onSessionReplaced = () => {
      pushToast('This party was opened in another tab.', 'error')
      keyRef.current = regenerateClientKey()
      apiRef.current.hardLeave(false)
    }

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    socket.on('connect_error', onConnectError)
    socket.on('room:members', onMembers)
    socket.on('peer:joined', onPeerJoined)
    socket.on('peer:left', onPeerLeft)
    socket.on('signal', onSignal)
    socket.on('room:host', onHost)
    socket.on('room:movie', onMovie)

    socket.on('playback:state', onPlayback)
    socket.on('preload:update', onPreloadUpdate)
    socket.on('chat:message', onChat)
    socket.on('chat:update', onChatUpdate)
    socket.on('reaction', onReaction)
    socket.on('request:created', onRequestCreated)
    socket.on('request:resolved', onRequestResolved)
    socket.on('room:closed', onRoomClosed)
    socket.on('session:replaced', onSessionReplaced)

    if (socket.connected) setConnection('online')

    return () => {
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      socket.off('connect_error', onConnectError)
      socket.off('room:members', onMembers)
      socket.off('peer:joined', onPeerJoined)
      socket.off('peer:left', onPeerLeft)
      socket.off('signal', onSignal)
      socket.off('room:host', onHost)
      socket.off('room:movie', onMovie)
      socket.off('playback:state', onPlayback)
      socket.off('preload:update', onPreloadUpdate)
      socket.off('chat:message', onChat)
      socket.off('chat:update', onChatUpdate)
      socket.off('reaction', onReaction)
      socket.off('request:created', onRequestCreated)
      socket.off('request:resolved', onRequestResolved)
      socket.off('room:closed', onRoomClosed)
      socket.off('session:replaced', onSessionReplaced)
    }
    // The callbacks delegate through apiRef so this subscription stays stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Chrome may freeze hidden tabs after a few minutes. Holding a (shared) Web
  // Lock exempts the tab, so a host or guest who switches tabs while a movie
  // is caching keeps serving/receiving without the transfer freezing.
  useEffect(() => {
    if (phase !== 'room') return
    let cancelled = false
    let release: (() => void) | null = null
    try {
      const locks = navigator.locks
      if (locks?.request) {
        void locks
          .request('cinesync-active-room', { mode: 'shared' }, () => {
            if (cancelled) return Promise.resolve()
            return new Promise<void>((resolve) => {
              release = resolve
            })
          })
          .catch(() => undefined)
      }
    } catch {
      /* Web Locks unavailable */
    }
    return () => {
      cancelled = true
      release?.()
      release = null
    }
  }, [phase])

  /* ---------------------------------------------------------------- */
  /* Video element bindings                                           */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const onLoadedMetadata = () => {
      setMovieLoaded(true)
      setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0)
      setVideoPaused(video.paused)
      if (!isHostRef.current) window.setTimeout(() => applyPeerPlayback(playbackRef.current, true), 30)
    }
    const onTime = () => {
      setVideoTime(video.currentTime)
      setVideoPaused(video.paused)
    }
    const onPlay = () => setVideoPaused(false)
    const onPause = () => setVideoPaused(true)
    const onDuration = () => setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0)
    const onError = () => {
      if (isHostRef.current) return
      const source = peerMovieUrlRef.current
      if (!source) return
      const streamUrl = receiver.playbackUrl
      if (source.startsWith('blob:')) {
        // A huge blob can fail with ERR_BLOB_OUT_OF_MEMORY. If a range-streamed
        // OPFS URL is available, use it instead of the in-memory blob.
        if (streamUrl && streamUrl !== source) {
          setPeerMovie(streamUrl)
        } else {
          pushToast('This browser could not play the cached movie.', 'error')
        }
        return
      }
      if (source.includes('/__cinesync_stream__/')) {
        if (streamFailedRef.current) return
        streamFailedRef.current = true
        // The stream URL failed. If the download already finished, fall back to
        // a blob built from the completed OPFS cache; otherwise keep the
        // overlay and try again once the full file has arrived.
        void receiver.ensureBlobUrl().then((url) => {
          if (url) {
            setPeerMovie(url)
          } else {
            setPeerMovie(null)
            pushToast('Live streaming is unavailable here. Waiting for the full cache before playback.', 'info')
          }
        })
      }
    }

    video.addEventListener('loadedmetadata', onLoadedMetadata)
    video.addEventListener('timeupdate', onTime)
    video.addEventListener('play', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('durationchange', onDuration)
    video.addEventListener('error', onError)
    if (video.readyState >= 1) {
      setMovieLoaded(true)
      setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0)
    }
    return () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata)
      video.removeEventListener('timeupdate', onTime)
      video.removeEventListener('play', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('durationchange', onDuration)
      video.removeEventListener('error', onError)
    }
  }, [hostMovieUrl, peerMovieUrl, movie?.transferId])

  // Host is the authority: surface play/pause/seek to the signaling server.
  useEffect(() => {
    const video = videoRef.current
    if (!video || !isHost || phase !== 'room') return

    const emit = (playing: boolean) => {
      if (!roomRef.current) return
      socket.emit('playback:update', {
        playing,
        position: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      })
    }
    const onPlay = () => {
      // Safety net: the host must not start the movie alone while guests are
      // still caching. This also catches keyboard/media-key play attempts.
      if (!hasStartedRef.current && !peersFullyCached()) {
        video.pause()
        try {
          video.currentTime = 0
        } catch {
          /* noop */
        }
        pushToast('Playback unlocks when everyone has finished caching the movie.', 'info')
        return
      }
      setHasStarted(true)
      emit(true)
    }
    const onPause = () => emit(false)
    const onSeeked = () => emit(!video.paused)
    const onEnded = () => emit(false)

    video.addEventListener('play', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('ended', onEnded)
    return () => {
      video.removeEventListener('play', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('ended', onEnded)
    }
  }, [isHost, phase, movie?.transferId, hostMovieUrl])

  // Peers nudge drift every couple of seconds instead of hard seeking constantly.
  useEffect(() => {
    const timer = setInterval(() => {
      if (isHostRef.current || !playbackRef.current.playing) return
      const video = videoRef.current
      if (!video || (!peerMovieUrlRef.current && !hostMovieUrlRef.current) || video.readyState < 1) return
      const target = clamp(computeTarget(playbackRef.current), 0, Math.max(0, video.duration - 0.05))
      const error = target - video.currentTime
      if (Math.abs(error) > 1.2) {
        try {
          video.currentTime = target
        } catch {
          /* noop */
        }
        video.playbackRate = 1
      } else if (Math.abs(error) > 0.08) {
        video.playbackRate = clamp(1 + error * 0.16, 0.94, 1.06)
      } else {
        video.playbackRate = 1
      }
      if (video.paused) {
        void video
          .play()
          .then(() => setNeedsGesture(false))
          .catch(() => setNeedsGesture(true))
      }
    }, 2000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.volume = volume
  }, [volume, hostMovieUrl, peerMovieUrl, trackMovieUrl])

  useEffect(() => {
    const onBeforeUnload = () => {
      if (roomRef.current) socket.emit('room:leave')
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  useEffect(() => {
    const timer = setInterval(() => {
      if (roomRef.current && socket.connected) void syncClock(1)
    }, 45_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    return () => {
      closeAllPeers()
      hostTransfer.reset()
      receiver.dispose()
      stopMedia()
      for (const timer of reactionTimersRef.current) clearTimeout(timer)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      if (roomRef.current) socket.emit('room:leave')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------------------------------------------------------------- */
  /* Exposed API                                                      */
  /* ---------------------------------------------------------------- */

  const pendingRequests = requests.filter((r) => {
    const member = snapshotRequestMember(r, members)
    return !member || member.online
  })

  return {
    phase,
    connection,
    joining,
    self,
    room,
    members,
    otherMembers,
    onlineOthers,
    selfMember,
    isHost,
    movie,
    playback,
    chat,
    reactions,
    requests: pendingRequests,
    localStream,
    micOn,
    camOn,
    mediaError,
    remoteStreams,
    peerStates,
    hostMovieUrl,
    hostVideoInfo,
    peerMovieUrl,
    trackMovieUrl,
    canReadMovieFile,
    preload,
    needsGesture,
    hasStarted,
    movieLoaded,
    videoPaused,
    videoTime,
    videoDuration,
    volume,
    toasts,
    copied,
    isHostRef,
    videoRef,
    stageRef,
    movieReady,
    allPeersReady,
    allPeersStreamReady,
    readyPeers,
    canStart,
    peerCount,
    startLocked,
    snapshotRequestMember,
  actions: {
      createRoom,
      joinRoom,
      leaveRoom,
      initMedia,
      toggleMic,
      toggleCam,
      selectMovie,
      clearMovie,
      startMovie,
      toggleHostPlayback,
      transferHost,
      getMovieFile,
      setTrackSource: setTrackMovie,
      seekTo,
      skip,
      resumePeerPlayback,
      requestPlayback,
      resolveRequest,
      syncNow,
      sendChat,
      sendReaction,
      copyRoomCode,
      copyInviteLink,
      toggleFullscreen,
      setVolume,
      dismissToast,
      setNeedsGesture,
    },
  }
}

export type WatchParty = ReturnType<typeof useWatchParty>
