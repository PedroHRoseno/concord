import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { MonitorUp } from 'lucide-react'
import type { DiscordButtonState, RoomState } from '../../../preload/index'

/** Margens da janela no modo de ajuste, em DIP. Iguais às de `main/discord-overlay.ts`. */
const FRAME = { left: 12, top: 80, bottom: 12 }
const NOTICE = { width: 250, height: 44 }
const MIN_WINDOW_HEIGHT = 39

function arrivalText(names: string[]): { who: string; verb: string } {
  if (names.length === 1) return { who: names[0], verb: 'entrou' }
  if (names.length === 2) return { who: `${names[0]} e ${names[1]}`, verb: 'entraram' }
  return { who: `${names[0]} e mais ${names.length - 1}`, verb: 'entraram' }
}

function hint(room: RoomState | null): string {
  if (!room?.room) return 'Compartilhar no Concord'
  const action = room.sharing ? 'Transmitindo no Concord' : 'Compartilhar no Concord'
  return [`${action} · ${room.room}`, room.others.length > 0 ? `Na sala: ${room.others.join(', ')}` : ''].filter(Boolean).join('\n')
}

function ArrivalNotice({ names, room, zoom }: { names: string[]; room: string; zoom: number }) {
  const { who, verb } = arrivalText(names)
  return (
    <button
      type="button"
      onClick={() => window.electronAPI?.openDiscordNotice()}
      className="absolute left-0 top-0 flex items-center gap-2 rounded-lg bg-elevated px-2.5 text-left text-xs leading-4 text-ink ring-1 ring-inset ring-accent/60 hover:bg-surface"
      style={{ width: NOTICE.width / zoom, height: NOTICE.height / zoom }}
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-on-accent" aria-hidden="true">
        {who.slice(0, 1).toUpperCase()}
      </span>
      <span className="line-clamp-2 min-w-0" role="status">
        <strong className="font-semibold">{who}</strong> {verb} no Concord{room ? ` · ${room}` : ''}
      </span>
    </button>
  )
}

/** Conteúdo da janela que fica sobre o botão de compartilhar tela do Discord. */
export function DiscordButton() {
  const bridge = window.electronAPI
  const [room, setRoom] = useState<RoomState | null>(null)
  const [state, setState] = useState<DiscordButtonState | null>(null)

  useEffect(() => {
    if (!bridge) return
    void bridge.getRoomState().then(setRoom)
    void bridge.getDiscordButton().then(setState)
    const stopRoom = bridge.onRoomState(setRoom)
    const stopState = bridge.onDiscordButton(setState)
    return () => {
      stopRoom()
      stopState()
    }
  }, [bridge])

  if (!bridge || !state) return null

  const face = (
    <>
      <MonitorUp className="h-[58%] w-auto" aria-hidden="true" />
      {room?.sharing ? (
        <span className="absolute right-[8%] top-[14%] h-2 w-2 rounded-full bg-danger ring-2 ring-accent" aria-hidden="true" />
      ) : null}
    </>
  )

  const zoom = bridge.getZoomFactor() || 1
  if (!state.adjusting) {
    const others = room?.others.length ?? 0
    return (
      <>
        {state.arrived.length > 0 ? <ArrivalNotice names={state.arrived} room={room?.room ?? ''} zoom={zoom} /> : null}
        <button
          type="button"
          title={hint(room)}
          aria-label={hint(room)}
          onClick={() => bridge.clickDiscordButton()}
          className="absolute left-0 flex items-center justify-center rounded-lg bg-accent text-on-accent transition-colors hover:bg-accent-strong"
          style={{
            width: state.width / zoom,
            height: state.height / zoom,
            // Preso embaixo, o botão não sai do lugar quando a janela cresce para o aviso.
            bottom: Math.max(0, MIN_WINDOW_HEIGHT - state.height) / zoom
          }}
        >
          {face}
          {others > 0 ? (
            <span className="absolute left-[5%] top-[8%] min-w-3.5 rounded-full bg-on-accent px-1 text-center text-[9px] font-bold leading-[14px] text-accent">
              {others}
            </span>
          ) : null}
        </button>
      </>
    )
  }

  const grab = (phase: 'move' | 'resize') => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      bridge.dragDiscordButton(phase)
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) bridge.dragDiscordButton('step')
    },
    onPointerUp: () => bridge.dragDiscordButton('end'),
    onPointerCancel: () => bridge.dragDiscordButton('end')
  })

  return (
    <div className="relative h-full w-full select-none overflow-hidden rounded-xl bg-app/85 text-ink ring-1 ring-inset ring-accent/60">
      <div className="flex items-center justify-between gap-2 px-3 text-[11px] leading-4" style={{ height: FRAME.top / zoom }}>
        <span>
          Botão do Concord: arraste até o de tela do Discord. O canto muda o tamanho. Para não usar, desligue em Ajustes.
        </span>
        <button
          type="button"
          onClick={() => void bridge.adjustDiscordButton(false)}
          className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent hover:bg-accent-strong"
        >
          Pronto
        </button>
      </div>
      <div
        {...grab('move')}
        className="absolute flex cursor-move touch-none items-center justify-center rounded-lg bg-accent/70 text-on-accent"
        style={{
          left: FRAME.left / zoom,
          top: FRAME.top / zoom,
          width: state.width / zoom,
          bottom: FRAME.bottom / zoom
        }}
      >
        {face}
        <span
          {...grab('resize')}
          className="absolute -bottom-1 -right-1 h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-sm bg-ink ring-2 ring-app"
        />
      </div>
    </div>
  )
}
