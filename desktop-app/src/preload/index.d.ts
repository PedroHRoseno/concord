export interface DesktopSourceInfo {
  id: string
  name: string
  thumbnail: string
  appIcon: string | null
  displayId: string
  minimized?: boolean
}

export interface CapturePrepareOptions {
  sourceId: string
  shareAudio: boolean
  loopbackWithScreen?: boolean
}

export interface CapturePrepareResult {
  ok: boolean
  waiting: boolean
}

export interface QuickShareSettings {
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

export interface MusicSearchResult {
  videoId: string
  title: string
  channel: string
  duration: string
  thumbnail: string
}

export interface HotkeyMap {
  share: string
  mute: string
  deafen: string
}

export interface ElectronBridge {
  getDesktopSources: () => Promise<DesktopSourceInfo[]>
  getSourcesSignature: () => Promise<string>
  getHiddenWindows: () => Promise<Array<{ process: string; title: string }>>
  prepareCapture: (options: CapturePrepareOptions) => Promise<CapturePrepareResult>
  probeCapture: (sourceId: string) => Promise<boolean>
  setCaptureActive: (active: boolean) => Promise<void>
  getMicrophoneAccess: () => Promise<'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'>
  connectAudioLoopback: (onChunk: (bytes: Uint8Array) => void) => void
  startAudioLoopback: (sourceId: string) => Promise<{ ok: boolean; isolated: boolean; pid: number | null }>
  stopAudioLoopback: () => Promise<void>
  getOsUsername: () => Promise<string>
  searchMusic: (query: string) => Promise<{ ok: boolean; results: MusicSearchResult[] }>
  setMusicFrameVolume: (level: number) => Promise<boolean>
  getHotkey: () => Promise<string>
  setHotkey: (accelerator: string) => Promise<boolean>
  getHotkeys: () => Promise<HotkeyMap>
  setHotkeyFor: (action: 'share' | 'mute' | 'deafen', accelerator: string) => Promise<boolean>
  onHotkeys: (listener: (map: HotkeyMap) => void) => () => void
  onVoiceToggleMute: (listener: () => void) => () => void
  onVoiceToggleDeafen: (listener: () => void) => () => void
  openExternal: (url: string) => Promise<boolean>
  onHotkey: (listener: (accelerator: string) => void) => () => void
  onOpenShare: (listener: () => void) => () => void
  onQuickShareStart: (listener: (settings: QuickShareSettings) => void) => () => void
  onQuickShareStop: (listener: () => void) => () => void
  setRoomState: (state: { inRoom: boolean; sharing: boolean }) => Promise<void>
  setDiscordClient: (clientId: string) => Promise<void>
  setDiscordPresence: (presence: { inRoom: boolean; roomName: string; sharing: boolean; sourceName: string }) => Promise<void>
  getRoomState: () => Promise<{ inRoom: boolean; sharing: boolean }>
  confirmQuickShare: (settings: QuickShareSettings) => Promise<void>
  stopQuickShare: () => Promise<void>
  cancelQuickShare: () => Promise<void>
  minimize: () => Promise<void>
  toggleMaximize: () => Promise<boolean>
  closeWindow: () => Promise<void>
  isMaximized: () => Promise<boolean>
  setWindowFullscreen: (value: boolean) => Promise<boolean>
  onMaximized: (listener: (maximized: boolean) => void) => () => void
  onWindowHidden?: (listener: (hidden: boolean) => void) => () => void
  getVersion: () => Promise<string>
  setZoomFactor: (factor: number) => number
  getZoomFactor: () => number
  checkForUpdates: () => Promise<void>
  startDownload: () => void
  installUpdate: () => void
  onUpdateStatus: (listener: (status: UpdateStatus) => void) => () => void
  onUpdateAvailable: (listener: (info: { version: string; notes: string; current: string }) => void) => () => void
  onUpdateNotAvailable: (listener: (info: { current: string }) => void) => () => void
  onDownloadProgress: (
    listener: (progress: { percent: number; bytesPerSecond?: number; transferred?: number; total?: number }) => void
  ) => () => void
  onUpdateDownloaded: (listener: (info: { version: string }) => void) => () => void
}

export interface UpdateStatus {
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

declare global {
  interface Window {
    electronAPI?: ElectronBridge
  }
}

export {}
