/** Mensagens entre `encode-share.ts` (página) e `encode-share.worker.ts`. */

export interface ShareLimits {
  maxBitrate: number
  maxFramerate: number
  contentHint: 'motion' | 'detail'
}

export type ShareReleaseReason = 'slow' | 'failed'

export interface ShareStats {
  width: number
  height: number
  bitrate: number
  fps: number
  encodedFrames: number
  keyFrames: number
  droppedFrames: number
  /** Média, em ms, entre entregar o quadro ao encoder e receber o resultado. */
  encodeMs: number
  viewers: Array<{ id: string; sent: number; skipped: number; budget: number; active: boolean }>
}

export type ShareRequest =
  | { type: 'expect'; id: string }
  | { type: 'source'; readable: ReadableStream<VideoFrame> }
  | { type: 'limits'; limits: ShareLimits }
  | { type: 'activate'; id: string; payloadType: number }
  | { type: 'release'; id: string }
  | { type: 'stats'; request: number }

export type ShareReply =
  | { type: 'expecting'; id: string }
  | { type: 'attached'; id: string }
  | { type: 'released'; id: string }
  | { type: 'detach'; id: string; reason: ShareReleaseReason }
  | { type: 'stats'; request: number; stats: ShareStats }
