export interface Member {
  key: string
  socketId: string
  name: string
  isHost: boolean
  micOn: boolean
  camOn: boolean
  preload: number
  ready: boolean
  streamReady: boolean
  transferId: string | null
  online: boolean
}

export interface MovieMeta {
  name: string
  size: number
  mime: string
  totalChunks: number
  chunkSize: number
  transferId: string
  duration?: number | null
  width?: number | null
  height?: number | null
}

export interface PlaybackState {
  playing: boolean
  position: number
  at: number
}

export type ChatKind = 'message' | 'system' | 'request'
export type RequestStatus = 'pending' | 'accepted' | 'declined'

export interface ChatMessage {
  id: string
  kind: ChatKind
  text: string
  at: number
  authorKey?: string
  authorName?: string
  action?: 'play' | 'pause'
  requestId?: string
  status?: RequestStatus
}

export interface PlaybackRequest {
  id: string
  action: 'play' | 'pause'
  memberKey: string
  memberName: string
  at: number
  status: RequestStatus
}

export interface Reaction {
  id: string
  emoji: string
  name: string
  key?: string
  at: number
}

export interface RoomSummary {
  code: string
  hostKey: string
}

export interface JoinResult {
  ok: boolean
  error?: string
  code?: string
  hostKey?: string
  selfKey?: string
  members?: Member[]
  movie?: MovieMeta | null
  playback?: PlaybackState
  chat?: ChatMessage[]
  reconnected?: boolean
}

export type PreloadStatus = 'idle' | 'waiting' | 'downloading' | 'ready' | 'error'

export interface PreloadSnapshot {
  status: PreloadStatus
  progress: number
  received: number
  total: number
  speed: number
  transferId: string | null
  name?: string
  size?: number
  error?: string
  streamReady: boolean
}

export interface Toast {
  id: string
  text: string
  tone: 'info' | 'success' | 'error'
}

export type PeerStatus = 'new' | 'connecting' | 'connected' | 'disconnected' | 'failed'

export interface VideoInfo {
  duration: number
  width: number
  height: number
}
