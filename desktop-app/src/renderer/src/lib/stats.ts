import type { ShareStats } from '@renderer/lib/encode-share-protocol'

/** Custo da própria live somando todos os espectadores, não só o primeiro. */
export interface HostStats {
  viewers: number
  gpuEncoders: number
  cpuEncoders: number
  /** Um encode só, copiado para todos. */
  shared: boolean
}

export interface StreamStats {
  width: number
  height: number
  fps: number
  bitrateMbps: number
  codec: string
  rttMs: number | null
  /** Onde o vídeo está sendo codificado (envio) ou decodificado (recepção). */
  engine: 'Hardware' | 'Software' | null
  /** Nome da implementação informado pelo WebRTC (ex.: NVENC, libvpx). */
  implementation: string | null
  /** Tempo médio para codificar um quadro. Só no envio. */
  encodeMs: number | null
  /** O que está segurando a qualidade do envio, quando algo está. */
  limitedBy: 'banda' | 'CPU' | null
  host?: HostStats
}

const HARDWARE = /nvenc|nvdec|amf|quicksync|qsv|mediafoundation|d3d11|dxva|vaapi|videotoolbox|mediacodec|externalencoder|externaldecoder|hardware/i
const SOFTWARE = /libvpx|openh264|libaom|ffmpeg|dav1d|libyuv|software/i

/** Interpreta encoderImplementation/powerEfficientEncoder (ou os de decoder). */
export function classifyEngine(
  implementation: string | null,
  powerEfficient: boolean | null
): 'Hardware' | 'Software' | null {
  if (powerEfficient !== null) return powerEfficient ? 'Hardware' : 'Software'
  if (!implementation) return null
  if (HARDWARE.test(implementation)) return 'Hardware'
  if (SOFTWARE.test(implementation)) return 'Software'
  return null
}

interface Sample {
  bytes: number
  timestamp: number
  frames: number
  encodeSeconds: number
}

const samples = new WeakMap<RTCPeerConnection, Sample>()

function readNumber(stat: RTCStats, key: string): number | null {
  const value = (stat as RTCStats & Record<string, unknown>)[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readBoolean(stat: RTCStats, key: string): boolean | null {
  const value = (stat as RTCStats & Record<string, unknown>)[key]
  return typeof value === 'boolean' ? value : null
}

function readString(stat: RTCStats, key: string): string | null {
  const value = (stat as RTCStats & Record<string, unknown>)[key]
  return typeof value === 'string' ? value : null
}

export async function readStreamStats(
  pc: RTCPeerConnection,
  direction: 'inbound' | 'outbound'
): Promise<StreamStats | null> {
  const report = await pc.getStats()
  const entries = [...report.values()]
  const codecs = new Map<string, string>()
  let rttMs: number | null = null

  for (const stat of entries) {
    if (stat.type === 'codec') {
      const mime = readString(stat, 'mimeType')
      if (mime) codecs.set(stat.id, mime)
    }
    if (stat.type === 'candidate-pair' && readString(stat, 'state') === 'succeeded') {
      const nominated = (stat as RTCStats & { nominated?: boolean; selected?: boolean }).nominated
      const selected = (stat as RTCStats & { selected?: boolean }).selected
      if (nominated || selected) {
        const rtt = readNumber(stat, 'currentRoundTripTime')
        if (rtt !== null) rttMs = Math.round(rtt * 1000)
      }
    }
  }

  const video = entries.find(
    (stat) => stat.type === `${direction}-rtp` && readString(stat, 'kind') === 'video'
  )
  if (!video) return null
  const bytes = readNumber(video, direction === 'inbound' ? 'bytesReceived' : 'bytesSent') ?? 0
  const timestamp = video.timestamp
  const frames = readNumber(video, 'framesEncoded') ?? 0
  const encodeSeconds = readNumber(video, 'totalEncodeTime') ?? 0
  const previous = samples.get(pc)
  let bitrateMbps = 0
  if (previous && bytes >= previous.bytes && timestamp > previous.timestamp) {
    bitrateMbps = ((bytes - previous.bytes) * 8) / (timestamp - previous.timestamp) / 1000
  }
  samples.set(pc, { bytes, timestamp, frames, encodeSeconds })
  const newFrames = previous ? frames - previous.frames : 0
  const encodeMs =
    previous && newFrames > 0 ? Math.max(0, ((encodeSeconds - previous.encodeSeconds) * 1000) / newFrames) : null
  const limitation = readString(video, 'qualityLimitationReason')

  const codecId = readString(video, 'codecId')
  const mime = codecId ? codecs.get(codecId) : undefined
  const codec = mime ? mime.replace(/^video\//i, '').toUpperCase() : '—'

  const role = direction === 'outbound' ? 'Encoder' : 'Decoder'
  const implementation = readString(video, `${role.toLowerCase()}Implementation`)
  const engine = classifyEngine(implementation, readBoolean(video, `powerEfficient${role}`))

  return {
    engine,
    implementation: implementation && implementation !== 'unknown' ? implementation : null,
    width: readNumber(video, 'frameWidth') ?? 0,
    height: readNumber(video, 'frameHeight') ?? 0,
    fps: Math.round(readNumber(video, 'framesPerSecond') ?? 0),
    bitrateMbps,
    codec,
    rttMs,
    encodeMs,
    limitedBy: limitation === 'bandwidth' ? 'banda' : limitation === 'cpu' ? 'CPU' : null
  }
}

function worst(values: Array<number | null>): number | null {
  const known = values.filter((value): value is number => value !== null)
  return known.length > 0 ? Math.max(...known) : null
}

/** Soma os espectadores de uma live própria: um encoder em CPU em qualquer um deles aparece. */
export async function readHostStats(
  links: Array<{ pc: RTCPeerConnection; shared: boolean }>,
  share: ShareStats | null,
  maxBitrate: number
): Promise<StreamStats | null> {
  const rows = await Promise.all(
    links.map(async ({ pc, shared }) => ({ shared, stats: await readStreamStats(pc, 'outbound').catch(() => null) }))
  )
  const live = rows.flatMap((row) => (row.stats ? [{ shared: row.shared, stats: row.stats }] : []))
  if (live.length === 0) return null
  const own = live.filter((row) => !row.shared).map((row) => row.stats)
  const sharing = share !== null && own.length < live.length
  const main = own[0] ?? live[0].stats
  const cpuEncoders = own.filter((stats) => stats.engine === 'Software').length
  const gpuEncoders = own.length - cpuEncoders + (sharing ? 1 : 0)
  const limits = own.map((stats) => stats.limitedBy)
  const shareLimited = sharing && share.bitrate > 0 && share.bitrate < maxBitrate * 0.85
  return {
    ...main,
    ...(sharing ? { width: share.width, height: share.height, fps: share.fps } : {}),
    engine: cpuEncoders > 0 ? 'Software' : 'Hardware',
    implementation: sharing ? null : main.implementation,
    bitrateMbps: live.reduce((sum, row) => sum + row.stats.bitrateMbps, 0),
    rttMs: worst(live.map((row) => row.stats.rttMs)),
    encodeMs: worst([...own.map((stats) => stats.encodeMs), sharing && share.encodeMs > 0 ? share.encodeMs : null]),
    limitedBy: limits.includes('CPU') ? 'CPU' : limits.includes('banda') || shareLimited ? 'banda' : null,
    host: { viewers: live.length, gpuEncoders, cpuEncoders, shared: sharing }
  }
}
