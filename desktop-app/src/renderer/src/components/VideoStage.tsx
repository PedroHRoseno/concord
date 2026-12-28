import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import {
  Activity,
  Expand,
  EyeOff,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Video,
  VideoOff,
  Volume2,
  VolumeX
} from 'lucide-react'
import { isMobile } from '@renderer/lib/platform'
import { clampTile, defaultCamSize, resizeBox, type ResizeEdge, type TileBox } from '@renderer/lib/stage-layout'
import { readStreamStats, type StreamStats } from '@renderer/lib/stats'
import { isHibernating } from '@renderer/lib/hibernate'
import { Avatar } from '@renderer/components/Avatar'
import { StatsOverlay } from '@renderer/components/StatsOverlay'
import {
  applySink,
  clampVolume,
  openPlayback,
  readFloatingWebcams,
  readSinkId,
  subscribeFloatingWebcams,
  subscribeSink,
  writeFloatingWebcams,
  type PlaybackGraph
} from '@renderer/lib/playback'

export interface StreamDetails {
  kind: string
  sourceName: string
  quality: string
  audio: string
}

export interface FloatCam {
  id: string
  name: string
  media: MediaStream
  avatar?: string
  accent?: string
  peerId?: string
}

export interface StagePoster {
  name: string
  avatar?: string
  accent?: string
  peerId?: string
  webcam: boolean
}

interface VideoStageProps {
  media: MediaStream
  isSelf: boolean
  volume: number
  muted: boolean
  pc: RTCPeerConnection | null
  readStats?: () => Promise<StreamStats | null>
  direction: 'inbound' | 'outbound'
  focused: boolean
  chrome: boolean
  canvas: boolean
  details: StreamDetails | null
  webcams: FloatCam[]
  poster?: StagePoster
  onVolume: (value: number) => void
  onMuted: (value: boolean) => void
  onFocus: () => void
  onExitFocus: () => void
  onToggleWatch: (() => void) | null
  fullscreenHost?: RefObject<HTMLElement | null>
  onFrame?: (image: string) => void
}

interface WebkitVideo extends HTMLVideoElement {
  webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture') => void
  webkitPresentationMode?: string
}

function tileOf(node: HTMLElement): HTMLElement {
  return (node.closest('.stage-tile') as HTMLElement | null) ?? node
}

function inHud(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('[data-hud]'))
}

function factLines(details: StreamDetails | null): Array<{ label: string; value: string }> {
  if (!details) return []
  return [
    { label: 'Tipo', value: details.kind },
    { label: 'Janela', value: details.sourceName },
    { label: 'Qualidade', value: details.quality },
    { label: 'Áudio', value: details.audio }
  ]
}

function FrameVeil({ webcam, name, avatar, accent, peerId }: { webcam: boolean; name: string; avatar?: string; accent?: string; peerId?: string }) {
  if (webcam) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-elevated">
        <Avatar name={name} src={avatar} accent={accent} peerId={peerId} size="md" />
      </div>
    )
  }
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-app/80 text-sm text-white/80 backdrop-blur-sm">
      Sincronizando
    </div>
  )
}

/** Mínimo e margem da webcam flutuante; a margem de 8 px também deixa livres as alças de resize do tile no modo livre. */
const CAM_MIN_W = 120
const CAM_MIN_H = 68
const CAM_MARGIN = 8

/** As mesmas 8 alças do Rnd nos tiles do palco: 4 bordas e 4 cantos. Os cantos ficam por cima das bordas. */
const CAM_HANDLES: Array<{ edge: ResizeEdge; className: string }> = [
  { edge: 'n', className: 'inset-x-4 top-0 h-2 cursor-ns-resize' },
  { edge: 's', className: 'inset-x-4 bottom-0 h-2 cursor-ns-resize' },
  { edge: 'w', className: 'inset-y-4 left-0 w-2 cursor-ew-resize' },
  { edge: 'e', className: 'inset-y-4 right-0 w-2 cursor-ew-resize' },
  { edge: 'nw', className: 'left-0 top-0 h-4 w-4 cursor-nwse-resize' },
  { edge: 'ne', className: 'right-0 top-0 h-4 w-4 cursor-nesw-resize' },
  { edge: 'sw', className: 'bottom-0 left-0 h-4 w-4 cursor-nesw-resize' },
  { edge: 'se', className: 'bottom-0 right-0 h-4 w-4 cursor-nwse-resize' }
]

/** Mantém a webcam dentro da área, com a margem, respeitando o tamanho mínimo. */
function fitCam(box: TileBox, areaW: number, areaH: number): TileBox {
  const inner = clampTile(
    { x: box.x - CAM_MARGIN, y: box.y - CAM_MARGIN, w: box.w, h: box.h },
    Math.max(1, areaW - CAM_MARGIN * 2),
    Math.max(1, areaH - CAM_MARGIN * 2)
  )
  return { x: inner.x + CAM_MARGIN, y: inner.y + CAM_MARGIN, w: inner.w, h: inner.h }
}

function FloatingCam({ cam, index }: { cam: FloatCam; index: number }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [box, setBox] = useState<TileBox>({ x: 12, y: 12 + index * 108, w: 160, h: 90 })
  const [frame, setFrame] = useState(false)
  const gesture = useRef<{ mode: 'move' | ResizeEdge; px: number; py: number; start: TileBox } | null>(null)
  const area = useRef({ w: 0, h: 0 })

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setFrame(false)
    const mark = () => setFrame(true)
    video.addEventListener('playing', mark)
    video.srcObject = cam.media
    void video.play().catch(() => undefined)
    return () => {
      video.removeEventListener('playing', mark)
      video.pause()
      video.srcObject = null
    }
  }, [cam.media])

  // Tamanho inicial proporcional ao palco (em tela cheia deixa de ser um selo de 160 px) e, quando a área muda
  // (entrar ou sair da tela cheia, redimensionar a janela), a posição acompanha o palco e o tamanho
  // acompanha o tamanho padrão da webcam para aquele palco.
  useLayoutEffect(() => {
    const parent = rootRef.current?.parentElement
    if (!parent) return
    const initialW = parent.clientWidth
    const initialH = parent.clientHeight
    area.current = { w: initialW, h: initialH }
    if (initialW > 0 && initialH > 0) {
      const size = defaultCamSize(initialW)
      setBox(fitCam({ x: 12, y: 12 + index * (size.h + 8), ...size }, initialW, initialH))
    }
    const observer = new ResizeObserver(() => {
      const w = parent.clientWidth
      const h = parent.clientHeight
      const prev = area.current
      if (w < 1 || h < 1 || (w === prev.w && h === prev.h)) return
      area.current = { w, h }
      if (prev.w < 1 || prev.h < 1 || gesture.current) return
      const kx = w / prev.w
      const ky = h / prev.h
      // O tamanho segue o padrão do palco (limitado a 360 px), não a largura crua: escalar por kx
      // levava a webcam de 160 px num tile a ~935 px em tela cheia, cobrindo quase metade da live.
      const ks = defaultCamSize(w).w / defaultCamSize(prev.w).w
      setBox((current) => fitCam({ x: current.x * kx, y: current.y * ky, w: current.w * ks, h: current.h * ks }, w, h))
    })
    observer.observe(parent)
    return () => observer.disconnect()
  }, [])

  function begin(event: ReactPointerEvent<HTMLElement>, mode: 'move' | ResizeEdge): void {
    // O palco por trás faz pan e foco com o ponteiro; a webcam não pode deixar o gesto vazar para ele.
    event.stopPropagation()
    if (event.button !== 0) return
    const root = rootRef.current
    if (!root) return
    gesture.current = { mode, px: event.clientX, py: event.clientY, start: box }
    root.setPointerCapture(event.pointerId)
  }

  function move(event: ReactPointerEvent<HTMLDivElement>): void {
    const current = gesture.current
    if (!current) return
    const parent = event.currentTarget.parentElement
    const areaW = parent?.clientWidth ?? area.current.w
    const areaH = parent?.clientHeight ?? area.current.h
    const dx = event.clientX - current.px
    const dy = event.clientY - current.py
    if (current.mode === 'move') {
      const maxX = Math.max(CAM_MARGIN, areaW - current.start.w - CAM_MARGIN)
      const maxY = Math.max(CAM_MARGIN, areaH - current.start.h - CAM_MARGIN)
      setBox({
        ...current.start,
        x: Math.min(maxX, Math.max(CAM_MARGIN, current.start.x + dx)),
        y: Math.min(maxY, Math.max(CAM_MARGIN, current.start.y + dy))
      })
      return
    }
    // O resize trabalha na área já descontada da margem, para a webcam nunca encostar nas bordas do palco.
    const resized = resizeBox(
      { ...current.start, x: current.start.x - CAM_MARGIN, y: current.start.y - CAM_MARGIN },
      current.mode,
      dx,
      dy,
      Math.max(1, areaW - CAM_MARGIN * 2),
      Math.max(1, areaH - CAM_MARGIN * 2),
      CAM_MIN_W,
      CAM_MIN_H
    )
    setBox({ x: resized.x + CAM_MARGIN, y: resized.y + CAM_MARGIN, w: resized.w, h: resized.h })
  }

  function end(): void {
    gesture.current = null
  }

  return (
    <div
      ref={rootRef}
      data-hud
      className="stage-no-drag group absolute z-20 touch-none select-none cursor-grab overflow-hidden rounded-lg bg-black shadow-lg ring-1 ring-white/20 transition-shadow hover:ring-white/40 active:cursor-grabbing"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onPointerDown={(event) => begin(event, 'move')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDragStart={(event) => event.preventDefault()}
    >
      <video ref={videoRef} autoPlay playsInline muted className={`pointer-events-none h-full w-full object-cover transition-opacity duration-300 ${frame ? 'opacity-100' : 'opacity-0'}`} />
      {frame ? null : <FrameVeil webcam name={cam.name} avatar={cam.avatar} accent={cam.accent} peerId={cam.peerId} />}
      <span className="pointer-events-none absolute bottom-1 left-1 max-w-[calc(100%-1.5rem)] truncate rounded bg-black/70 px-1.5 text-[10px] text-white">
        {cam.name}
      </span>
      <span className="pointer-events-none absolute bottom-1 right-1 h-2.5 w-2.5 border-b-2 border-r-2 border-white/70 opacity-0 transition-opacity group-hover:opacity-100" />
      {CAM_HANDLES.map((handle) => (
        <div
          key={handle.edge}
          data-hud
          className={`absolute z-10 ${handle.className}`}
          onPointerDown={(event) => begin(event, handle.edge)}
        />
      ))}
    </div>
  )
}

export function VideoStage({
  media,
  isSelf,
  volume,
  muted,
  pc,
  readStats,
  direction,
  focused,
  chrome,
  canvas,
  details,
  webcams,
  poster,
  onVolume,
  onMuted,
  onFocus,
  onExitFocus,
  onToggleWatch,
  fullscreenHost,
  onFrame
}: VideoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const graphRef = useRef<PlaybackGraph | null>(null)
  const scaleRef = useRef(1)
  const panRef = useRef({ x: 0, y: 0 })
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const [transform, setTransform] = useState('translate(0px, 0px) scale(1)')
  const [zoomed, setZoomed] = useState(false)
  const [showStats, setShowStats] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [stats, setStats] = useState<StreamStats | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [pip, setPip] = useState(false)
  const [infoPinned, setInfoPinned] = useState(false)
  const [frame, setFrame] = useState(false)
  const [floatsOn, setFloatsOn] = useState(readFloatingWebcams)
  const cssCleanup = useRef<(() => void) | null>(null)
  /** 'native' = Fullscreen API no container; 'css' = fallback que estica o tile e põe a janela em tela cheia via IPC. */
  const fullscreenMode = useRef<'native' | 'css' | null>(null)
  const facts = factLines(details)
  const infoVisible = infoOpen || infoPinned
  const gain = clampVolume(volume)
  const screenShare = details?.kind !== 'Webcam'
  const showFloats = floatsOn && screenShare && webcams.length > 0 && (fullscreen || canvas)

  useEffect(() => subscribeFloatingWebcams(setFloatsOn), [])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setFrame(false)
    const mark = () => setFrame(true)
    video.addEventListener('playing', mark)
    video.srcObject = media
    void video.play().catch(() => undefined)
    return () => {
      video.removeEventListener('playing', mark)
      video.pause()
      video.srcObject = null
    }
  }, [media])

  useEffect(() => {
    const video = videoRef.current
    graphRef.current?.close()
    graphRef.current = null
    if (!video) return
    if (isSelf) {
      video.muted = true
      video.volume = 0
      return
    }
    const graph = openPlayback(media)
    const sink = readSinkId()
    if (!graph) {
      video.muted = muted
      video.volume = muted ? 0 : Math.min(1, gain)
      void applySink(video, sink)
      return
    }
    graphRef.current = graph
    video.muted = true
    graph.gain.gain.value = muted ? 0 : gain
    void applySink(video, sink)
    void applySink(graph.context, sink)
    const stop = subscribeSink((deviceId) => {
      void applySink(video, deviceId)
      void applySink(graph.context, deviceId)
    })
    return () => {
      stop()
      graph.close()
      if (graphRef.current === graph) graphRef.current = null
    }
  }, [media, isSelf])

  useEffect(() => {
    const video = videoRef.current
    const graph = graphRef.current
    if (isSelf) return
    if (graph) {
      if (graph.context.state === 'suspended') void graph.context.resume()
      graph.gain.gain.value = muted ? 0 : gain
      if (video) video.muted = true
      return
    }
    if (!video) return
    video.muted = muted
    video.volume = muted ? 0 : Math.min(1, gain)
  }, [muted, gain, isSelf, media])

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const next = Math.min(6, Math.max(1, scaleRef.current * (event.deltaY < 0 ? 1.08 : 0.92)))
      scaleRef.current = next
      if (next === 1) panRef.current = { x: 0, y: 0 }
      setZoomed(next !== 1)
      setTransform(`translate(${panRef.current.x}px, ${panRef.current.y}px) scale(${next})`)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const onChange = () => {
      const node = fullscreenHost?.current ?? containerRef.current
      if (!node) return
      if (document.fullscreenElement === node) {
        // Um pedido nativo que demorou a responder venceu o fallback: troca para o modo nativo.
        if (fullscreenMode.current === 'css') {
          cssCleanup.current?.()
          void window.electronAPI?.setWindowFullscreen?.(false)
        }
        fullscreenMode.current = 'native'
        setFullscreen(true)
        return
      }
      if (fullscreenMode.current !== 'native') return
      fullscreenMode.current = null
      setFullscreen(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [fullscreenHost])

  useEffect(() => {
    if (!onFrame || isSelf) return
    const grab = (): void => {
      // Com a janela oculta ninguém vê a miniatura; não vale gastar a thread principal.
      if (isHibernating()) return
      const video = videoRef.current
      if (!video || video.readyState < 2 || video.videoWidth < 2) return
      const width = 480
      const height = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * width))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(video, 0, 0, width, height)
      const image = canvas.toDataURL('image/webp', 0.5)
      if (image.startsWith('data:image/webp;base64,') && image.length <= 48_000) onFrame(image)
    }
    const timer = window.setInterval(grab, 1000)
    return () => window.clearInterval(timer)
  }, [isSelf, onFrame])

  // O Esc já sai da tela cheia nativa; no fallback por CSS ele precisa ser tratado aqui.
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || fullscreenMode.current !== 'css') return
      event.preventDefault()
      void leaveFullscreen()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [fullscreen])

  useEffect(() => {
    return () => {
      const host = fullscreenHost?.current
      const tile = host?.closest('.stage-tile') as HTMLElement | null
      const hostHolds =
        Boolean(host?.isConnected) &&
        (document.fullscreenElement === host || host?.dataset.present === 'fullscreen' || tile?.dataset.present === 'fullscreen')
      if (hostHolds) {
        cssCleanup.current = null
        fullscreenMode.current = null
        return
      }
      cssCleanup.current?.()
      if (fullscreenMode.current === 'css') void window.electronAPI?.setWindowFullscreen?.(false)
      const node = containerRef.current
      if (node && document.fullscreenElement === node) void document.exitFullscreen().catch(() => undefined)
      fullscreenMode.current = null
    }
  }, [fullscreenHost])

  useEffect(() => {
    const node = fullscreenHost?.current
    if (!node) return
    const tile = (node.closest('.stage-tile') as HTMLElement | null) ?? node
    if (document.fullscreenElement === node) {
      fullscreenMode.current = 'native'
      setFullscreen(true)
    } else if (tile.dataset.present === 'fullscreen') {
      fullscreenMode.current = 'css'
      setFullscreen(true)
    }
  }, [fullscreenHost, media])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onEnter = () => setPip(true)
    const onLeave = () => setPip(false)
    video.addEventListener('enterpictureinpicture', onEnter)
    video.addEventListener('leavepictureinpicture', onLeave)
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnter)
      video.removeEventListener('leavepictureinpicture', onLeave)
    }
  }, [media])

  useEffect(() => {
    if (!showStats) return
    let cancelled = false
    const tick = async () => {
      if (isHibernating()) return
      const next = readStats ? await readStats() : pc ? await readStreamStats(pc, direction) : null
      if (cancelled) return
      if (next || pc) {
        setStats(next)
        return
      }
      const video = videoRef.current
      if (!video || cancelled) return
      setStats({
        width: video.videoWidth,
        height: video.videoHeight,
        fps: 0,
        bitrateMbps: 0,
        codec: '—',
        rttMs: null,
        engine: null,
        implementation: null,
        encodeMs: null,
        limitedBy: null
      })
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 1000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [showStats, pc, readStats, direction])

  function releaseTile(): void {
    cssCleanup.current?.()
  }

  function holdTile(tile: HTMLElement, className: 'is-stage-fullscreen' | 'is-stage-pip'): void {
    releaseTile()
    const saved: Array<{ node: HTMLElement; overflow: string }> = []
    let parent = tile.parentElement
    while (parent) {
      saved.push({ node: parent, overflow: parent.style.overflow })
      parent.style.overflow = 'visible'
      parent = parent.parentElement
    }
    if (className === 'is-stage-fullscreen') document.body.style.overflow = 'hidden'
    tile.dataset.present = className === 'is-stage-fullscreen' ? 'fullscreen' : 'pip'
    document.body.classList.toggle('live-fullscreen', className === 'is-stage-fullscreen')
    cssCleanup.current = () => {
      delete tile.dataset.present
      document.body.classList.remove('live-fullscreen')
      for (const item of saved) item.node.style.overflow = item.overflow
      cssCleanup.current = null
    }
  }

  async function leaveFullscreen(): Promise<void> {
    const mode = fullscreenMode.current
    fullscreenMode.current = null
    releaseTile()
    const host = fullscreenHost?.current
    const tile = (host?.closest('.stage-tile') as HTMLElement | null) ?? host
    if (tile?.dataset.present) {
      delete tile.dataset.present
      document.body.classList.remove('live-fullscreen')
      document.body.style.overflow = ''
    }
    setFullscreen(false)
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen()
      } catch {
        /* a página já saiu da tela cheia */
      }
    }
    if (mode === 'css') await window.electronAPI?.setWindowFullscreen?.(false)
  }

  /** Fallback: estica o tile pelo CSS e põe a janela do app em tela cheia. O <video> não é remontado. */
  async function enterCssFullscreen(node: HTMLElement): Promise<void> {
    const surface =
      fullscreenHost?.current === node ? ((node.closest('.stage-tile') as HTMLElement | null) ?? node) : tileOf(node)
    holdTile(surface, 'is-stage-fullscreen')
    fullscreenMode.current = 'css'
    setFullscreen(true)
    await window.electronAPI?.setWindowFullscreen?.(true)
  }

  async function toggleFullscreen(): Promise<void> {
    const node = fullscreenHost?.current ?? containerRef.current
    if (!node) return
    const tile =
      fullscreenHost?.current === node ? ((node.closest('.stage-tile') as HTMLElement | null) ?? node) : tileOf(node)
    const active = fullscreen || tile.dataset.present === 'fullscreen' || document.fullscreenElement === node
    if (active) {
      await leaveFullscreen()
      return
    }
    if (isMobile()) {
      await enterCssFullscreen(node)
      return
    }
    // A Promise de requestFullscreen() fica pendente (sem resolver nem rejeitar) quando a permissão é negada.
    // O limite de tempo garante que o fallback sempre rode.
    try {
      const outcome = await Promise.race([
        node.requestFullscreen().then(() => 'ok' as const),
        new Promise<'timeout'>((resolve) => window.setTimeout(() => resolve('timeout'), 1200))
      ])
      if (outcome === 'ok') {
        fullscreenMode.current = 'native'
        setFullscreen(true)
        return
      }
      console.warn('Fullscreen nativo não respondeu, usando o fallback por CSS.')
    } catch (error) {
      console.warn('Fullscreen nativo recusado, usando o fallback por CSS.', error)
    }
    if (document.fullscreenElement !== node) await enterCssFullscreen(node)
  }

  async function togglePip(): Promise<void> {
    const video = videoRef.current as WebkitVideo | null
    const node = containerRef.current
    if (!video || !node) return
    const tile = tileOf(node)
    if (document.pictureInPictureElement === video) {
      try {
        await document.exitPictureInPicture()
      } catch (error) {
        console.warn('Não foi possível sair do picture-in-picture.', error)
      }
      return
    }
    if (tile.dataset.present === 'pip') {
      releaseTile()
      setPip(false)
      return
    }
    try {
      if (document.pictureInPictureEnabled) {
        if (video.paused) await video.play()
        await video.requestPictureInPicture()
        return
      }
      if (video.webkitSetPresentationMode) {
        const next = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture'
        video.webkitSetPresentationMode(next)
        setPip(next === 'picture-in-picture')
        return
      }
    } catch (error) {
      console.warn('Picture-in-picture recusado.', error)
    }
    holdTile(tile, 'is-stage-pip')
    setPip(true)
  }

  function resetZoom(): void {
    scaleRef.current = 1
    panRef.current = { x: 0, y: 0 }
    setZoomed(false)
    setTransform('translate(0px, 0px) scale(1)')
  }

  const cursorClass =
    fullscreen && !chrome ? 'cursor-none' : zoomed ? 'cursor-move' : canvas && !fullscreen ? 'stage-drag cursor-grab' : ''

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden bg-black ${cursorClass}`}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest('[data-hud]')) return
        resetZoom()
      }}
      onPointerDown={(event) => {
        if (inHud(event.target)) return
        if ((canvas || fullscreen) && scaleRef.current <= 1) return
        dragRef.current = {
          x: event.clientX - panRef.current.x,
          y: event.clientY - panRef.current.y,
          moved: false
        }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (!drag || scaleRef.current <= 1) return
        const x = event.clientX - drag.x
        const y = event.clientY - drag.y
        if (Math.hypot(x - panRef.current.x, y - panRef.current.y) > 3) drag.moved = true
        panRef.current = { x, y }
        setTransform(`translate(${x}px, ${y}px) scale(${scaleRef.current})`)
      }}
      onPointerUp={() => {
        const drag = dragRef.current
        dragRef.current = null
        // Em tela cheia, focar mudaria o layout e remontaria o player, derrubando o fullscreen.
        if (canvas || fullscreen) return
        if (drag && !drag.moved && scaleRef.current === 1) onFocus()
      }}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`h-full w-full object-contain transition-opacity duration-300 ${frame ? 'opacity-100' : 'opacity-0'}`}
        style={{ transform, transformOrigin: 'center center' }}
      />
      {frame ? null : (
        <FrameVeil
          webcam={poster?.webcam === true}
          name={poster?.name ?? ''}
          avatar={poster?.avatar}
          accent={poster?.accent}
          peerId={poster?.peerId}
        />
      )}
      {showFloats
        ? webcams.map((cam, index) => <FloatingCam key={cam.id} cam={cam} index={index} />)
        : null}
      {showStats ? <StatsOverlay stats={stats} pending={!stats} facts={facts} direction={direction} /> : null}
      <div
        data-hud
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        className={`stage-no-drag absolute inset-x-3 bottom-4 z-30 flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-xl border border-white/10 bg-app/85 px-3 py-1.5 shadow-lg backdrop-blur-md transition-opacity duration-200 ${chrome ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        <button
          type="button"
          title={isSelf ? 'Sua prévia fica muda para não ecoar' : muted ? 'Ativar som' : 'Silenciar'}
          aria-label={isSelf ? 'Sua prévia fica muda para não ecoar' : muted ? 'Ativar som' : 'Silenciar'}
          disabled={isSelf}
          onClick={() => onMuted(!muted)}
          className="rounded-md p-1.5 text-ink hover:bg-white/10 disabled:opacity-40"
        >
          {muted || isSelf ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <input
          title="Volume"
          aria-label="Volume"
          type="range"
          min={0}
          max={300}
          value={Math.round(gain * 100)}
          disabled={isSelf}
          onChange={(event) => {
            const next = clampVolume(Number(event.target.value) / 100)
            onVolume(next)
            onMuted(next === 0)
          }}
          className="w-24 disabled:opacity-40"
        />
        <span className="w-10 text-right text-[10px] tabular-nums text-ink">{Math.round(gain * 100)}%</span>
        {screenShare ? (
          <button
            type="button"
            title={floatsOn ? 'Ocultar câmeras' : 'Mostrar câmeras'}
            aria-label={floatsOn ? 'Ocultar câmeras' : 'Mostrar câmeras'}
            aria-pressed={floatsOn}
            onClick={() => writeFloatingWebcams(!floatsOn)}
            className="rounded-md p-1.5 text-ink hover:bg-white/10"
          >
            {floatsOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          </button>
        ) : null}
        <button
          type="button"
          title={pip ? 'Sair do picture-in-picture' : 'Picture-in-picture'}
          aria-label={pip ? 'Sair do picture-in-picture' : 'Picture-in-picture'}
          onClick={() => void togglePip()}
          className="rounded-md p-1.5 text-ink hover:bg-white/10"
        >
          <PictureInPicture2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          title={fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          aria-label={fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          onClick={() => void toggleFullscreen()}
          className="rounded-md p-1.5 text-ink hover:bg-white/10"
        >
          {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
        <div className="relative" onMouseEnter={() => setInfoOpen(true)} onMouseLeave={() => setInfoOpen(false)}>
          <button
            type="button"
            title="Detalhes da transmissão"
            aria-label="Detalhes da transmissão"
            aria-expanded={infoVisible}
            onClick={() => setInfoPinned((value) => !value)}
            className="rounded-md px-1.5 py-1 text-[10px] font-bold tracking-wide text-ink hover:bg-white/10"
          >
            HD
          </button>
          {infoVisible && facts.length > 0 ? (
            <div className="absolute bottom-full left-0 z-30 mb-2 w-60 rounded-lg border border-white/10 bg-app/95 p-2 text-[11px] leading-4 text-ink shadow-lg backdrop-blur-md">
              {facts.map((fact) => (
                <p key={fact.label} className="flex justify-between gap-3">
                  <span className="text-muted">{fact.label}</span>
                  <span className="truncate text-right">{fact.value}</span>
                </p>
              ))}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          title="Estatísticas e detalhes"
          aria-label="Estatísticas e detalhes"
          aria-pressed={showStats}
          onClick={() => setShowStats((value) => !value)}
          className={`rounded-md p-1.5 hover:bg-white/10 ${showStats ? 'text-accent' : 'text-ink'}`}
        >
          <Activity className="h-4 w-4" />
        </button>
        {onToggleWatch ? (
          <button
            type="button"
            title={details?.kind === 'Webcam' ? 'Ocultar câmera' : 'Deixar live'}
            aria-label={details?.kind === 'Webcam' ? 'Ocultar câmera' : 'Deixar live'}
            onClick={onToggleWatch}
            className="rounded-md p-1.5 text-ink hover:bg-white/10"
          >
            <EyeOff className="h-4 w-4" />
          </button>
        ) : null}
        {fullscreen ? null : (
          <button
            type="button"
            title={focused ? 'Voltar à grade' : 'Focar'}
            aria-label={focused ? 'Voltar à grade' : 'Focar'}
            onClick={focused ? onExitFocus : onFocus}
            className="rounded-md p-1.5 text-ink hover:bg-white/10"
          >
            {focused ? <LayoutGrid className="h-4 w-4" /> : <Expand className="h-4 w-4" />}
          </button>
        )}
      </div>
    </div>
  )
}
