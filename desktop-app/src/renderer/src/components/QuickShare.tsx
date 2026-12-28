import { useEffect, useState } from 'react'
import { SourcePickerModal } from '@renderer/components/SourcePickerModal'
import type { CaptureSettings } from '@renderer/types'
import type { RoomState } from '../../../preload/index'

export function QuickShare() {
  const [room, setRoom] = useState<RoomState | null>(null)

  useEffect(() => {
    const bridge = window.electronAPI
    if (!bridge?.getRoomState) return
    void bridge.getRoomState().then(setRoom).catch(() => undefined)
    return bridge.onRoomState(setRoom)
  }, [])

  const sharing = room?.sharing === true
  return (
    <SourcePickerModal
      embedded
      room={room}
      mode={sharing ? 'swap' : 'start'}
      onClose={() => void window.electronAPI?.cancelQuickShare?.()}
      onStop={sharing ? () => void window.electronAPI?.stopQuickShare?.() : undefined}
      onConfirm={(settings: CaptureSettings) => void window.electronAPI?.confirmQuickShare?.(settings)}
    />
  )
}
