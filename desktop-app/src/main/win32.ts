import type { Rectangle } from 'electron'

export interface VisibleWindow {
  /** Caminho completo do executável dono da janela. */
  path: string
  /** Área visível em pixels físicos, sem a borda invisível do Windows. */
  bounds: Rectangle
  /** É a janela ativa. */
  front: boolean
  /** Áreas, em pixels físicos, das janelas que estão por cima dela. */
  above: Rectangle[]
}

export interface Win32 {
  /** PID dono da janela ativa. */
  frontPid: () => number
  /**
   * A maior janela comum à vista de um programa aceito. As que ficam sempre no topo, como overlays e
   * vídeos destacados, não servem de resposta. `ignored` não conta como cobertura.
   */
  findVisible: (accepts: (path: string) => boolean, ignored: number) => VisibleWindow | null
  /** O Discord deste caminho está numa chamada, mesmo com a pessoa mutada ou numa sala AFK. */
  inDiscordCall: (path: string) => boolean
}

const DWMWA_EXTENDED_FRAME_BOUNDS = 9
/** Janela que existe mas o Windows não desenha, como as de outra área de trabalho virtual. */
const DWMWA_CLOAKED = 14
const GW_HWNDNEXT = 2
const GWL_EXSTYLE = -20
/** Deixa o clique passar: é a camada que placas de vídeo e gravadores põem sobre a tela toda. */
const WS_EX_TRANSPARENT = 0x20
const WS_EX_TOPMOST = 0x8
/** A ordem das janelas pode mudar no meio da busca; o teto impede que ela ande em círculos. */
const MAX_WINDOWS = 3000
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
const PROCESS_COMMAND_LINE = 60
const AF_INET = 2
const UDP_TABLE_OWNER_PID = 1
/** A linha de comando vem depois de um `UNICODE_STRING`. */
const UNICODE_STRING_SIZE = 16

interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

let loading: Promise<Win32 | null> | null = null

/** Chamadas diretas à API do Windows: consultar a janela da frente por PowerShell seria caro demais. */
export function loadWin32(): Promise<Win32 | null> {
  loading ??= load()
  return loading
}

async function load(): Promise<Win32 | null> {
  if (process.platform !== 'win32') return null
  try {
    const { default: koffi } = await import('koffi')
    const user32 = koffi.load('user32.dll')
    const kernel32 = koffi.load('kernel32.dll')
    const dwmapi = koffi.load('dwmapi.dll')
    koffi.struct('ConcordRect', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' })

    const GetForegroundWindow = user32.func('uintptr_t __stdcall GetForegroundWindow()')
    const GetTopWindow = user32.func('uintptr_t __stdcall GetTopWindow(uintptr_t window)')
    const GetWindow = user32.func('uintptr_t __stdcall GetWindow(uintptr_t window, uint32_t direction)')
    const GetWindowLongW = user32.func('int32_t __stdcall GetWindowLongW(uintptr_t window, int index)')
    const IsWindowVisible = user32.func('int __stdcall IsWindowVisible(uintptr_t window)')
    const IsIconic = user32.func('int __stdcall IsIconic(uintptr_t window)')
    const GetWindowRect = user32.func('int __stdcall GetWindowRect(uintptr_t window, _Out_ ConcordRect *rect)')
    const GetWindowThreadProcessId = user32.func(
      'uint32_t __stdcall GetWindowThreadProcessId(uintptr_t window, _Out_ uint32_t *pid)'
    )
    const DwmGetWindowAttribute = dwmapi.func(
      'int32_t __stdcall DwmGetWindowAttribute(uintptr_t window, uint32_t attribute, _Out_ ConcordRect *value, uint32_t size)'
    )
    const DwmGetWindowFlag = dwmapi.func(
      'int32_t __stdcall DwmGetWindowAttribute(uintptr_t window, uint32_t attribute, _Out_ uint32_t *value, uint32_t size)'
    )
    const OpenProcess = kernel32.func('uintptr_t __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)')
    const CloseHandle = kernel32.func('int __stdcall CloseHandle(uintptr_t handle)')
    const QueryFullProcessImageNameW = kernel32.func(
      'int __stdcall QueryFullProcessImageNameW(uintptr_t process, uint32_t flags, void *name, _Inout_ uint32_t *size)'
    )
    const GetExtendedUdpTable = koffi
      .load('iphlpapi.dll')
      .func(
        'uint32_t __stdcall GetExtendedUdpTable(void *table, _Inout_ uint32_t *size, int sorted, uint32_t family, int kind, uint32_t reserved)'
      )
    const NtQueryInformationProcess = koffi
      .load('ntdll.dll')
      .func(
        'int32_t __stdcall NtQueryInformationProcess(uintptr_t process, int kind, void *data, uint32_t size, void *written)'
      )

    // O Windows reaproveita PIDs, então só o que apareceu na última busca fica guardado.
    let known = new Map<number, { pid: number; path: string }>()

    const pathOf = (pid: number): string => {
      const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
      if (!handle) return ''
      try {
        const name = Buffer.alloc(2048)
        const size = [name.length / 2]
        if (!QueryFullProcessImageNameW(handle, 0, name, size)) return ''
        return name.toString('utf16le', 0, size[0] * 2)
      } finally {
        CloseHandle(handle)
      }
    }

    const isRenderer = (pid: number): boolean => {
      const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
      if (!handle) return false
      try {
        const data = Buffer.alloc(65_536)
        if (NtQueryInformationProcess(handle, PROCESS_COMMAND_LINE, data, data.length, null) < 0) return false
        return data.toString('utf16le', UNICODE_STRING_SIZE, UNICODE_STRING_SIZE + data.readUInt16LE(0)).includes('--type=renderer')
      } finally {
        CloseHandle(handle)
      }
    }

    const pidOf = (window: unknown): number => {
      const pid = [0]
      GetWindowThreadProcessId(window, pid)
      return pid[0]
    }

    const areaOf = (window: unknown): Rectangle => {
      const rect = {} as Rect
      if (DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, rect, 16) !== 0) GetWindowRect(window, rect)
      return { x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top }
    }

    const isDrawn = (window: unknown): boolean => {
      if (!IsWindowVisible(window) || IsIconic(window)) return false
      const cloaked = [0]
      return DwmGetWindowFlag(window, DWMWA_CLOAKED, cloaked, 4) !== 0 || cloaked[0] === 0
    }

    /** PIDs com alguma porta UDP aberta. */
    const udpOwners = (): Set<number> => {
      const size = [0]
      GetExtendedUdpTable(null, size, 0, AF_INET, UDP_TABLE_OWNER_PID, 0)
      // Folga para portas abertas entre as duas chamadas.
      const table = Buffer.alloc(size[0] + 4096)
      size[0] = table.length
      if (GetExtendedUdpTable(table, size, 0, AF_INET, UDP_TABLE_OWNER_PID, 0) !== 0) return new Set()
      // Contagem, depois linhas de 12 bytes: endereço, porta e PID.
      return new Set(Array.from({ length: table.readUInt32LE(0) }, (_, row) => table.readUInt32LE(4 + row * 12 + 8)))
    }

    return {
      frontPid: () => pidOf(GetForegroundWindow()),
      findVisible: (accepts, ignored) => {
        const seen: typeof known = new Map()
        const above: Rectangle[] = []
        let found: VisibleWindow | null = null
        let window = Number(GetTopWindow(0))
        for (let count = 0; window && count < MAX_WINDOWS; count += 1) {
          if (window !== ignored && isDrawn(window)) {
            const pid = pidOf(window)
            const last = known.get(window)
            const owner = last?.pid === pid ? last : { pid, path: pathOf(pid) }
            seen.set(window, owner)
            const style = GetWindowLongW(window, GWL_EXSTYLE)
            if (!(style & WS_EX_TRANSPARENT)) {
              const bounds = areaOf(window)
              const larger = !found || bounds.width * bounds.height > found.bounds.width * found.bounds.height
              if (larger && !(style & WS_EX_TOPMOST) && accepts(owner.path)) {
                found = { path: owner.path, bounds, front: Number(GetForegroundWindow()) === window, above: [...above] }
              }
              above.push(bounds)
            }
          }
          window = Number(GetWindow(window, GW_HWNDNEXT))
        }
        known = seen
        return found
      },
      // A voz do Discord vai por UDP, aberto pelo processo da página. As portas UDP dos outros
      // processos dele são de rede comum e existem também fora de chamada.
      inDiscordCall: (path) => {
        const wanted = path.toLowerCase()
        return [...udpOwners()].some((pid) => pathOf(pid).toLowerCase() === wanted && isRenderer(pid))
      }
    }
  } catch (error) {
    console.warn('[win32] koffi não carregou', error)
    return null
  }
}
