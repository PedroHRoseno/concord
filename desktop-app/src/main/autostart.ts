import { app, ipcMain } from 'electron'
import { readSettings, writeSettings } from './settings'

export interface AutostartState {
  supported: boolean
  enabled: boolean
}

const FILE_KEY = 'openAtLogin'
/** Também é o nome que `resources/installer.nsh` apaga ao desinstalar. */
const ENTRY_NAME = 'Concord'
const HIDDEN_ARG = '--hidden'

/** Aberto pelo Windows ao ligar o PC: fica na bandeja, sem mostrar a janela. */
export function isHiddenLaunch(argv: string[]): boolean {
  return argv.includes(HIDDEN_ARG)
}

/** Em desenvolvimento, ou num perfil separado, o caminho não é o do Concord instalado. */
function supported(): boolean {
  return process.platform === 'win32' && app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')
}

function entry(): { path: string; args: string[] } {
  return { path: process.execPath, args: [HIDDEN_ARG] }
}

function register(enabled: boolean): void {
  app.setLoginItemSettings({ ...entry(), name: ENTRY_NAME, openAtLogin: enabled })
}

function state(): AutostartState {
  if (!supported()) return { supported: false, enabled: false }
  return { supported: true, enabled: app.getLoginItemSettings(entry()).executableWillLaunchAtLogin }
}

/** Ligado por padrão. Quem desliga aqui ou no Gerenciador de Tarefas continua desligado. */
export function registerAutostart(): void {
  if (supported() && readSettings()[FILE_KEY] !== false) {
    // Registrar de novo religaria o que a pessoa desativou no Gerenciador de Tarefas.
    const known = app.getLoginItemSettings(entry()).launchItems.some((item) => item.name === ENTRY_NAME)
    if (!known) register(true)
  }
  ipcMain.handle('autostart:get', state)
  ipcMain.handle('autostart:set', (_event, enabled: unknown) => {
    if (!supported() || typeof enabled !== 'boolean') return state()
    register(enabled)
    writeSettings({ [FILE_KEY]: enabled })
    return state()
  })
}
