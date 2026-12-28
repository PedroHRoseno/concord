/**
 * Espectadores locais. No modo `descartar`, cada quadro recebido é trocado por um de 64x64
 * antes de decodificar: assim a GPU só sente o custo de quem transmite, que é o que interessa.
 */
import { tuneOpus } from '@renderer/lib/sdp'
import DropWorker from './drop.worker?worker&inline'

declare class RTCRtpScriptTransform {
  constructor(worker: Worker, options?: unknown)
}

interface Entry {
  pc: RTCPeerConnection
  video: HTMLVideoElement
}

const channel = new BroadcastChannel('bench')
const entries = new Map<string, Entry>()
const worker = new DropWorker()

channel.onmessage = async ({ data }) => {
  if (data.to !== 'viewers') return
  if (data.type === 'offer') {
    const pc = new RTCPeerConnection()
    const media = new MediaStream()
    const video = document.createElement('video')
    video.playsInline = true
    video.volume = 0.0001
    entries.set(data.id, { pc, video })
    pc.onicecandidate = (event) => {
      if (event.candidate) channel.postMessage({ to: 'host', type: 'ice', id: data.id, candidate: event.candidate.toJSON() })
    }
    pc.ontrack = (event) => {
      if (event.track.kind === 'video' && data.drop) {
        ;(event.receiver as unknown as { transform: unknown }).transform = new RTCRtpScriptTransform(worker, {})
      }
      media.addTrack(event.track)
      video.srcObject = media
      void video.play().catch(() => undefined)
    }
    await pc.setRemoteDescription(data.description)
    const answer = await pc.createAnswer()
    answer.sdp = tuneOpus(answer.sdp ?? '', 256_000)
    await pc.setLocalDescription(answer)
    channel.postMessage({ to: 'host', type: 'answer', id: data.id, description: pc.localDescription?.toJSON() })
  }
  if (data.type === 'ice') await entries.get(data.id)?.pc.addIceCandidate(data.candidate)
  if (data.type === 'close') {
    const entry = entries.get(data.id)
    entries.delete(data.id)
    if (entry) entry.video.srcObject = null
    entry?.pc.close()
  }
  if (data.type === 'stats') {
    const rows = []
    for (const [id, { pc }] of entries) {
      const stats = [...(await pc.getStats()).values()] as Array<Record<string, number & string>>
      const inbound = stats.find((stat) => stat.type === 'inbound-rtp' && stat.kind === 'video')
      const audio = stats.find((stat) => stat.type === 'inbound-rtp' && stat.kind === 'audio')
      if (!inbound) continue
      rows.push({
        id,
        frames: inbound.framesReceived ?? 0,
        decoded: inbound.framesDecoded ?? 0,
        bytes: inbound.bytesReceived ?? 0,
        freezes: inbound.freezeCount ?? 0,
        frozenFor: inbound.totalFreezesDuration ?? 0,
        pli: inbound.pliCount ?? 0,
        width: inbound.frameWidth ?? 0,
        height: inbound.frameHeight ?? 0,
        qp: inbound.qpSum ?? 0,
        jitterMs: inbound.jitterBufferEmittedCount ? (1000 * inbound.jitterBufferDelay) / inbound.jitterBufferEmittedCount : 0,
        avSyncMs:
          inbound.estimatedPlayoutTimestamp && audio?.estimatedPlayoutTimestamp
            ? inbound.estimatedPlayoutTimestamp - audio.estimatedPlayoutTimestamp
            : null
      })
    }
    channel.postMessage({ to: 'host', type: 'stats', request: data.request, rows })
  }
}

channel.postMessage({ to: 'host', type: 'viewers-ready' })
