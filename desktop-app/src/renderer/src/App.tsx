import { useCallback, useEffect, useState } from 'react'
import logoFull from '@renderer/assets/logo-full-dark.png'
import { AndroidUpdateNotice } from '@renderer/components/ApkRelease'
import { DiscordButton } from '@renderer/components/DiscordButton'
import { Lobby } from '@renderer/components/Lobby'
import { QuickShare } from '@renderer/components/QuickShare'
import { Room } from '@renderer/components/Room'
import { Titlebar } from '@renderer/components/Titlebar'
import { useArrivals } from '@renderer/hooks/useArrivals'
import { useRoom } from '@renderer/hooks/useRoom'
import { readDiscordClientId } from '@renderer/lib/playback'
import { canShareScreen } from '@renderer/lib/platform'
import { lastRoomInput, readLastRoom, writeLastRoom } from '@renderer/lib/saved-session'
import type { RoomCard } from '@renderer/types'

const view = new URLSearchParams(window.location.search).get('view')

export default function App() {
  if (view === 'picker') return canShareScreen() ? <QuickShare /> : null
  if (view === 'discord-button') return <DiscordButton />
  return <MainApp />
}

function MainApp() {
  const room = useRoom()

  const roomId = room.phase === 'room' ? (room.self?.roomId ?? '') : ''
  const roomLabel = room.rooms.find((item) => item.roomId === roomId)?.label ?? roomId
  const people = roomId ? room.peers.length + 1 : 0
  const [lobbyRooms, setLobbyRooms] = useState<RoomCard[] | null>(null)
  const watchedRoom = roomId || (readLastRoom()?.roomId ?? '')
  // Fora de sala, quem está na última sala vem da lista pública do lobby.
  let names: string[] | null = null
  if (roomId) {
    if (room.rosterReady) names = room.peers.map((peer) => peer.displayName)
  } else if (lobbyRooms) {
    // Logo depois de sair, a lista ainda pode trazer a própria pessoa.
    const own = lastRoomInput()?.displayName
    const members = lobbyRooms.find((item) => item.roomId === watchedRoom)?.members ?? []
    names = members.map((member) => member.name).filter((name) => name !== own)
  }
  const others = (names ?? []).join('\n')
  const announce = useCallback((arrived: string[]) => void window.electronAPI?.announceArrival?.(arrived), [])
  useArrivals(watchedRoom, names, announce)

  useEffect(() => {
    // A lista do lobby envelhece durante a sala e, na volta, anunciaria quem já saiu.
    if (roomId) setLobbyRooms(null)
  }, [roomId])
  const viewers = room.locals.find((item) => item.meta.streamType === 'screen')?.watchers.length ?? 0

  useEffect(() => {
    if (roomId) writeLastRoom({ roomId, label: roomLabel, unlisted: room.self?.unlisted === true })
  }, [roomId, roomLabel, room.self])

  // A janela de compartilhar e o botão sobre o Discord vivem em outros processos: é daqui que
  // eles sabem em qual sala a tela vai aparecer.
  useEffect(() => {
    const report = window.electronAPI?.setRoomState
    if (!report) return
    const inRoom = roomId !== ''
    void report({
      inRoom,
      sharing: room.screenLive,
      room: inRoom ? roomLabel : lastRoomInput() ? (readLastRoom()?.label ?? '') : '',
      people,
      viewers,
      others: others ? others.split('\n') : []
    })
  }, [roomId, roomLabel, room.screenLive, people, viewers, others])

  useEffect(() => {
    const stopStart = window.electronAPI?.onQuickShareStart?.((settings) => {
      // Fora de sala, entra na última e transmite nela: é o que a janela de compartilhar avisou.
      if (!roomId) {
        const input = lastRoomInput()
        if (!input) return
        room.join(input)
      }
      void room.publish(settings)
    })
    const stopShare = window.electronAPI?.onQuickShareStop?.(() => room.stopShare('screen'))
    return () => {
      stopStart?.()
      stopShare?.()
    }
  }, [roomId, room.join, room.publish, room.stopShare])

  useEffect(() => {
    void window.electronAPI?.setDiscordClient?.(readDiscordClientId())
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      if (event.shiftKey && event.key !== '+' && event.key !== '=') return
      const target = event.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return
      }
      const api = window.electronAPI
      if (!api?.setZoomFactor || !api.getZoomFactor) return
      if (event.key === '0') {
        event.preventDefault()
        api.setZoomFactor(1)
        return
      }
      if (event.key === '=' || event.key === '+' || event.key === 'Add') {
        event.preventDefault()
        api.setZoomFactor(api.getZoomFactor() + 0.1)
        return
      }
      if (event.key === '-' || event.key === '_' || event.key === 'Subtract') {
        event.preventDefault()
        api.setZoomFactor(api.getZoomFactor() - 0.1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const publication =
      room.phase === 'room'
        ? (room.locals.find((item) => item.meta.streamType === 'screen') ??
          room.locals.find((item) => item.meta.streamType === 'webcam'))
        : undefined
    void window.electronAPI?.setDiscordPresence?.({
      inRoom: room.phase === 'room',
      roomName: room.phase === 'room' ? (room.self?.roomId ?? '') : '',
      sharing: Boolean(publication),
      sourceName: publication?.meta.sourceName ?? ''
    })
  }, [room.phase, room.self, room.locals])

  return (
    <div className="flex h-full flex-col bg-app text-ink">
      <AndroidUpdateNotice />
      <Titlebar
        roomId={room.phase === 'room' ? room.self?.roomId : undefined}
        displayName={room.phase === 'room' ? room.self?.displayName : undefined}
        avatar={room.phase === 'room' ? room.profile.avatarDataUrl : undefined}
        accent={room.phase === 'room' ? room.profile.accentColor : undefined}
        peerId={room.phase === 'room' ? room.self?.peerId : undefined}
        rooms={room.phase === 'room' ? room.rooms : undefined}
        onSwitchRoom={room.switchRoom}
      />
      <div className="min-h-0 flex-1">
        {room.phase === 'room' && room.status === 'connecting' ? (
          <div className="flex h-full items-center justify-center bg-app">
            <img src={logoFull} alt="Concord" className="w-56 max-w-[60vw] animate-pulse" />
          </div>
        ) : room.phase === 'lobby' ? (
          <Lobby error={room.error} onJoin={room.join} onDismissError={room.dismissError} onRooms={setLobbyRooms} />
        ) : (
          <Room room={room} />
        )}
      </div>
    </div>
  )
}
