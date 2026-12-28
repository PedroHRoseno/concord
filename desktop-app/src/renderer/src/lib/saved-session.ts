import { readProfile } from '@renderer/lib/profile'
import type { LobbyInput } from '@renderer/types'

export const STORAGE_NAME = 'screenshare.displayName'
export const STORAGE_ROOM = 'screenshare.roomId'
export const STORAGE_URL = 'screenshare.signalingUrl'
export const STORAGE_TURN_URLS = 'screenshare.turn.urls'
export const STORAGE_TURN_USER = 'screenshare.turn.username'
export const STORAGE_TURN_CRED = 'screenshare.turn.credential'
const STORAGE_LAST_ROOM = 'concord.lastRoom'
const DEFAULT_SIGNALING_URL = 'wss://concord-production-c4a3.up.railway.app'

/** Salas fixas do servidor, para mostrar o nome antes de a lista chegar. */
export const PINNED_ROOMS = [
  { roomId: 'geral', label: 'Sala geral' },
  { roomId: 'jogatina', label: 'Jogatina' },
  { roomId: 'afk', label: 'AFK' }
]

export interface LastRoom {
  roomId: string
  label: string
  unlisted: boolean
}

export function readStorage(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // A sala continua utilizável se o armazenamento estiver bloqueado.
  }
}

function productionSignalingUrl(): string | null {
  const built = import.meta.env.VITE_SIGNALING_URL
  if (typeof built === 'string' && (built.startsWith('ws://') || built.startsWith('wss://'))) return built
  return null
}

export function initialSignalingUrl(): string {
  const stored = readStorage(STORAGE_URL, '')
  const production = productionSignalingUrl()
  if (import.meta.env.DEV && production) return production
  if (stored.startsWith('ws://') || stored.startsWith('wss://')) return stored
  if (production) return production
  return DEFAULT_SIGNALING_URL
}

export function savedSession(): { displayName: string; roomId: string } | null {
  const displayName = readStorage(STORAGE_NAME, '').trim()
  const roomId = readStorage(STORAGE_ROOM, '').trim()
  if (!displayName || !roomId) return null
  return { displayName, roomId }
}

export function savedInput(session: { displayName: string; roomId: string }): LobbyInput {
  return {
    displayName: session.displayName,
    profile: { ...readProfile(), displayName: session.displayName },
    roomId: session.roomId,
    signalingUrl: initialSignalingUrl(),
    turn: {
      urls: readStorage(STORAGE_TURN_URLS, ''),
      username: readStorage(STORAGE_TURN_USER, ''),
      credential: readStorage(STORAGE_TURN_CRED, '')
    }
  }
}

/** A sala em que a pessoa esteve por último, inclusive as trocadas sem passar pelo lobby. */
export function readLastRoom(): LastRoom | null {
  try {
    const parsed = JSON.parse(readStorage(STORAGE_LAST_ROOM, 'null')) as Partial<LastRoom> | null
    if (parsed && typeof parsed.roomId === 'string' && parsed.roomId) {
      return { roomId: parsed.roomId, label: parsed.label || parsed.roomId, unlisted: parsed.unlisted === true }
    }
  } catch {
    // Sem registro válido, vale a sala salva no lobby.
  }
  const saved = savedSession()
  if (!saved) return null
  const label = PINNED_ROOMS.find((pin) => pin.roomId === saved.roomId)?.label ?? saved.roomId
  return { roomId: saved.roomId, label, unlisted: false }
}

export function writeLastRoom(room: LastRoom): void {
  writeStorage(STORAGE_LAST_ROOM, JSON.stringify(room))
}

/** Entrada pronta para voltar à última sala. `null` no primeiro uso, quando falta o nome. */
export function lastRoomInput(): LobbyInput | null {
  const displayName = readStorage(STORAGE_NAME, '').trim()
  const room = readLastRoom()
  if (!displayName || !room) return null
  return { ...savedInput({ displayName, roomId: room.roomId }), unlisted: room.unlisted }
}
