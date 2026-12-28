import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron'

interface QuickShareSettings {
  sourceId: string
  sourceName: string
  audioMode: 'none' | 'system' | 'window' | 'device'
  audioDeviceId: string
  resolution: '720p' | '1080p' | '1440p' | 'native'
  fps: 30 | 60
  maxBitrate: number
  audioBitrate: number
  contentHint: 'motion' | 'detail'
}

interface HotkeyMap {
  share: string
  mute: string
  deafen: string
}

export interface RoomState {
  inRoom: boolean
  sharing: boolean
  /** Sala atual ou, fora de sala, a última usada. Vazio no primeiro uso. */
  room: string
  people: number
  viewers: number
  /** Nomes de quem está na sala, além da própria pessoa. */
  others: string[]
}

export interface DiscordButtonState {
  supported: boolean
  enabled: boolean
  onlyInCall: boolean
  adjusting: boolean
  /** Tamanho do botão em DIP. A janela dele pode ser maior. */
  width: number
  height: number
  /** Quem acabou de entrar na sala. Vazio quando não há aviso na tela. */
  arrived: string[]
}

export interface AutostartState {
  supported: boolean
  enabled: boolean
}

interface UpdateStatus {
  phase: 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'ready' | 'error'
  current?: string
  version?: string
  notes?: string
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  message?: string
}

let audioPort: MessagePort | null = null

const ZOOM_KEY = 'concord.ui.zoom'

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(1.5, Math.max(0.8, Math.round(value * 100) / 100))
}

function initialZoom(): number {
  try {
    const stored = localStorage.getItem(ZOOM_KEY)
    if (stored) {
      const value = Number(stored)
      if (Number.isFinite(value)) return clampZoom(value)
    }
  } catch {
    /* a escala automática segue */
  }
  const width = screen.width
  if (width >= 3200) return 1.25
  if (width >= 2200) return 1.15
  return 1
}

webFrame.setZoomFactor(initialZoom())

const api = {
  getDesktopSources: (): Promise<
    Array<{
      id: string
      name: string
      thumbnail: string
      appIcon: string | null
      displayId: string
      minimized?: boolean
    }>
  > => ipcRenderer.invoke('sources:list'),
  getSourcesSignature: (): Promise<string> => ipcRenderer.invoke('sources:signature'),
  getHiddenWindows: (): Promise<Array<{ process: string; title: string }>> => ipcRenderer.invoke('sources:hidden'),
  prepareCapture: (options: {
    sourceId: string
    shareAudio: boolean
    loopbackWithScreen?: boolean
  }): Promise<{ ok: boolean; waiting: boolean }> => ipcRenderer.invoke('capture:prepare', options),
  probeCapture: (sourceId: string): Promise<boolean> => ipcRenderer.invoke('capture:probe', sourceId),
  setCaptureActive: (active: boolean): Promise<void> => ipcRenderer.invoke('capture:set-active', active),
  getMicrophoneAccess: (): Promise<'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'> =>
    ipcRenderer.invoke('audio:microphone-access'),
  connectAudioLoopback: (onChunk: (bytes: Uint8Array) => void): void => {
    audioPort?.close()
    const { port1, port2 } = new MessageChannel()
    audioPort = port2
    port2.onmessage = (event: MessageEvent<Uint8Array>) => {
      const bytes = event.data
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 2) return
      const copy = new Uint8Array(bytes.byteLength)
      copy.set(bytes)
      onChunk(copy)
    }
    port2.start()
    ipcRenderer.postMessage('audio-loopback-port', null, [port1])
  },
  startAudioLoopback: (
    sourceId: string
  ): Promise<{ ok: boolean; isolated: boolean; pid: number | null }> => ipcRenderer.invoke('audio-loopback-start', sourceId),
  stopAudioLoopback: (): Promise<void> => {
    audioPort?.close()
    audioPort = null
    return ipcRenderer.invoke('audio-loopback-stop')
  },
  getOsUsername: (): Promise<string> => ipcRenderer.invoke('os:username'),
  searchMusic: (
    query: string
  ): Promise<{ ok: boolean; results: Array<{ videoId: string; title: string; channel: string; duration: string; thumbnail: string }> }> =>
    ipcRenderer.invoke('music:search', query),
  setMusicFrameVolume: (level: number): Promise<boolean> => ipcRenderer.invoke('music:frame-volume', level),
  getHotkey: (): Promise<string> => ipcRenderer.invoke('hotkey:get'),
  setHotkey: (accelerator: string): Promise<boolean> => ipcRenderer.invoke('hotkey:set', accelerator),
  getHotkeys: (): Promise<HotkeyMap> => ipcRenderer.invoke('hotkey:get-all'),
  setHotkeyFor: (action: 'share' | 'mute' | 'deafen', accelerator: string): Promise<boolean> =>
    ipcRenderer.invoke('hotkey:set-action', action, accelerator),
  onHotkeys: (listener: (map: HotkeyMap) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, map: HotkeyMap): void => listener(map)
    ipcRenderer.on('hotkey:all-changed', wrapped)
    return () => ipcRenderer.removeListener('hotkey:all-changed', wrapped)
  },
  onVoiceToggleMute: (listener: () => void): (() => void) => {
    const wrapped = (): void => listener()
    ipcRenderer.on('voice:toggle-mute', wrapped)
    return () => ipcRenderer.removeListener('voice:toggle-mute', wrapped)
  },
  onVoiceToggleDeafen: (listener: () => void): (() => void) => {
    const wrapped = (): void => listener()
    ipcRenderer.on('voice:toggle-deafen', wrapped)
    return () => ipcRenderer.removeListener('voice:toggle-deafen', wrapped)
  },
  openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('shell:open-external', url),
  onHotkey: (listener: (accelerator: string) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, accelerator: string): void => listener(accelerator)
    ipcRenderer.on('hotkey:changed', wrapped)
    return () => ipcRenderer.removeListener('hotkey:changed', wrapped)
  },
  onOpenShare: (listener: () => void): (() => void) => {
    const wrapped = (): void => listener()
    ipcRenderer.on('share:open', wrapped)
    return () => ipcRenderer.removeListener('share:open', wrapped)
  },
  onQuickShareStart: (listener: (settings: QuickShareSettings) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, settings: QuickShareSettings): void => listener(settings)
    ipcRenderer.on('share:start', wrapped)
    return () => ipcRenderer.removeListener('share:start', wrapped)
  },
  onQuickShareStop: (listener: () => void): (() => void) => {
    const wrapped = (): void => listener()
    ipcRenderer.on('share:stop', wrapped)
    return () => ipcRenderer.removeListener('share:stop', wrapped)
  },
  setRoomState: (state: RoomState): Promise<void> => ipcRenderer.invoke('room:state', state),
  setDiscordClient: (clientId: string): Promise<void> => ipcRenderer.invoke('discord:client', clientId),
  setDiscordPresence: (presence: {
    inRoom: boolean
    roomName: string
    sharing: boolean
    sourceName: string
  }): Promise<void> => ipcRenderer.invoke('discord:presence', presence),
  getRoomState: (): Promise<RoomState> => ipcRenderer.invoke('picker:room-state'),
  announceArrival: (names: string[]): Promise<void> => ipcRenderer.invoke('room:arrival', names),
  onRoomState: (listener: (state: RoomState) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, state: RoomState): void => listener(state)
    ipcRenderer.on('room:state-changed', wrapped)
    return () => ipcRenderer.removeListener('room:state-changed', wrapped)
  },
  getDiscordButton: (): Promise<DiscordButtonState> => ipcRenderer.invoke('discord-button:get'),
  setDiscordButton: (patch: { enabled?: boolean; onlyInCall?: boolean }): Promise<DiscordButtonState> =>
    ipcRenderer.invoke('discord-button:set', patch),
  adjustDiscordButton: (active: boolean): Promise<void> => ipcRenderer.invoke('discord-button:adjust', active),
  dragDiscordButton: (phase: 'move' | 'resize' | 'step' | 'end'): void => {
    ipcRenderer.send('discord-button:drag', phase)
  },
  openDiscordNotice: (): void => {
    ipcRenderer.send('discord-button:notice')
  },
  clickDiscordButton: (): void => {
    ipcRenderer.send('discord-button:click')
  },
  onDiscordButton: (listener: (state: DiscordButtonState) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, state: DiscordButtonState): void => listener(state)
    ipcRenderer.on('discord-button:changed', wrapped)
    return () => ipcRenderer.removeListener('discord-button:changed', wrapped)
  },
  confirmQuickShare: (settings: QuickShareSettings): Promise<void> => ipcRenderer.invoke('picker:confirm', settings),
  stopQuickShare: (): Promise<void> => ipcRenderer.invoke('picker:stop'),
  cancelQuickShare: (): Promise<void> => ipcRenderer.invoke('picker:cancel'),
  minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
  setWindowFullscreen: (value: boolean): Promise<boolean> => ipcRenderer.invoke('window:set-fullscreen', value),
  onMaximized: (listener: (maximized: boolean) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, maximized: boolean): void => listener(maximized)
    ipcRenderer.on('window:maximized', wrapped)
    return () => ipcRenderer.removeListener('window:maximized', wrapped)
  },
  isWindowHidden: (): Promise<boolean> => ipcRenderer.invoke('window:is-hidden'),
  getAutostart: (): Promise<AutostartState> => ipcRenderer.invoke('autostart:get'),
  setAutostart: (enabled: boolean): Promise<AutostartState> => ipcRenderer.invoke('autostart:set', enabled),
  onWindowHidden: (listener: (hidden: boolean) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, hidden: boolean): void => listener(hidden)
    ipcRenderer.on('window:visibility', wrapped)
    return () => ipcRenderer.removeListener('window:visibility', wrapped)
  },
  getVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  setZoomFactor: (factor: number): number => {
    const next = clampZoom(factor)
    webFrame.setZoomFactor(next)
    try {
      localStorage.setItem(ZOOM_KEY, String(next))
    } catch {
      /* a escala vale nesta sessão */
    }
    return next
  },
  getZoomFactor: (): number => webFrame.getZoomFactor(),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke('update:check'),
  startDownload: (): void => {
    ipcRenderer.send('start-download')
  },
  installUpdate: (): void => {
    ipcRenderer.send('install-update')
  },
  onUpdateStatus: (listener: (status: UpdateStatus) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, status: UpdateStatus): void => listener(status)
    ipcRenderer.on('update:status', wrapped)
    return () => ipcRenderer.removeListener('update:status', wrapped)
  },
  onUpdateAvailable: (listener: (info: { version: string; notes: string; current: string }) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, info: { version: string; notes: string; current: string }): void => listener(info)
    ipcRenderer.on('update-available', wrapped)
    return () => ipcRenderer.removeListener('update-available', wrapped)
  },
  onUpdateNotAvailable: (listener: (info: { current: string }) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, info: { current: string }): void => listener(info)
    ipcRenderer.on('update-not-available', wrapped)
    return () => ipcRenderer.removeListener('update-not-available', wrapped)
  },
  onDownloadProgress: (
    listener: (progress: { percent: number; bytesPerSecond?: number; transferred?: number; total?: number }) => void
  ): (() => void) => {
    const wrapped = (
      _event: IpcRendererEvent,
      progress: { percent: number; bytesPerSecond?: number; transferred?: number; total?: number }
    ): void => listener(progress)
    ipcRenderer.on('download-progress', wrapped)
    return () => ipcRenderer.removeListener('download-progress', wrapped)
  },
  onUpdateDownloaded: (listener: (info: { version: string }) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, info: { version: string }): void => listener(info)
    ipcRenderer.on('update-downloaded', wrapped)
    return () => ipcRenderer.removeListener('update-downloaded', wrapped)
  }
}

contextBridge.exposeInMainWorld('electronAPI', api)
