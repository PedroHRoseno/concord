import { app } from 'electron'
import { join } from 'path'
import { isHiddenLaunch } from './autostart'

/**
 * O lock de instância única fica na pasta `userData`. Em desenvolvimento o app usa outra pasta,
 * senão o `npm run dev` fecharia sozinho com o Concord instalado aberto na bandeja.
 * `CONCORD_PROFILE=b` abre um segundo perfil para testar uma sala com várias pessoas no mesmo PC.
 */
function separateDevProfile(): void {
  if (app.isPackaged) return
  const profile = (process.env.CONCORD_PROFILE ?? '').replace(/[^\w-]/g, '').slice(0, 24)
  app.setPath('userData', join(app.getPath('appData'), profile ? `Concord Dev ${profile}` : 'Concord Dev'))
}

/** Devolve falso quando já existe um Concord aberto; ele recebe o `second-instance` e se mostra. */
export function claimSingleInstance(onSecondLaunch: () => void): boolean {
  separateDevProfile()
  if (!app.requestSingleInstanceLock()) return false
  app.on('second-instance', (_event, argv) => {
    // O Windows terminou de abrir o que é da inicialização: ninguém pediu para ver a janela.
    if (isHiddenLaunch(argv)) return
    // Um segundo clique pode chegar enquanto o primeiro ainda está abrindo.
    void app.whenReady().then(onSecondLaunch)
  })
  return true
}
