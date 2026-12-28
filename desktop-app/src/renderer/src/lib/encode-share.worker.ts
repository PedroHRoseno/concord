/**
 * Um encoder de vídeo para todos os espectadores da mesma tela. O quadro capturado é
 * codificado uma vez e o resultado é copiado para a conexão de cada um, em vez de um encoder
 * por RTCPeerConnection.
 */
import type { ShareLimits, ShareReleaseReason, ShareReply, ShareRequest } from '@renderer/lib/encode-share-protocol'

interface EncodedSource {
  readonly writable: WritableStream<unknown>
  readonly availableOutgoingBitrate?: number
  onkeyframerequest: (() => void) | null
}

interface EncodedFrameInit {
  type: EncodedVideoChunkType
  width: number
  height: number
  payloadType: number
  mimeType: string
  rtpTimestampWithoutOffset: number
  presentationTimestamp: number
  data: ArrayBuffer
}

interface ShareScope {
  onrtcsenderencodedsource: ((event: { encodedSource: EncodedSource }) => void) | null
  onmessage: ((event: MessageEvent<ShareRequest>) => void) | null
  postMessage: (message: ShareReply) => void
  setInterval: typeof setInterval
  RTCEncodedVideoFrame: new (init: EncodedFrameInit) => unknown
}

interface Viewer {
  id: string
  source: EncodedSource
  writer: WritableStreamDefaultWriter<unknown>
  payloadType: number | null
  waitingKey: boolean
  slowSince: number
  sent: number
  skipped: number
}

const scope = self as unknown as ShareScope

/** Vários espectadores pedindo keyframe juntos viram um só. */
const KEY_GAP_MS = 400
/** Tela parada não gera quadros novos: o último é repetido para quem acabou de entrar. */
const IDLE_REPEAT_MS = 1000
const MAX_ENCODE_QUEUE = 2
const MIN_BITRATE = 600_000
/** Fatia da banda estimada que o vídeo usa. O resto fica para áudio, retransmissão e sondagem. */
const BANDWIDTH_SHARE = 0.9
const SLOW_MS = 4000
const SLOW_RATIO = 0.7
/** Diferença entre a época do NTP (1900) e a do relógio do sistema (1970). */
const NTP_EPOCH_MS = 2_208_988_800_000

const viewers = new Map<string, Viewer>()
let expected: string | null = null
let limits: ShareLimits = { maxBitrate: 8_000_000, maxFramerate: 60, contentHint: 'motion' }
let encoder: VideoEncoder | null = null
let config: VideoEncoderConfig | null = null
let sourceWidth = 0
let sourceHeight = 0
let scale = 1
let scaleVotes = 0
let bitrate = 0
let raisedAt = 0
let last: VideoFrame | null = null
/** Soma aplicada ao tempo da captura atual, para o RTP seguir contínuo quando a tela troca. */
let shift = 0
let lastFrameAt = 0
let lastEncodeAt = 0
let lastTimestamp = 0
let lastKeyAt = 0
let ntpOrigin = 0
let wantKey = true
let generation = 0
let failures = 0
let encodedFrames = 0
let keyFrames = 0
let droppedFrames = 0
let encodeMs = 0
let fps = 0
let countedAt = performance.now()
let countedFrames = 0
const startedAt = new Map<number, number>()

function active(): Viewer[] {
  return [...viewers.values()].filter((viewer) => viewer.payloadType !== null)
}

/**
 * O encoder próprio do WebRTC marca o RTP com o relógio NTP. Usar o mesmo aqui deixa a conexão
 * trocar de encoder sem salto no tempo, e mantém o áudio alinhado.
 */
function rtpTimestamp(timestamp: number): number {
  return Math.floor((ntpOrigin + timestamp / 1000) * 90) % 2 ** 32
}

/** Menor nível de H.264 Baseline que comporta a resolução e a cadência. */
function baselineCodec(width: number, height: number, framerate: number): string {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16)
  const rate = blocks * framerate
  const levels: Array<[number, number, string]> = [
    [3600, 108_000, '1f'],
    [8192, 245_760, '28'],
    [8704, 522_240, '2a'],
    [22_080, 589_824, '32'],
    [36_864, 983_040, '33']
  ]
  const level = levels.find(([size, speed]) => blocks <= size && rate <= speed)
  return `avc1.4200${level?.[2] ?? '34'}`
}

function detach(viewer: Viewer, reason: ShareReleaseReason): void {
  viewer.payloadType = null
  scope.postMessage({ type: 'detach', id: viewer.id, reason })
}

function fail(error: unknown): void {
  console.warn('Encoder compartilhado falhou.', error)
  encoder = null
  config = null
  failures += 1
  wantKey = true
  if (failures < 3) return
  for (const viewer of active()) detach(viewer, 'failed')
}

function deliver(chunk: EncodedVideoChunk, width: number, height: number): void {
  const began = startedAt.get(chunk.timestamp)
  if (began !== undefined) {
    startedAt.delete(chunk.timestamp)
    const spent = performance.now() - began
    encodeMs = encodeMs === 0 ? spent : encodeMs * 0.95 + spent * 0.05
  }
  encodedFrames += 1
  failures = 0
  if (chunk.type === 'key') keyFrames += 1
  const targets = active()
  for (const viewer of targets) {
    if (viewer.waitingKey && chunk.type !== 'key') {
      viewer.skipped += 1
      continue
    }
    // Fila cheia: esse espectador perde quadros até o próximo keyframe, sem segurar os outros.
    if ((viewer.writer.desiredSize ?? 1) < -MAX_ENCODE_QUEUE * 4) {
      viewer.waitingKey = true
      viewer.skipped += 1
      wantKey = true
      continue
    }
    viewer.waitingKey = false
    const data = new ArrayBuffer(chunk.byteLength)
    chunk.copyTo(data)
    try {
      const frame = new scope.RTCEncodedVideoFrame({
        type: chunk.type,
        width,
        height,
        payloadType: viewer.payloadType ?? 0,
        mimeType: 'video/H264',
        rtpTimestampWithoutOffset: rtpTimestamp(chunk.timestamp),
        presentationTimestamp: chunk.timestamp,
        data
      })
      viewer.writer.write(frame).catch(() => undefined)
      viewer.sent += 1
    } catch (error) {
      console.warn('Quadro recusado pela conexão.', error)
      detach(viewer, 'failed')
    }
  }
}

function configure(): void {
  if (sourceWidth < 2 || sourceHeight < 2) return
  const width = Math.max(2, Math.round((sourceWidth * scale) / 2) * 2)
  const height = Math.max(2, Math.round((sourceHeight * scale) / 2) * 2)
  if (bitrate === 0) bitrate = Math.min(limits.maxBitrate, 6_000_000)
  const next: VideoEncoderConfig = {
    codec: baselineCodec(width, height, limits.maxFramerate),
    width,
    height,
    bitrate: Math.round(bitrate),
    framerate: limits.maxFramerate,
    latencyMode: 'realtime',
    hardwareAcceleration: 'prefer-hardware',
    bitrateMode: 'constant',
    avc: { format: 'annexb' }
  }
  const resized = !config || config.width !== width || config.height !== height || config.codec !== next.codec
  try {
    if (!encoder || encoder.state === 'closed' || resized) {
      if (encoder && encoder.state !== 'closed') encoder.close()
      startedAt.clear()
      generation += 1
      const mine = generation
      encoder = new VideoEncoder({
        output: (chunk) => {
          if (mine === generation) deliver(chunk, width, height)
        },
        error: (error) => {
          if (mine === generation) fail(error)
        }
      })
      wantKey = true
      lastKeyAt = 0
    }
    encoder.configure(next)
    config = next
  } catch (error) {
    fail(error)
  }
}

function encode(frame: VideoFrame): void {
  if (active().length === 0) return
  if (!encoder || encoder.state === 'closed') configure()
  if (!encoder) return
  if (encoder.encodeQueueSize >= MAX_ENCODE_QUEUE) {
    droppedFrames += 1
    return
  }
  const now = performance.now()
  if (ntpOrigin === 0) ntpOrigin = performance.timeOrigin + now + NTP_EPOCH_MS - frame.timestamp / 1000
  const keyFrame = wantKey && (lastKeyAt === 0 || now - lastKeyAt >= KEY_GAP_MS)
  try {
    startedAt.set(frame.timestamp, now)
    if (startedAt.size > 120) startedAt.clear()
    encoder.encode(frame, { keyFrame })
    lastEncodeAt = now
    lastTimestamp = frame.timestamp
    if (keyFrame) {
      lastKeyAt = now
      wantKey = false
    }
  } catch (error) {
    fail(error)
  }
}

function onFrame(frame: VideoFrame, first: boolean): void {
  if (frame.displayWidth !== sourceWidth || frame.displayHeight !== sourceHeight) {
    sourceWidth = frame.displayWidth
    sourceHeight = frame.displayHeight
    // Já deixa o encoder pronto: quem migrar para cá só espera o keyframe.
    configure()
  }
  last?.close()
  last = frame
  lastFrameAt = performance.now()
  if (first) shift = lastTimestamp === 0 ? 0 : nextTimestamp() - frame.timestamp
  const timestamp = Math.max(frame.timestamp + shift, lastTimestamp + 1)
  if (timestamp === frame.timestamp) {
    encode(frame)
    return
  }
  const moved = new VideoFrame(frame, { timestamp })
  encode(moved)
  moved.close()
}

function nextTimestamp(): number {
  return lastTimestamp + Math.max(1, Math.round((performance.now() - lastEncodeAt) * 1000))
}

function repeat(): void {
  if (!last) return
  const copy = new VideoFrame(last, { timestamp: nextTimestamp() })
  encode(copy)
  copy.close()
}

async function pump(readable: ReadableStream<VideoFrame>): Promise<void> {
  const reader = readable.getReader()
  for (let first = true; ; first = false) {
    const { value, done } = await reader.read()
    if (done) return
    onFrame(value, first)
  }
}

function budget(viewer: Viewer): number {
  return (viewer.source.availableOutgoingBitrate ?? 0) * BANDWIDTH_SHARE
}

/** Em jogo, com pouca banda, reduz a resolução em vez de deixar a imagem virar blocos. */
function voteScale(): void {
  if (limits.contentHint !== 'motion' || sourceWidth === 0) return
  const pixels = sourceWidth * sourceHeight * limits.maxFramerate
  const wanted = bitrate / pixels
  const target = wanted < 0.01 ? 0.5 : wanted < 0.02 ? 2 / 3 : 1
  const down = target < scale
  const up = target > scale && wanted > (scale < 0.6 ? 0.014 : 0.028)
  if (!down && !up) {
    scaleVotes = 0
    return
  }
  scaleVotes += 1
  if (scaleVotes < (down ? 6 : 16)) return
  scaleVotes = 0
  scale = target
  configure()
}

function control(): void {
  const now = performance.now()
  if (now - countedAt >= 1000) {
    fps = Math.round(((encodedFrames - countedFrames) * 1000) / (now - countedAt))
    countedAt = now
    countedFrames = encodedFrames
  }
  if (last && active().length > 0) {
    const pendingKey = wantKey && now - lastFrameAt > 120 && now - lastKeyAt >= KEY_GAP_MS
    if (pendingKey || now - lastEncodeAt > IDLE_REPEAT_MS) repeat()
  }
  const ready = active().filter((viewer) => budget(viewer) > 0)
  if (ready.length === 0) return
  if (ready.length > 1) {
    const sorted = [...ready].sort((a, b) => budget(a) - budget(b))
    const [slowest, next] = sorted
    const reference = Math.min(budget(next), limits.maxBitrate)
    if (budget(slowest) < reference * SLOW_RATIO) {
      if (slowest.slowSince === 0) slowest.slowSince = now
      if (now - slowest.slowSince > SLOW_MS) {
        detach(slowest, 'slow')
        return
      }
    } else slowest.slowSince = 0
    for (const viewer of sorted.slice(1)) viewer.slowSince = 0
  }
  const target = Math.max(MIN_BITRATE, Math.min(limits.maxBitrate, ...ready.map(budget)))
  const lower = target < bitrate * 0.92
  const higher = target > bitrate * 1.08 && now - raisedAt > 1000
  if (lower || higher) {
    bitrate = target
    raisedAt = now
    if (encoder) configure()
  }
  voteScale()
}

scope.onrtcsenderencodedsource = ({ encodedSource }) => {
  const id = expected
  expected = null
  if (id === null) return
  viewers.set(id, {
    id,
    source: encodedSource,
    writer: encodedSource.writable.getWriter(),
    payloadType: null,
    waitingKey: true,
    slowSince: 0,
    sent: 0,
    skipped: 0
  })
  encodedSource.onkeyframerequest = () => {
    wantKey = true
  }
  scope.postMessage({ type: 'attached', id })
}

scope.onmessage = ({ data }) => {
  switch (data.type) {
    case 'expect':
      expected = data.id
      scope.postMessage({ type: 'expecting', id: data.id })
      return
    case 'source':
      void pump(data.readable)
      return
    case 'limits':
      limits = data.limits
      bitrate = Math.min(bitrate || limits.maxBitrate, limits.maxBitrate)
      if (limits.contentHint !== 'motion') scale = 1
      if (encoder) configure()
      return
    case 'activate': {
      const viewer = viewers.get(data.id)
      if (!viewer || viewer.payloadType !== null) return
      viewer.payloadType = data.payloadType
      viewer.waitingKey = true
      wantKey = true
      return
    }
    case 'release': {
      const viewer = viewers.get(data.id)
      viewers.delete(data.id)
      const done = (): void => scope.postMessage({ type: 'released', id: data.id })
      if (!viewer) done()
      else viewer.writer.close().then(done, done)
      return
    }
    case 'stats':
      scope.postMessage({
        type: 'stats',
        request: data.request,
        stats: {
          width: config?.width ?? 0,
          height: config?.height ?? 0,
          bitrate,
          fps,
          encodedFrames,
          keyFrames,
          droppedFrames,
          encodeMs,
          viewers: [...viewers.values()].map((viewer) => ({
            id: viewer.id,
            sent: viewer.sent,
            skipped: viewer.skipped,
            budget: budget(viewer),
            active: viewer.payloadType !== null
          }))
        }
      })
      return
  }
}

scope.setInterval(control, 250)
