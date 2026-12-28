import { app, BrowserWindow, ipcMain, screen, type Point, type Rectangle } from 'electron'
import { basename } from 'node:path'
import { readSettings, writeSettings } from './settings'
import { loadWin32, type VisibleWindow, type Win32 } from './win32'

/** Posição do botão a partir do canto inferior esquerdo da janela do Discord, em DIP. */
interface Anchor {
  left: number
  bottom: number
  width: number
  height: number
}

interface OverlaySettings extends Anchor {
  enabled: boolean
  onlyInCall: boolean
  /** A pessoa já confirmou o lugar do botão. */
  placed: boolean
}

export interface DiscordOverlayState {
  supported: boolean
  enabled: boolean
  onlyInCall: boolean
  adjusting: boolean
  width: number
  height: number
  /** Quem acabou de entrar na sala. Vazio quando não há aviso na tela. */
  arrived: string[]
}

export interface DiscordOverlay {
  /** Avisa ao lado do botão. Com o Discord fora da vista, espera ele reaparecer. */
  announce: (names: string[]) => void
}

interface OverlayOptions {
  create: (bounds: Rectangle) => BrowserWindow
  onClick: () => void
  onNotice: () => void
  /** Quem está na sala agora, além da própria pessoa. */
  present: () => string[]
  onChange: (state: DiscordOverlayState) => void
}

const FILE_KEY = 'discordButton'
const DISCORD = new Set(['discord.exe', 'discordptb.exe', 'discordcanary.exe'])
/** Com o Discord ativo o botão acompanha a janela; só à vista, basta notar quem passa por cima dele. */
const NEAR_MS = 50
const SEEN_MS = 150
const FAR_MS = 500
const CALL_CHECK_MS = 1000
/** Medido no Discord 1.0.9275. O ajuste fino é de cada pessoa. */
const DEFAULTS: OverlaySettings = {
  enabled: true,
  onlyInCall: true,
  placed: false,
  left: 128,
  bottom: 88,
  width: 87,
  height: 34
}
/** O Windows não aceita janela mais baixa que isto; o que sobra fica fora do `setShape`. */
const MIN_WINDOW_HEIGHT = 39
/** No ajuste a janela cresce para caber as instruções em volta do botão. */
const FRAME = { left: 12, top: 80, right: 12, bottom: 12, width: 290 }
/** O aviso de quem entrou fica acima do botão. */
const NOTICE = { width: 250, height: 44, gap: 6 }
const NOTICE_MS = 7000

function readOverlay(): OverlaySettings {
  const stored = readSettings()[FILE_KEY]
  const value = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof OverlaySettings, unknown>>
  const size = (key: keyof Anchor, min: number, max: number): number => {
    const number = value[key]
    return typeof number === 'number' && Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : DEFAULTS[key]
  }
  return {
    enabled: value.enabled !== false,
    onlyInCall: value.onlyInCall !== false,
    placed: value.placed === true,
    left: size('left', 0, 4000),
    bottom: size('bottom', 0, 4000),
    width: size('width', 24, 400),
    height: size('height', 20, 200)
  }
}

/**
 * Botão que fica sobre o "compartilhar tela" do Discord. É uma janela do Concord por cima da
 * dele: nada é lido nem alterado dentro do Discord. Fica enquanto o Discord estiver à vista, mesmo
 * com outro programa ativo, e some quando algo cobre o lugar do botão, como um jogo em tela cheia.
 */
export function registerDiscordOverlay(options: OverlayOptions): DiscordOverlay {
  let settings = readOverlay()
  let win32: Win32 | null = null
  let window: BrowserWindow | null = null
  let ready = false
  let shape = ''
  let timer: NodeJS.Timeout | null = null
  let adjusting = false
  /** O ajuste abriu sozinho na primeira chamada, então some com ela. */
  let offered = false
  let pending: string[] = []
  let notice: { names: string[]; until: number } | null = null
  let host: Rectangle | null = null
  /** Última consulta de chamada por programa: dá para ter o Discord e o PTB abertos juntos. */
  const calls = new Map<string, { active: boolean; checkedAt: number }>()
  let drag: { phase: 'move' | 'resize'; cursor: Point; anchor: Anchor } | null = null

  const state = (): DiscordOverlayState => ({
    supported: process.platform === 'win32',
    enabled: settings.enabled,
    onlyInCall: settings.onlyInCall,
    adjusting,
    width: settings.width,
    height: settings.height,
    arrived: notice?.names ?? []
  })

  const publish = (): void => {
    const next = state()
    if (window && !window.isDestroyed()) window.webContents.send('discord-button:changed', next)
    options.onChange(next)
  }

  const bounds = (discord: Rectangle): Rectangle => {
    const x = Math.round(discord.x + settings.left)
    const y = Math.round(discord.y + discord.height - settings.bottom - settings.height)
    if (!adjusting) {
      const extra = notice ? NOTICE.height + NOTICE.gap : 0
      return {
        x,
        y: y - extra,
        width: Math.max(notice ? NOTICE.width : 0, Math.round(settings.width)),
        height: extra + Math.max(MIN_WINDOW_HEIGHT, Math.round(settings.height))
      }
    }
    return {
      x: x - FRAME.left,
      y: y - FRAME.top,
      width: Math.max(FRAME.width, Math.round(settings.width) + FRAME.left + FRAME.right),
      height: Math.round(settings.height) + FRAME.top + FRAME.bottom
    }
  }

  const place = (discord: Rectangle): void => {
    host = discord
    const next = bounds(discord)
    if (!window || window.isDestroyed()) {
      ready = false
      shape = ''
      window = options.create(next)
      window.webContents.once('did-finish-load', () => {
        ready = true
      })
      window.on('closed', () => {
        window = null
      })
    }
    const current = window.getBounds()
    if (current.x !== next.x || current.y !== next.y || current.width !== next.width || current.height !== next.height) {
      window.setBounds(next)
    }
    const area = adjusting ? '' : `${Math.round(settings.width)}x${Math.round(settings.height)}${notice ? ' aviso' : ''}`
    if (area !== shape) {
      shape = area
      // Só o botão e o aviso existem para o desenho e para o clique. Lista vazia devolve a janela inteira.
      const top = notice ? NOTICE.height + NOTICE.gap : 0
      const button = { x: 0, y: top, width: Math.round(settings.width), height: Math.round(settings.height) }
      const bubble = { x: 0, y: 0, width: NOTICE.width, height: NOTICE.height }
      window.setShape(adjusting ? [] : notice ? [bubble, button] : [button])
    }
    if (ready && !window.isVisible()) window.showInactive()
  }

  const windowHandle = (): number => {
    if (!window || window.isDestroyed()) return 0
    return Number(window.getNativeWindowHandle().readBigUInt64LE())
  }

  /** Algo está na frente do lugar do botão, não só do Discord. */
  const covered = (discord: VisibleWindow, area: Rectangle): boolean => {
    const spot = screen.dipToScreenRect(null, {
      x: Math.round(area.x + settings.left),
      y: Math.round(area.y + area.height - settings.bottom - settings.height),
      width: Math.round(settings.width),
      height: Math.round(settings.height)
    })
    return discord.above.some(
      (other) =>
        other.x < spot.x + spot.width &&
        other.x + other.width > spot.x &&
        other.y < spot.y + spot.height &&
        other.y + other.height > spot.y
    )
  }

  const hide = (): void => {
    if (window && !window.isDestroyed() && window.isVisible()) window.hide()
  }

  const wanted = (path: string): boolean => {
    if (!DISCORD.has(basename(path).toLowerCase())) return false
    if ((adjusting && !offered) || !settings.onlyInCall) return true
    const now = Date.now()
    const last = calls.get(path)
    if (last && now - last.checkedAt <= CALL_CHECK_MS) return last.active
    const active = win32?.inDiscordCall(path) === true
    calls.set(path, { active, checkedAt: now })
    return active
  }

  /** Mostra o que ficou guardado enquanto o Discord estava atrás, só de quem continua na sala. */
  const updateNotice = (visible: boolean): void => {
    const before = notice
    if (notice && Date.now() > notice.until) notice = null
    if (visible && ready && pending.length > 0) {
      const present = options.present()
      const names = pending.filter((name) => present.includes(name))
      pending = []
      if (names.length > 0) notice = { names: [...new Set([...(notice?.names ?? []), ...names])], until: Date.now() + NOTICE_MS }
    }
    if (notice !== before) publish()
  }

  const tick = (): void => {
    timer = null
    if (!win32 || !settings.enabled) return
    const discord = win32.findVisible(wanted, windowHandle())
    const area = discord ? screen.screenToDipRect(null, discord.bounds) : null
    // Sem lugar confirmado, o botão espera o Discord ficar ativo para pedir o ajuste.
    const show = discord !== null && area !== null && (discord.front || (settings.placed && !covered(discord, area)))
    // O lugar exato muda com o zoom e a largura do painel: a primeira aparição já pede o ajuste.
    if (show && !settings.placed && !adjusting) {
      adjusting = true
      offered = true
      publish()
    }
    updateNotice(show && !adjusting)
    if (show) place(area)
    // Durante o ajuste, clicar no próprio botão não pode fazê-lo sumir.
    else if (!(adjusting && win32.frontPid() === process.pid)) hide()
    timer = setTimeout(tick, discord?.front || drag ? NEAR_MS : discord ? SEEN_MS : FAR_MS)
  }

  const run = async (): Promise<void> => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!settings.enabled) {
      adjusting = false
      offered = false
      notice = null
      pending = []
      const old = window
      window = null
      if (old && !old.isDestroyed()) old.destroy()
      return
    }
    win32 = await loadWin32()
    if (!timer) tick()
  }

  const save = (): void => {
    writeSettings({ [FILE_KEY]: settings })
  }

  const fromButton = (sender: Electron.WebContents): boolean =>
    window !== null && !window.isDestroyed() && sender === window.webContents

  ipcMain.handle('discord-button:get', state)
  ipcMain.handle('discord-button:set', async (_event, patch: unknown) => {
    if (!patch || typeof patch !== 'object') return state()
    const next = patch as { enabled?: unknown; onlyInCall?: unknown }
    if (typeof next.enabled === 'boolean') settings = { ...settings, enabled: next.enabled }
    if (typeof next.onlyInCall === 'boolean') settings = { ...settings, onlyInCall: next.onlyInCall }
    calls.clear()
    save()
    // Quem liga pela mão quer ver o botão agora, mesmo fora de uma chamada.
    if (next.enabled === true && !settings.placed) {
      adjusting = true
      offered = false
    }
    await run()
    publish()
    return state()
  })
  ipcMain.handle('discord-button:adjust', (_event, active: unknown) => {
    adjusting = active === true && settings.enabled
    offered = false
    drag = null
    if (!adjusting) {
      settings = { ...settings, placed: true }
      save()
    }
    if (host && window?.isVisible()) place(host)
    publish()
  })
  ipcMain.on('discord-button:drag', (event, phase: unknown) => {
    if (!adjusting || !host || !fromButton(event.sender)) return
    const cursor = screen.getCursorScreenPoint()
    if (phase === 'move' || phase === 'resize') {
      drag = { phase, cursor, anchor: { ...settings } }
      return
    }
    if (phase === 'end') {
      drag = null
      save()
      return
    }
    if (!drag) return
    const dx = cursor.x - drag.cursor.x
    const dy = cursor.y - drag.cursor.y
    const { anchor } = drag
    if (drag.phase === 'move') {
      const left = Math.min(Math.max(0, anchor.left + dx), Math.max(0, host.width - anchor.width))
      const bottom = Math.min(Math.max(0, anchor.bottom - dy), Math.max(0, host.height - anchor.height))
      settings = { ...settings, left, bottom }
    } else {
      // O canto superior esquerdo fica parado: a altura cresce para baixo.
      const width = Math.min(400, Math.max(24, anchor.width + dx))
      const height = Math.min(200, Math.max(20, anchor.height + dy))
      settings = { ...settings, width, height, bottom: Math.max(0, anchor.bottom + anchor.height - height) }
      publish()
    }
    place(host)
  })
  ipcMain.on('discord-button:notice', (event) => {
    if (!notice || !fromButton(event.sender)) return
    notice = null
    if (host) place(host)
    publish()
    options.onNotice()
  })
  ipcMain.on('discord-button:click', (event) => {
    if (!adjusting && fromButton(event.sender)) options.onClick()
  })

  app.on('will-quit', () => {
    if (timer) clearTimeout(timer)
    timer = null
  })
  void run()

  return {
    announce: (names) => {
      if (settings.enabled) pending = [...new Set([...pending, ...names])].slice(-20)
    }
  }
}
