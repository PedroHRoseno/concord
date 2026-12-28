import EncodeShareWorker from '@renderer/lib/encode-share.worker?worker&inline'
import type {
  ShareLimits,
  ShareReleaseReason,
  ShareReply,
  ShareRequest,
  ShareStats
} from '@renderer/lib/encode-share-protocol'

export type { ShareLimits, ShareStats }

type EncodedSourceSender = RTCRtpSender & { createEncodedSource?: (worker: Worker) => Promise<void> }

type TrackProcessor = new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }

const STEP_TIMEOUT_MS = 3000

function trackProcessor(): TrackProcessor | null {
  return (globalThis as { MediaStreamTrackProcessor?: TrackProcessor }).MediaStreamTrackProcessor ?? null
}

let support: Promise<boolean> | null = null

async function detectSupport(): Promise<boolean> {
  const scope = globalThis as { RTCEncodedVideoFrame?: unknown }
  if (typeof RTCRtpSender === 'undefined' || !('createEncodedSource' in RTCRtpSender.prototype)) return false
  if (!scope.RTCEncodedVideoFrame || !trackProcessor() || typeof VideoEncoder === 'undefined') return false
  try {
    const result = await VideoEncoder.isConfigSupported({
      codec: 'avc1.42002a',
      width: 1920,
      height: 1080,
      bitrate: 8_000_000,
      framerate: 60,
      latencyMode: 'realtime',
      hardwareAcceleration: 'prefer-hardware',
      avc: { format: 'annexb' }
    })
    return result.supported === true
  } catch {
    return false
  }
}

/** Só vale a pena com encoder de GPU: sem ele, cada conexão segue com o próprio encoder. */
export function encodeShareSupported(): Promise<boolean> {
  support ??= detectSupport()
  return support
}

/** O encoder único produz H.264 Baseline; outro codec negociado volta ao caminho comum. */
function sharedPayloadType(sender: RTCRtpSender): number | null {
  const codec = sender.getParameters().codecs[0]
  if (!codec || codec.mimeType.toLowerCase() !== 'video/h264') return null
  const line = (codec.sdpFmtpLine ?? '').toLowerCase()
  if (!/profile-level-id=4200/.test(line) || !/packetization-mode=1/.test(line)) return null
  return codec.payloadType
}

/** O worker com o encoder e as conexões que estão nele. */
class EncodeShare {
  private readonly worker = new EncodeShareWorker()
  private readonly ids = new Set<string>()
  private readonly waiting = new Map<string, () => void>()
  private readonly statsWaiting = new Map<number, (stats: ShareStats) => void>()
  private attaching: Promise<unknown> = Promise.resolve()
  private request = 0
  private closed = false
  private source: MediaStreamTrack | null = null

  constructor(
    track: MediaStreamTrack,
    limits: ShareLimits,
    private readonly onDetach: (id: string, reason: ShareReleaseReason) => void
  ) {
    this.worker.onmessage = (event: MessageEvent<ShareReply>) => this.receive(event.data)
    this.setLimits(limits)
    this.setTrack(track)
  }

  get size(): number {
    return this.ids.size
  }

  setLimits(limits: ShareLimits): void {
    this.send({ type: 'limits', limits })
  }

  /** A troca de tela não mexe nas conexões: só a origem dos quadros muda. */
  setTrack(track: MediaStreamTrack): void {
    const Processor = trackProcessor()
    if (!Processor) return
    this.source?.stop()
    // A cópia pode ser encerrada sem parar a captura, que continua na prévia local.
    this.source = track.clone()
    const { readable } = new Processor({ track: this.source })
    this.send({ type: 'source', readable }, [readable as unknown as Transferable])
  }

  /** O sender precisa estar sem track. `false` quando a conexão precisa do próprio encoder. */
  attach(id: string, sender: RTCRtpSender): Promise<boolean> {
    // O worker recebe a fonte sem dizer de quem é, então as conexões entram uma por vez.
    const job = this.attaching.then(async () => {
      if (this.closed) return false
      this.ids.add(id)
      try {
        await this.step(`expecting:${id}`, () => this.send({ type: 'expect', id }))
        const attached = this.step(`attached:${id}`, () => undefined)
        attached.catch(() => undefined)
        await (sender as EncodedSourceSender).createEncodedSource?.(this.worker)
        await attached
        return true
      } catch (error) {
        console.warn('Encoder compartilhado indisponível para esta conexão.', error)
        this.ids.delete(id)
        return false
      }
    })
    this.attaching = job
    return job
  }

  activate(id: string, payloadType: number): void {
    if (this.ids.has(id)) this.send({ type: 'activate', id, payloadType })
  }

  /** Depois disso o sender aceita `replaceTrack` e passa a usar o encoder dele. */
  async release(id: string): Promise<void> {
    if (!this.ids.delete(id) || this.closed) return
    await this.step(`released:${id}`, () => this.send({ type: 'release', id })).catch(() => undefined)
  }

  stats(): Promise<ShareStats | null> {
    if (this.closed) return Promise.resolve(null)
    this.request += 1
    const request = this.request
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.statsWaiting.delete(request)
        resolve(null)
      }, STEP_TIMEOUT_MS)
      this.statsWaiting.set(request, (stats) => {
        window.clearTimeout(timer)
        resolve(stats)
      })
      this.send({ type: 'stats', request })
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.ids.clear()
    this.source?.stop()
    this.worker.terminate()
  }

  private send(message: ShareRequest, transfer: Transferable[] = []): void {
    if (!this.closed) this.worker.postMessage(message, transfer)
  }

  private step(name: string, begin: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.waiting.delete(name)
        reject(new Error(`Sem resposta do encoder: ${name}`))
      }, STEP_TIMEOUT_MS)
      this.waiting.set(name, () => {
        window.clearTimeout(timer)
        this.waiting.delete(name)
        resolve()
      })
      begin()
    })
  }

  private receive(message: ShareReply): void {
    switch (message.type) {
      case 'expecting':
      case 'attached':
      case 'released':
        this.waiting.get(`${message.type}:${message.id}`)?.()
        return
      case 'detach':
        if (this.ids.has(message.id)) this.onDetach(message.id, message.reason)
        return
      case 'stats':
        this.statsWaiting.get(message.request)?.(message.stats)
        this.statsWaiting.delete(message.request)
        return
    }
  }
}

interface Member {
  id: string
  pc: RTCPeerConnection
  sender: RTCRtpSender
  since: number
  shared: boolean
  blockedUntil: number
}

const TICK_MS = 1000
/** Tempo para a estimativa de banda de quem entrou sair do valor inicial. */
const SETTLE_MS = 4000
const SLOW_COOLDOWN_MS = 60_000
/** Quem entra no grupo não pode puxar a qualidade dos outros para baixo. */
const JOIN_RATIO = 0.85
const GROUP_RATIO = 0.7

async function availableBitrate(pc: RTCPeerConnection): Promise<number> {
  const report = await pc.getStats()
  let best = 0
  report.forEach((stat: RTCStats & { availableOutgoingBitrate?: number }) => {
    if (stat.type === 'candidate-pair') best = Math.max(best, stat.availableOutgoingBitrate ?? 0)
  })
  return best
}

/**
 * Decide, para uma live, quem usa o encoder único. Todo mundo entra com o encoder da própria
 * conexão, como sempre foi. Quando dois ou mais têm banda parecida, eles passam a dividir um só;
 * quem fica lento volta ao próprio encoder. Nenhuma troca renegocia a conexão.
 */
export class EncodeFanout {
  private readonly members = new Map<string, Member>()
  private share: EncodeShare | null = null
  private queue: Promise<void> = Promise.resolve()
  private busy = false
  private closed = false
  private readonly timer = window.setInterval(() => void this.tick(), TICK_MS)

  constructor(
    private track: MediaStreamTrack,
    private limits: ShareLimits
  ) {}

  add(id: string, pc: RTCPeerConnection, sender: RTCRtpSender): void {
    if (this.closed || this.members.get(id)?.pc === pc) return
    this.members.set(id, { id, pc, sender, since: performance.now(), shared: false, blockedUntil: 0 })
  }

  remove(id: string): void {
    const member = this.members.get(id)
    if (!member) return
    this.members.delete(id)
    if (!member.shared) return
    void this.enqueue(async () => {
      await this.share?.release(id)
      this.closeIfEmpty()
    })
  }

  /** As conexões daqui têm a track trocada por `setTrack`, não por quem as criou. */
  has(id: string): boolean {
    return this.members.has(id)
  }

  isShared(id: string): boolean {
    return this.members.get(id)?.shared === true
  }

  setLimits(limits: ShareLimits): void {
    this.limits = limits
    this.share?.setLimits(limits)
  }

  /** Troca a origem do vídeo em todas as conexões, com encoder próprio ou não. */
  setTrack(track: MediaStreamTrack): Promise<void> {
    return this.enqueue(async () => {
      this.track = track
      this.share?.setTrack(track)
      for (const member of this.members.values()) {
        if (member.shared) continue
        try {
          await member.sender.replaceTrack(track)
        } catch (error) {
          console.warn('Falha ao trocar a tela de uma conexão.', error)
        }
      }
    })
  }

  stats(): Promise<ShareStats | null> {
    return this.share?.stats() ?? Promise.resolve(null)
  }

  close(): void {
    this.closed = true
    window.clearInterval(this.timer)
    this.members.clear()
    this.share?.close()
    this.share = null
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    this.queue = this.queue
      .then(() => (this.closed ? undefined : job()))
      .catch((error) => console.warn('Falha ao trocar de encoder.', error))
    return this.queue
  }

  private async tick(): Promise<void> {
    if (this.busy || this.closed) return
    this.busy = true
    try {
      await this.rebalance()
    } catch (error) {
      console.warn('Falha ao avaliar o encoder único.', error)
    } finally {
      this.busy = false
    }
  }

  private async rebalance(): Promise<void> {
    const now = performance.now()
    const waiting = [...this.members.values()].filter(
      (member) =>
        !member.shared &&
        member.pc.connectionState === 'connected' &&
        now - member.since > SETTLE_MS &&
        now > member.blockedUntil &&
        sharedPayloadType(member.sender) !== null
    )
    const grouped = [...this.members.values()].some((member) => member.shared)
    if (waiting.length < (grouped ? 1 : 2)) return
    const rates = await Promise.all(
      waiting.map(async (member) => ({
        member,
        rate: Math.min(await availableBitrate(member.pc), this.limits.maxBitrate)
      }))
    )
    const reference = grouped
      ? ((await this.stats())?.bitrate ?? this.limits.maxBitrate) * JOIN_RATIO
      : Math.max(...rates.map((item) => item.rate)) * GROUP_RATIO
    const fit = rates.filter((item) => item.rate > 0 && item.rate >= reference)
    if (fit.length < (grouped ? 1 : 2)) return
    for (const { member } of fit) await this.enqueue(() => this.promote(member))
  }

  private async promote(member: Member): Promise<void> {
    const payloadType = sharedPayloadType(member.sender)
    if (payloadType === null || !this.holds(member)) return
    this.share ??= new EncodeShare(this.track, this.limits, (id, reason) => {
      const slow = this.members.get(id)
      if (slow) void this.enqueue(() => this.demote(slow, reason))
    })
    const share = this.share
    // Espera o worker responder antes de tirar a track, para a imagem não ficar parada à toa.
    await share.stats()
    await member.sender.replaceTrack(null)
    if (await share.attach(member.id, member.sender)) {
      if (!this.holds(member)) {
        await share.release(member.id)
        this.closeIfEmpty()
        return
      }
      member.shared = true
      share.activate(member.id, payloadType)
      return
    }
    member.blockedUntil = Infinity
    if (this.holds(member)) await member.sender.replaceTrack(this.track)
    this.closeIfEmpty()
  }

  private async demote(member: Member, reason: ShareReleaseReason): Promise<void> {
    if (!member.shared || !this.holds(member)) return
    member.shared = false
    member.blockedUntil = reason === 'slow' ? performance.now() + SLOW_COOLDOWN_MS : Infinity
    await this.share?.release(member.id)
    if (this.holds(member)) await member.sender.replaceTrack(this.track)
    this.closeIfEmpty()
  }

  private holds(member: Member): boolean {
    return !this.closed && this.members.get(member.id) === member
  }

  private closeIfEmpty(): void {
    if ([...this.members.values()].some((member) => member.shared)) return
    this.share?.close()
    this.share = null
  }
}
