import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, session, shell, Tray } from 'electron'
import os from 'node:os'
import { join } from 'path'
import { isHiddenLaunch, registerAutostart } from './autostart'
import { hwndOf, registerCapture } from './capture'
import { registerDiscordOverlay, type DiscordOverlay } from './discord-overlay'
import { registerHotkey } from './hotkey'
import { claimSingleInstance } from './instance'
import { resourcePath } from './paths'
import { registerAudioLoopback } from './audioLoopback'
import { registerDiscord } from './discord'
import { registerUpdates } from './updates'
import { registerMusic } from './music'

app.commandLine.appendSwitch('ignore-gpu-blocklist')
app.commandLine.appendSwitch('enable-gpu-rasterization')
app.commandLine.appendSwitch('enable-zero-copy')
// Encode/decode pela GPU (NVENC, AMF, QuickSync). Sem isso o WebRTC pode cair no encoder
// por software e disputar CPU com jogos pesados. A captura por Media Foundation/D3D11 evita
// a cópia do frame para a CPU no Windows.
app.commandLine.appendSwitch(
  'enable-features',
  [
    'MediaFoundationD3D11VideoCapture',
    'D3D11VideoDecoder',
    'VaapiVideoDecoder',
    'VaapiVideoEncoder',
    'VaapiIgnoreDriverChecks'
  ].join(',')
)

if (process.platform === 'win32') app.setAppUserModelId('com.concord.app')

let tray: Tray | null = null
let mainWindow: BrowserWindow | null = null
let pickerWindow: BrowserWindow | null = null
let discordOverlay: DiscordOverlay | null = null
let isQuiting = false
let roomState = { inRoom: false, sharing: false, room: '', people: 0, viewers: 0, others: [] as string[] }

const YOUTUBE_REFERER = 'https://com.concord.app/'

/**
 * O player embutido do YouTube exige um Referer https que identifique o app e responde
 * com o erro 153 quando ele falta. Em produção o renderer abre de file://, que não envia
 * Referer, então a faixa era recusada. No `electron-vite dev` o Referer já existe.
 */
function identifyToYoutube(): void {
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://*.youtube.com/*', 'https://*.youtube-nocookie.com/*'] },
    (details, callback) => {
      const headers = { ...details.requestHeaders }
      const current = Object.keys(headers).find((name) => name.toLowerCase() === 'referer')
      if (!current || !/^https?:\/\//i.test(headers[current])) {
        if (current) delete headers[current]
        headers.Referer = YOUTUBE_REFERER
      }
      callback({ requestHeaders: headers })
    }
  )
}

function appIcon() {
  const icon = nativeImage.createFromPath(resourcePath('icon.png'))
  return icon.isEmpty() ? nativeImage.createEmpty() : icon
}

function showWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function loadRenderer(win: BrowserWindow, search?: string): void {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    const url = new URL(devUrl)
    if (search) url.search = search
    void win.loadURL(url.toString())
    return
  }
  void win.loadFile(join(__dirname, '../renderer/index.html'), search ? { search: `?${search}` } : undefined)
}

function wireMaximized(win: BrowserWindow): void {
  const publish = (): void => {
    if (!win.isDestroyed()) win.webContents.send('window:maximized', win.isMaximized())
  }
  win.on('maximize', publish)
  win.on('unmaximize', publish)
}

/**
 * Avisa o renderer quando a janela some (minimizada ou na bandeja) para ele pausar
 * animações e trabalho de UI enquanto o usuário joga. O `document.hidden` sozinho não
 * basta porque o backgroundThrottling está desligado para manter a transmissão viva.
 */
function wireVisibility(win: BrowserWindow): void {
  const publish = (): void => {
    if (win.isDestroyed()) return
    const hidden = !win.isVisible() || win.isMinimized()
    win.webContents.send('window:visibility', hidden)
  }
  // Aberto na bandeja, a janela nunca foi mostrada e nenhum dos eventos abaixo acontece.
  win.webContents.on('did-finish-load', publish)
  for (const event of ['hide', 'show', 'minimize', 'restore'] as const) {
    win.on(event as 'hide', publish)
  }
}

function createWindow(quiet = false): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    frame: false,
    thickFrame: true,
    backgroundColor: '#1e1f22',
    autoHideMenuBar: true,
    title: 'Concord',
    icon: appIcon(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Entrega de quadros já codificados ao WebRTC, para um encoder só atender todos os
      // espectadores (lib/encode-share.ts). Sem as APIs, cada conexão usa o próprio encoder.
      enableBlinkFeatures: 'RTCEncodedSource,RTCEncodedVideoFrameConstructor',
      backgroundThrottling: false
    }
  })

  win.webContents.setBackgroundThrottling(false)
  wireMaximized(win)
  wireVisibility(win)
  win.on('ready-to-show', () => {
    if (!mainWindow) mainWindow = win
    if (!quiet) win.show()
  })
  win.on('close', (event) => {
    if (isQuiting || win !== mainWindow) return
    event.preventDefault()
    win.hide()
  })

  loadRenderer(win)
  if (!mainWindow) mainWindow = win
  return win
}

function closePicker(): void {
  const picker = pickerWindow
  pickerWindow = null
  if (picker && !picker.isDestroyed()) picker.close()
}

function openPicker(): void {
  if (pickerWindow && !pickerWindow.isDestroyed()) {
    showWindow(pickerWindow)
    return
  }
  // Cabe uma fileira de miniaturas mesmo com as opções da transmissão abertas.
  const { height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize
  const picker = new BrowserWindow({
    width: 760,
    height: Math.min(720, height - 24),
    resizable: false,
    minimizable: false,
    maximizable: false,
    frame: false,
    alwaysOnTop: true,
    center: true,
    show: false,
    backgroundColor: '#313338',
    autoHideMenuBar: true,
    title: 'Compartilhar tela',
    icon: appIcon(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  })
  pickerWindow = picker
  picker.on('ready-to-show', () => picker.show())
  picker.on('closed', () => {
    if (pickerWindow === picker) pickerWindow = null
  })
  loadRenderer(picker, 'view=picker')
}

function openShare(): void {
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  const background = !win.isVisible() || win.isMinimized()
  if (background && roomState.room) {
    openPicker()
    return
  }
  showWindow(win)
  win.webContents.send('share:open')
}

/** O clique no botão nunca abre a janela principal, a não ser no primeiro uso, sem sala salva. */
function shareFromDiscord(): void {
  if (roomState.room && mainWindow && !mainWindow.isDestroyed()) openPicker()
  else restoreMain()
}

function shortNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((name): name is string => typeof name === 'string' && name.trim().length > 0).slice(0, 50).map((name) => name.trim().slice(0, 32))
}

function createDiscordButton(bounds: Electron.Rectangle): BrowserWindow {
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    thickFrame: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'Concord',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  // Fora de capturas de tela e da própria transmissão.
  win.setContentProtection(true)
  loadRenderer(win, 'view=discord-button')
  return win
}

function rebuildTrayMenu(): void {
  if (!tray) return
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir Concord', click: () => mainWindow && showWindow(mainWindow) },
      { label: 'Compartilhar Tela (Alt+S)', click: () => openShare() },
      {
        label: 'Parar Transmissão',
        enabled: roomState.sharing,
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('share:stop')
        }
      },
      { type: 'separator' },
      {
        label: 'Sair Completamente',
        click: () => {
          isQuiting = true
          app.quit()
        }
      }
    ])
  )
}

function restoreMain(): void {
  if (mainWindow && !mainWindow.isDestroyed()) showWindow(mainWindow)
  else showWindow(createWindow())
}

function ensureTray(): void {
  if (tray) return
  const icon = appIcon()
  tray = new Tray(icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 }))
  tray.setToolTip('Concord')
  tray.on('click', restoreMain)
  tray.on('double-click', restoreMain)
  rebuildTrayMenu()
}

function registerWindowControls(): void {
  ipcMain.handle('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.handle('window:toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  ipcMain.handle('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
  ipcMain.handle('window:is-maximized', (event) => BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false)
  ipcMain.handle('window:set-fullscreen', (event, value: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    win.setFullScreen(value === true)
    return win.isFullScreen()
  })
  ipcMain.handle('room:state', (event, state: unknown) => {
    if (!state || typeof state !== 'object') return
    // As ações de compartilhar vão para a janela principal, então só o estado dela conta.
    if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) return
    const next = state as { inRoom?: unknown; sharing?: unknown; room?: unknown; people?: unknown; viewers?: unknown; others?: unknown }
    roomState = {
      inRoom: next.inRoom === true,
      sharing: next.sharing === true,
      room: typeof next.room === 'string' ? next.room.slice(0, 64) : '',
      people: Number(next.people) || 0,
      viewers: Number(next.viewers) || 0,
      others: shortNames(next.others)
    }
    rebuildTrayMenu()
    for (const win of BrowserWindow.getAllWindows()) {
      if (win !== mainWindow && !win.isDestroyed()) win.webContents.send('room:state-changed', roomState)
    }
  })
  ipcMain.handle('room:arrival', (event, names: unknown) => {
    if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) discordOverlay?.announce(shortNames(names))
  })
  ipcMain.handle('window:is-hidden', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return win !== null && (!win.isVisible() || win.isMinimized())
  })
  ipcMain.handle('picker:confirm', (_event, settings: unknown) => {
    if (!settings || typeof settings !== 'object') return
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('share:start', settings)
    closePicker()
  })
  ipcMain.handle('picker:stop', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('share:stop')
    closePicker()
  })
  ipcMain.handle('picker:cancel', () => {
    closePicker()
  })
  ipcMain.handle('picker:room-state', () => roomState)
  ipcMain.handle('shell:open-external', async (_event, url: unknown) => {
    if (typeof url !== 'string' || url.length > 2048) return false
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
      await shell.openExternal(parsed.toString())
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('os:username', () => {
    try {
      return os.userInfo().username
    } catch {
      return ''
    }
  })
}

function start(): void {
  identifyToYoutube()
  registerCapture((hwnd) => pickerWindow !== null && !pickerWindow.isDestroyed() && hwndOf(pickerWindow.getMediaSourceId()) === hwnd)
  registerAudioLoopback()
  registerMusic()
  registerDiscord()
  registerUpdates()
  registerWindowControls()
  registerHotkey(openShare)
  registerAutostart()
  discordOverlay = registerDiscordOverlay({
    create: createDiscordButton,
    onClick: shareFromDiscord,
    onNotice: restoreMain,
    present: () => roomState.others,
    onChange: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('discord-button:changed', state)
    }
  })
  ensureTray()
  createWindow(isHiddenLaunch(process.argv))
  globalShortcut.register('CommandOrControl+Shift+N', () => {
    createWindow()
  })

  app.on('activate', restoreMain)
}

// Só a primeira instância registra bandeja e atalhos. As seguintes mostram a que já existe e saem.
if (claimSingleInstance(restoreMain)) {
  void app.whenReady().then(start)

  app.on('before-quit', () => {
    isQuiting = true
  })

  app.on('window-all-closed', () => {
    if (isQuiting && process.platform !== 'darwin') app.quit()
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
  })
} else {
  app.quit()
}
