/**
 * "Hibernação" da UI: quando a janela do Concord está oculta ou minimizada (por exemplo,
 * durante uma partida), pausa animações CSS e efeitos caros de composição e deixa os
 * laços de UI (snapshots, estatísticas) consultarem `isHibernating()` para pular trabalho.
 * A transmissão em si não é afetada.
 */
type Listener = (hibernating: boolean) => void

let windowHidden = false
let hibernating = false
const listeners = new Set<Listener>()

function evaluate(): void {
  const next = windowHidden || document.hidden
  if (next === hibernating) return
  hibernating = next
  if (next) document.documentElement.dataset.hibernate = 'true'
  else delete document.documentElement.dataset.hibernate
  for (const listener of listeners) listener(next)
}

export function isHibernating(): boolean {
  return hibernating
}

export function onHibernationChange(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

let started = false

export function startHibernation(): void {
  if (started) return
  started = true
  document.addEventListener('visibilitychange', evaluate)
  window.electronAPI?.onWindowHidden?.((hidden) => {
    windowHidden = hidden
    evaluate()
  })
  evaluate()
}
