export function tuneOpus(sdp: string, maxAverageBitrate: number): string {
  const match = /a=rtpmap:(\d+)\s+opus\/48000(?:\/2)?/i.exec(sdp)
  if (!match) return sdp
  const payloadType = match[1]
  const line = `a=fmtp:${payloadType} minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=${maxAverageBitrate};usedtx=0`
  const fmtp = new RegExp(`a=fmtp:${payloadType}[^\\r\\n]*`)
  if (fmtp.test(sdp)) return sdp.replace(fmtp, line)
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n'
  return sdp.replace(match[0], `${match[0]}${eol}${line}`)
}

export function tuneOpusVoice(sdp: string, maxAverageBitrate: number): string {
  const match = /a=rtpmap:(\d+)\s+opus\/48000(?:\/2)?/i.exec(sdp)
  if (!match) return sdp
  const payloadType = match[1]
  const line = `a=fmtp:${payloadType} minptime=10;useinbandfec=1;stereo=0;sprop-stereo=0;maxaveragebitrate=${maxAverageBitrate};usedtx=0`
  const fmtp = new RegExp(`a=fmtp:${payloadType}[^\\r\\n]*`)
  if (fmtp.test(sdp)) return sdp.replace(fmtp, line)
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n'
  return sdp.replace(match[0], `${match[0]}${eol}${line}`)
}

function primaryRank(mimeType: string): number {
  switch (mimeType.toLowerCase()) {
    case 'video/h264':
      return 0
    case 'video/vp9':
      return 1
    case 'video/av1':
      return 2
    case 'video/vp8':
      return 3
    default:
      return 6
  }
}

/**
 * Entre as variantes de H.264, prefere Baseline (profile-level-id 4200xx) com
 * packetization-mode=1. Medido numa RX 6750 XT: com 42001f o Chromium usa o encoder da GPU
 * (MediaFoundationVideoEncodeAccelerator / AMF), enquanto com Constrained Baseline (42e0xx)
 * ele cai no OpenH264 por software, que não segura 1080p60. Constrained Baseline fica como
 * segunda opção para pares que só ofereçam ele.
 */
const H264_PROFILES = ['4200', '42e0', '4d00']

function h264Rank(fmtp: string | undefined): number {
  const line = (fmtp ?? '').toLowerCase()
  const profile = /profile-level-id=([0-9a-f]{6})/.exec(line)?.[1] ?? ''
  const index = H264_PROFILES.findIndex((prefix) => profile.startsWith(prefix))
  const rank = (index < 0 ? H264_PROFILES.length : index) * 0.01
  return /packetization-mode=1/.test(line) ? rank : rank + 0.03
}

function codecPayload(codec: RTCRtpCodec): number | undefined {
  const extra = codec as RTCRtpCodec & { payloadType?: number; preferredPayloadType?: number }
  return extra.payloadType ?? extra.preferredPayloadType
}

export function orderVideoCodecs(codecs: RTCRtpCodec[]): RTCRtpCodec[] {
  const score = (codec: RTCRtpCodec): number => {
    const mime = codec.mimeType.toLowerCase()
    if (mime === 'video/rtx' || mime === 'video/red' || mime === 'video/ulpfec' || mime === 'video/flexfec-03') {
      const apt = codec.sdpFmtpLine?.match(/apt=(\d+)/)?.[1]
      const primary = codecs.find((item) => String(codecPayload(item)) === apt)
      if (!primary) return 5
      const base = primaryRank(primary.mimeType) + 0.1
      return primary.mimeType.toLowerCase() === 'video/h264' ? base + h264Rank(primary.sdpFmtpLine) : base
    }
    const rank = primaryRank(mime)
    return mime === 'video/h264' ? rank + h264Rank(codec.sdpFmtpLine) : rank
  }
  return [...codecs].sort((a, b) => score(a) - score(b))
}

export function preferVideoCodecs(transceiver: RTCRtpTransceiver): void {
  const caps = RTCRtpSender.getCapabilities('video')
  if (!caps) return
  try {
    transceiver.setCodecPreferences(orderVideoCodecs(caps.codecs))
  } catch (error) {
    console.warn('Preferência de codec de vídeo ignorada.', error)
  }
}

export function preferOpus(transceiver: RTCRtpTransceiver): void {
  const caps = RTCRtpSender.getCapabilities('audio')
  if (!caps) return
  const codecs = [...caps.codecs].sort((a, b) => {
    const aOpus = a.mimeType.toLowerCase() === 'audio/opus' ? 0 : 1
    const bOpus = b.mimeType.toLowerCase() === 'audio/opus' ? 0 : 1
    return aOpus - bOpus
  })
  try {
    transceiver.setCodecPreferences(codecs)
  } catch (error) {
    console.warn('Preferência de Opus ignorada.', error)
  }
}

/**
 * Aplica limites ao encoder. Só chama `setParameters` quando algo mudou: cada chamada pode
 * reconfigurar o encoder da GPU e causar um soluço de frame time no meio da partida.
 * Em `motion` (jogos) usa `maintain-framerate`, que mantém a cadência e evita quedas
 * bruscas; em `detail` (texto, código) mantém a resolução.
 */
export async function applyVideoEncoding(
  sender: RTCRtpSender,
  maxBitrate: number,
  maxFramerate: number,
  contentHint: 'motion' | 'detail'
): Promise<void> {
  const params = sender.getParameters()
  if (!params.encodings || params.encodings.length === 0) {
    params.encodings = [{}]
  }
  const encoding = params.encodings[0]
  const degradation: RTCDegradationPreference =
    contentHint === 'motion' ? 'maintain-framerate' : 'maintain-resolution'
  const unchanged =
    encoding.maxBitrate === maxBitrate &&
    encoding.maxFramerate === maxFramerate &&
    encoding.priority === 'high' &&
    params.degradationPreference === degradation
  if (unchanged) return
  encoding.maxBitrate = maxBitrate
  encoding.maxFramerate = maxFramerate
  encoding.priority = 'high'
  params.degradationPreference = degradation
  await sender.setParameters(params)
}
