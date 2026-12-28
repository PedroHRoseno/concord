import { useEffect, useRef } from 'react'

/** Quem cai e volta logo, ou troca do lobby para a sala, não conta como chegada nova. */
const RETURN_GRACE_MS = 30_000

/**
 * Chama `onArrive` com os nomes de quem entrou na sala. `names` é `null` enquanto a lista não
 * chegou; quem já estava lá na primeira lista não é anunciado.
 */
export function useArrivals(roomId: string, names: string[] | null, onArrive: (names: string[]) => void): void {
  const known = useRef<{ roomId: string; seen: Map<string, number> } | null>(null)
  const present = names === null ? null : names.join('\n')

  useEffect(() => {
    if (!roomId || present === null) return
    const now = Date.now()
    const current = present ? present.split('\n') : []
    const first = known.current?.roomId !== roomId
    if (first || !known.current) known.current = { roomId, seen: new Map() }
    const { seen } = known.current
    const arrived = current.filter((name) => now - (seen.get(name) ?? 0) > RETURN_GRACE_MS)
    for (const name of current) seen.set(name, Infinity)
    // `Infinity` marca quem está na sala; ao sair, passa a valer a hora da saída.
    for (const [name, at] of seen) if (at === Infinity && !current.includes(name)) seen.set(name, now)
    if (!first && arrived.length > 0) onArrive(arrived)
  }, [roomId, present, onArrive])
}
