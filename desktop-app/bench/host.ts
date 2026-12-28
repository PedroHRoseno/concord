/**
 * Transmissor do bench. Repete o que `MeshSession.handleWatch` faz para cada espectador, com o
 * mesmo `lib/sdp.ts` e o mesmo `lib/encode-share.ts` do app.
 */
import { applyVideoEncoding, preferOpus, preferVideoCodecs, tuneOpus } from '@renderer/lib/sdp'
import { EncodeFanout, encodeShareSupported } from '@renderer/lib/encode-share'
import { preferVideoCodecs as preferOldCodecs } from '@bench/sdp-antigo'

type Mode = 'antigo' | 'atual' | 'unico'

interface Link {
  id: string
  pc: RTCPeerConnection
  video: RTCRtpSender
}

const MAX_BITRATE = 12_000_000
const FPS = 60
const channel = new BroadcastChannel('bench')
const links = new Map<string, Link>()
const answers = new Map<string, (description: RTCSessionDescriptionInit) => void>()
const statsReplies = new Map<number, (rows: unknown[]) => void>()
let stream: MediaStream | null = null
let silence: MediaStreamTrack | null = null
let fanout: EncodeFanout | null = null
const hidden = document.createElement('video')
let counter = 0
let request = 0

channel.onmessage = async ({ data }) => {
  if (data.to !== 'host') return
  if (data.type === 'answer') answers.get(data.id)?.(data.description)
  if (data.type === 'ice') await links.get(data.id)?.pc.addIceCandidate(data.candidate).catch(() => undefined)
  if (data.type === 'stats') statsReplies.get(data.request)?.(data.rows)
}

function audioTrack(): MediaStreamTrack {
  if (silence) return silence
  const context = new AudioContext()
  const oscillator = context.createOscillator()
  const output = context.createMediaStreamDestination()
  oscillator.connect(output)
  oscillator.start()
  silence = output.stream.getAudioTracks()[0]
  return silence
}

async function capture(preview = false): Promise<void> {
  const old = stream
  stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: FPS, max: FPS }, width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 } },
    audio: false
  })
  stream.getVideoTracks()[0].contentHint = 'motion'
  if (fanout) await fanout.setTrack(stream.getVideoTracks()[0])
  else for (const link of links.values()) await link.video.replaceTrack(stream.getVideoTracks()[0])
  old?.getTracks().forEach((track) => track.stop())
  if (!preview) return
  // Como a 1.11.0 tirava a miniatura: um <video> fora da tela tocando a captura o tempo todo.
  hidden.muted = true
  hidden.srcObject = stream
  await hidden.play()
}

async function add(mode: Mode, drop: boolean, limitKbps = 0): Promise<string> {
  if (!stream) throw new Error('sem captura')
  const track = stream.getVideoTracks()[0]
  counter += 1
  const id = `v${counter}`
  const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' })
  const early: RTCIceCandidateInit[] = []
  pc.onicecandidate = (event) => {
    if (event.candidate) early.push(event.candidate.toJSON())
  }
  const transceiver = pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] })
  const audio = pc.addTransceiver(audioTrack(), { direction: 'sendonly', streams: [stream] })
  if (mode === 'antigo') preferOldCodecs(transceiver)
  else preferVideoCodecs(transceiver)
  preferOpus(audio)
  const link: Link = { id, pc, video: transceiver.sender }
  links.set(id, link)
  const offer = await pc.createOffer()
  offer.sdp = tuneOpus(offer.sdp ?? '', 256_000)
  await pc.setLocalDescription(offer)
  await applyVideoEncoding(transceiver.sender, MAX_BITRATE, FPS, 'motion')
  const answer = new Promise<RTCSessionDescriptionInit>((resolve) => answers.set(id, resolve))
  channel.postMessage({ to: 'viewers', type: 'offer', id, drop, description: pc.localDescription?.toJSON() })
  const description = await answer
  let sdp = description.sdp ?? ''
  if (limitKbps) sdp = sdp.replace(/(m=video[^\r\n]*\r\nc=[^\r\n]*\r\n)/, `$1b=AS:${limitKbps}\r\n`)
  await pc.setRemoteDescription({ type: 'answer', sdp })
  for (const candidate of early) channel.postMessage({ to: 'viewers', type: 'ice', id, candidate })
  pc.onicecandidate = (event) => {
    if (event.candidate) channel.postMessage({ to: 'viewers', type: 'ice', id, candidate: event.candidate.toJSON() })
  }
  await applyVideoEncoding(transceiver.sender, MAX_BITRATE, FPS, 'motion')
  if (mode === 'unico' && (await encodeShareSupported())) {
    fanout ??= new EncodeFanout(track, { maxBitrate: MAX_BITRATE, maxFramerate: FPS, contentHint: 'motion' })
    fanout.add(id, pc, transceiver.sender)
  }
  return id
}

function remove(id: string): void {
  const link = links.get(id)
  if (!link) return
  links.delete(id)
  fanout?.remove(id)
  link.pc.close()
  channel.postMessage({ to: 'viewers', type: 'close', id })
}

function stop(): void {
  for (const id of [...links.keys()]) remove(id)
  fanout?.close()
  fanout = null
  hidden.srcObject = null
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
}

async function snapshot(): Promise<unknown> {
  request += 1
  const mine = request
  const received = new Promise<unknown[]>((resolve) => {
    statsReplies.set(mine, resolve)
    setTimeout(() => resolve([]), 2000)
  })
  channel.postMessage({ to: 'viewers', type: 'stats', request: mine })
  const senders = []
  for (const link of links.values()) {
    const stats = [...(await link.pc.getStats()).values()] as Array<Record<string, never>>
    const outbound = stats.find((stat) => stat.type === 'outbound-rtp' && stat.kind === 'video') as
      | Record<string, number & string & boolean>
      | undefined
    if (!outbound) continue
    senders.push({
      id: link.id,
      shared: fanout?.isShared(link.id) ?? false,
      frames: outbound.framesEncoded ?? 0,
      encodeTime: outbound.totalEncodeTime ?? 0,
      bytes: outbound.bytesSent ?? 0,
      implementation: outbound.encoderImplementation ?? null,
      hardware: outbound.powerEfficientEncoder ?? null,
      limited: outbound.qualityLimitationReason ?? null,
      width: outbound.frameWidth ?? 0,
      height: outbound.frameHeight ?? 0
    })
  }
  return { at: performance.now(), senders, share: (await fanout?.stats()) ?? null, receivers: await received }
}

Object.assign(window, { bench: { capture, add, remove, stop, snapshot } })
