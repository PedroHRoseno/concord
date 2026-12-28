import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AppWindow, HelpCircle, LogIn, Monitor, Radio, RefreshCw, Search, SlidersHorizontal, Users, X } from 'lucide-react'
import { AUDIO_BITRATES, RESOLUTION_OPTIONS, VIDEO_BITRATES, type AudioSourceMode, type CaptureSettings, type ContentHint, type ResolutionPreset } from '@renderer/types'
import type { RoomState } from '../../../preload/index'
import { readCaptureBitrate, readCaptureFps, readCaptureResolution, writeCapturePrefs } from '@renderer/lib/capture-prefs'

type SourceTab = 'window' | 'screen'

interface DesktopSource {
  id: string
  name: string
  thumbnail: string
  appIcon: string | null
  minimized?: boolean
}

interface SourcePickerModalProps {
  mode: 'start' | 'swap'
  embedded?: boolean
  /** Janela compacta: diz em qual sala a tela vai aparecer. */
  room?: RoomState | null
  onClose: () => void
  onConfirm: (settings: CaptureSettings) => void
  onStop?: () => void
}

type AudioChoice = 'none' | 'window' | 'system' | 'device'

const AUDIO_LABELS: Record<AudioChoice, string> = {
  none: 'Sem áudio',
  window: 'Áudio só desta janela',
  system: 'Áudio do sistema',
  device: 'Dispositivo de entrada'
}

function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`
}

function RoomBanner({ room }: { room: RoomState }) {
  if (!room.room) return null
  const name = <strong className="font-semibold text-ink">{room.room}</strong>
  const Icon = room.sharing ? Radio : room.inRoom ? Users : LogIn
  return (
    <p
      role="status"
      className={`flex items-center gap-2 border-b border-line px-4 py-2 text-sm text-muted ${room.sharing ? 'bg-danger/10' : 'bg-accent/10'}`}
    >
      <Icon className={`h-4 w-4 shrink-0 ${room.sharing ? 'text-danger' : 'text-accent'}`} aria-hidden="true" />
      <span className="min-w-0 truncate">
        {room.sharing ? (
          <>Transmitindo agora em {name} · {count(room.viewers, 'assistindo', 'assistindo')}</>
        ) : room.inRoom ? (
          <>Vai ser compartilhado em {name} · {count(room.people, 'pessoa na sala', 'pessoas na sala')}</>
        ) : (
          <>Você vai entrar e compartilhar em {name} · última sala usada</>
        )}
      </span>
    </p>
  )
}

const fieldClass = 'h-10 w-full rounded-md bg-app px-2 text-sm text-ink ring-1 ring-line'

export function SourcePickerModal({ mode, embedded = false, room = null, onClose, onConfirm, onStop }: SourcePickerModalProps) {
  const [tab, setTab] = useState<SourceTab>('window')
  const [sources, setSources] = useState<DesktopSource[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [audioChoice, setAudioChoice] = useState<AudioChoice>('window')
  const [audioDeviceId, setAudioDeviceId] = useState('')
  const [devices, setDevices] = useState<Array<{ deviceId: string; label: string }>>([])
  const [resolution, setResolution] = useState<ResolutionPreset>(readCaptureResolution)
  const [fps, setFps] = useState<30 | 60>(readCaptureFps)
  const [maxBitrate, setMaxBitrate] = useState<number>(readCaptureBitrate)
  const [audioBitrate, setAudioBitrate] = useState<number>(256_000)
  const [contentHint, setContentHint] = useState<ContentHint>('motion')
  const [query, setQuery] = useState('')
  const [helpOpen, setHelpOpen] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(!embedded)
  const [hiddenWindows, setHiddenWindows] = useState<Array<{ process: string; title: string }> | null>(null)
  const signatureRef = useRef('')
  const helpOpenRef = useRef(false)

  async function loadHidden(): Promise<void> {
    try {
      setHiddenWindows((await window.electronAPI?.getHiddenWindows()) ?? [])
    } catch {
      setHiddenWindows([])
    }
  }

  async function loadSources(silent = false): Promise<void> {
    if (!silent) setLoading(true)
    setLoadError(null)
    try {
      if (!window.electronAPI) throw new Error('A ponte do Electron não está disponível.')
      const next = await window.electronAPI.getDesktopSources()
      signatureRef.current = next.map((source) => `${source.id}|${source.name}`).join('\n')
      setSources(next)
      setSelectedId((current) => (current && next.some((source) => source.id === current) ? current : null))
      if (helpOpenRef.current) void loadHidden()
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Não foi possível listar as telas.')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  // A lista nasce ao abrir o modal e se mantém atualizada: janelas abertas ou fechadas depois aparecem sozinhas.
  useEffect(() => {
    void loadSources()
    const refreshIfChanged = async (): Promise<void> => {
      try {
        const signature = await window.electronAPI?.getSourcesSignature()
        if (signature !== undefined && signature !== signatureRef.current) await loadSources(true)
      } catch {
        // Próxima rodada tenta de novo.
      }
    }
    const timer = window.setInterval(() => void refreshIfChanged(), 3000)
    const onFocus = (): void => void loadSources(true)
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  useEffect(() => {
    helpOpenRef.current = helpOpen
    if (helpOpen) void loadHidden()
  }, [helpOpen])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    setAudioChoice((current) => {
      if (current === 'none' || current === 'device') return current
      return tab === 'screen' ? 'system' : 'window'
    })
  }, [tab])

  useEffect(() => {
    if (audioChoice !== 'device') return
    let cancelled = false
    void (async () => {
      try {
        try {
          const probe = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
          probe.getTracks().forEach((track) => track.stop())
        } catch {
          // A lista segue com os nomes que o sistema já autorizou.
        }
        const listed = await navigator.mediaDevices.enumerateDevices()
        const inputs = listed
          .filter((device) => device.kind === 'audioinput')
          .map((device, index) => ({
            deviceId: device.deviceId,
            label: device.label || `Entrada ${index + 1}`
          }))
        if (cancelled) return
        setDevices(inputs)
        setAudioDeviceId((current) => current || inputs[0]?.deviceId || '')
      } catch {
        if (!cancelled) setDevices([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [audioChoice])

  /** Na janela compacta todos os campos têm a mesma largura, em três colunas. */
  const wideField = embedded ? '' : 'sm:col-span-2'
  const needle = query.trim().toLowerCase()
  const ofKind = sources.filter((source) => (tab === 'screen' ? source.id.startsWith('screen:') : source.id.startsWith('window:')))
  const visible = needle ? ofKind.filter((source) => source.name.toLowerCase().includes(needle)) : ofKind
  const selected = sources.find((source) => source.id === selectedId) ?? null
  const summary = [
    RESOLUTION_OPTIONS.find((option) => option.id === resolution)?.label,
    `${fps} FPS`,
    VIDEO_BITRATES.find((option) => option.value === maxBitrate)?.label,
    AUDIO_LABELS[audioChoice]
  ]
    .filter(Boolean)
    .join(' · ')

  function confirm(): void {
    writeCapturePrefs(resolution, fps, maxBitrate)
    if (!selected) return
    let audioMode: AudioSourceMode = audioChoice
    if (audioMode === 'window' && selected.id.startsWith('screen:')) audioMode = 'system'
    onConfirm({
      sourceId: selected.id,
      sourceName: selected.name,
      audioMode,
      audioDeviceId,
      resolution,
      fps,
      maxBitrate,
      audioBitrate,
      contentHint
    })
  }

  const node = (
    <div className={embedded ? 'flex h-full flex-col bg-elevated' : 'fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4'} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="picker-title"
        className={
          embedded
            ? 'flex h-full w-full flex-col overflow-hidden bg-elevated'
            : 'modal-pop flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-elevated shadow-2xl ring-1 ring-white/10'
        }
      >
        <header className="titlebar-drag flex items-center justify-between border-b border-line px-4 py-3">
          <h2 id="picker-title" className="text-base font-semibold text-ink">
            {mode === 'swap' ? 'Trocar janela e qualidade' : 'Compartilhar tela'}
          </h2>
          <button type="button" aria-label="Fechar" onClick={onClose} className="no-drag rounded-md p-1 text-muted hover:bg-app hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </header>
        {room ? <RoomBanner room={room} /> : null}

        <div className="flex gap-2 border-b border-line px-4 py-3">
          <button
            type="button"
            onClick={() => {
              setTab('window')
              setSelectedId(null)
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${tab === 'window' ? 'bg-app text-ink' : 'text-muted hover:text-ink'}`}
          >
            <AppWindow className="h-4 w-4" aria-hidden="true" />
            Aplicativos/Janelas
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('screen')
              setSelectedId(null)
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${tab === 'screen' ? 'bg-app text-ink' : 'text-muted hover:text-ink'}`}
          >
            <Monitor className="h-4 w-4" aria-hidden="true" />
            Telas inteiras
          </button>
          <button
            type="button"
            onClick={() => void loadSources()}
            className="ml-auto inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-app hover:text-ink"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Atualizar
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="mb-3 space-y-2">
              <div className="flex items-center gap-2">
                <label className="relative block flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={tab === 'screen' ? 'Buscar tela' : 'Buscar janela ou jogo'}
                    aria-label="Buscar"
                    className="h-9 w-full rounded-lg bg-app pl-9 pr-3 text-sm text-ink outline-none ring-1 ring-line focus:ring-accent"
                  />
                </label>
                <span className="shrink-0 text-xs text-muted">
                  {needle ? `${visible.length} de ${ofKind.length}` : `${ofKind.length}`} {tab === 'screen' ? (ofKind.length === 1 ? 'tela' : 'telas') : ofKind.length === 1 ? 'janela' : 'janelas'}
                </span>
                {tab === 'window' ? (
                  <button
                    type="button"
                    onClick={() => setHelpOpen((open) => !open)}
                    aria-expanded={helpOpen}
                    className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs ring-1 ring-line transition-colors hover:text-ink ${helpOpen ? 'bg-app text-ink' : 'text-muted'}`}
                  >
                    <HelpCircle className="h-4 w-4" aria-hidden="true" />
                    Não achou seu jogo?
                  </button>
                ) : null}
              </div>
              {tab === 'window' && helpOpen ? (
                <div className="rounded-xl bg-app p-3 text-xs leading-5 text-muted ring-1 ring-line">
                  <p className="font-semibold text-ink">A lista se atualiza sozinha. Se o jogo ainda não aparece:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    <li>Janelas minimizadas entram na lista com a última miniatura vista. O Concord não traz a janela para a frente.</li>
                    <li>Jogo em tela cheia exclusiva minimizado começa em espera e entra sozinho quando você volta para ele com Alt+Tab.</li>
                    <li>Se o jogo roda como administrador, abra o Concord como administrador também.</li>
                    <li>Launchers e anti-cheat podem esconder o título da janela. Nesses casos, compartilhe a tela inteira.</li>
                  </ul>
                  {hiddenWindows && hiddenWindows.length > 0 ? (
                    <div className="mt-2 border-t border-line pt-2">
                      <p className="font-semibold text-ink">O Windows vê estas janelas, mas elas não estão capturáveis agora:</p>
                      <ul className="mt-1 space-y-0.5">
                        {hiddenWindows.slice(0, 8).map((item, index) => (
                          <li key={`${item.process}-${index}`} className="truncate">
                            <span className="text-ink">{item.title}</span> <span className="opacity-70">({item.process})</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : hiddenWindows ? (
                    <p className="mt-2 border-t border-line pt-2">Nenhuma outra janela com título foi encontrada no Windows.</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          {loadError ? <p className="text-sm text-danger">{loadError}</p> : null}
          {loading && sources.length === 0 ? <p className="text-sm text-muted">Carregando miniaturas…</p> : null}
          {!loading && visible.length === 0 ? (
            <p className="text-sm text-muted">
              {needle ? 'Nada com esse nome.' : tab === 'screen' ? 'Nenhuma tela encontrada.' : 'Nenhuma janela encontrada.'}
            </p>
          ) : (
            <div
              className={`grid gap-3 ${embedded ? 'grid-cols-[repeat(auto-fill,minmax(180px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(210px,1fr))]'}`}
            >
              {visible.map((source) => {
                const active = source.id === selectedId
                return (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => setSelectedId(source.id)}
                    className={`overflow-hidden rounded-xl bg-app text-left ring-2 ${active ? 'ring-accent' : 'ring-transparent hover:ring-line'}`}
                  >
                    <span className="relative block">
                      {source.thumbnail ? (
                        <img src={source.thumbnail} alt="" className="aspect-video w-full bg-black object-cover" />
                      ) : (
                        <span className="flex aspect-video flex-col items-center justify-center gap-2 bg-gradient-to-br from-surface to-app">
                          {source.appIcon ? (
                            <img src={source.appIcon} alt="" className="h-10 w-10" />
                          ) : tab === 'screen' ? (
                            <Monitor className="h-10 w-10 text-white/70" aria-hidden="true" />
                          ) : (
                            <AppWindow className="h-10 w-10 text-white/70" aria-hidden="true" />
                          )}
                          {source.minimized ? null : <span className="text-xs text-muted">Sem miniatura</span>}
                        </span>
                      )}
                      {source.minimized ? (
                        <span className="absolute bottom-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white/90">
                          Janela minimizada
                        </span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2 px-2 py-2">
                      {source.appIcon ? (
                        <img src={source.appIcon} alt="" className="h-4 w-4" />
                      ) : tab === 'screen' ? (
                        <Monitor className="h-4 w-4 text-muted" aria-hidden="true" />
                      ) : (
                        <AppWindow className="h-4 w-4 text-muted" aria-hidden="true" />
                      )}
                      <span className="truncate text-sm text-ink">{source.name || 'Sem título'}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <footer className={`grid gap-3 border-t border-line p-4 ${embedded ? 'max-h-[65%] shrink-0 grid-cols-3 overflow-y-auto' : 'sm:grid-cols-2'}`}>
          {embedded ? (
            <button
              type="button"
              onClick={() => setOptionsOpen((open) => !open)}
              aria-expanded={optionsOpen}
              className="col-span-full flex min-w-0 items-center gap-2 text-left text-xs text-muted hover:text-ink"
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{summary}</span>
              <span className="shrink-0 font-semibold text-accent">{optionsOpen ? 'Recolher' : 'Ajustar'}</span>
            </button>
          ) : null}
          {optionsOpen ? (
            <>
              <label className={`block text-xs text-muted ${wideField}`}>
                Áudio da transmissão
                <select
                    value={audioChoice}
                    onChange={(event) => setAudioChoice(event.target.value as AudioChoice)}
                    className={`${fieldClass} mt-1`}
                  >
                  <option value="none">Sem áudio</option>
                  <option value="window" disabled={tab === 'screen'}>
                    Áudio só desta janela
                  </option>
                  <option value="system">Áudio do sistema</option>
                  <option value="device">Dispositivo de entrada</option>
                </select>
              </label>
              {audioChoice === 'device' ? (
                <label className={`block text-xs text-muted ${wideField}`}>
                  Dispositivo
                  <select
                    value={audioDeviceId}
                    onChange={(event) => setAudioDeviceId(event.target.value)}
                    className={`${fieldClass} mt-1`}
                  >
                    {devices.length === 0 ? <option value="">Nenhum dispositivo encontrado</option> : null}
                    {devices.map((device) => (
                      <option key={device.deviceId} value={device.deviceId}>
                        {device.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="block text-xs text-muted">
                Prioridade
                <select
                  value={contentHint}
                  onChange={(event) => setContentHint(event.target.value as ContentHint)}
                  className={`${fieldClass} mt-1`}
                >
                  <option value="motion">Fluidez (jogos)</option>
                  <option value="detail">Nitidez (texto/código)</option>
                </select>
              </label>
              <label className="block text-xs text-muted">
                Resolução
                <select
                  value={resolution}
                  onChange={(event) => setResolution(event.target.value as ResolutionPreset)}
                  className={`${fieldClass} mt-1`}
                >
                  {RESOLUTION_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-muted">
                Taxa de quadros
                <select
                  value={fps}
                  onChange={(event) => setFps(Number(event.target.value) as 30 | 60)}
                  className={`${fieldClass} mt-1`}
                >
                  <option value={30}>30 FPS</option>
                  <option value={60}>60 FPS</option>
                </select>
              </label>
              <label className="block text-xs text-muted">
                Bitrate máximo
                <select
                  value={maxBitrate}
                  onChange={(event) => setMaxBitrate(Number(event.target.value))}
                  className={`${fieldClass} mt-1`}
                >
                  {VIDEO_BITRATES.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-muted">
                Qualidade do áudio
                <select
                  value={audioBitrate}
                  onChange={(event) => setAudioBitrate(Number(event.target.value))}
                  className={`${fieldClass} mt-1`}
                >
                  {AUDIO_BITRATES.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label} estéreo
                    </option>
                  ))}
                </select>
              </label>
              {audioChoice === 'system' ? (
                <p className="col-span-full text-[11px] leading-4 text-muted">
                  Áudio do sistema: tudo o que sai no alto-falante, menos o som do Concord.
                </p>
              ) : null}
            </>
          ) : null}
          <div className="col-span-full flex items-center justify-end gap-2">
            {onStop ? (
              <button type="button" onClick={onStop} className="mr-auto h-10 rounded-lg bg-danger px-4 text-sm font-semibold text-white transition-all duration-200 ease-out active:scale-95">
                Parar transmissão
              </button>
            ) : null}
            <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm text-muted transition-all duration-200 ease-out hover:bg-app hover:text-ink active:scale-95">
              Cancelar
            </button>
            <button
              type="button"
              disabled={!selected}
              onClick={confirm}
              className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent transition-all duration-200 ease-out hover:bg-accent-strong active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {mode === 'swap' ? 'Trocar' : room && !room.inRoom ? 'Entrar e transmitir' : 'Transmitir'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
  if (embedded) return node
  return createPortal(node, document.body)
}
