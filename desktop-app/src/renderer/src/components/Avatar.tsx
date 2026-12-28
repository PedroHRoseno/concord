import { useSpeaking } from '@renderer/lib/voice'

const COLOR_RE = /^#[0-9a-fA-F]{6}$/

const SIZES = {
  xs: 'h-5 w-5 text-[10px]',
  sm: 'h-7 w-7 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-16 w-16 text-xl',
  xl: 'h-20 w-20 text-2xl'
}

interface AvatarProps {
  name: string
  src?: string
  accent?: string
  live?: boolean
  size?: keyof typeof SIZES
  /** Anel ciano com brilho difuso, usado no palco vazio. */
  halo?: boolean
  /** Quando informado, desenha o anel verde enquanto esse peer fala. */
  peerId?: string
  speaking?: boolean
}

export function Avatar({ name, src, accent = '#5865F2', live = false, size = 'md', halo = false, peerId, speaking = false }: AvatarProps) {
  const heard = useSpeaking(peerId ?? '')
  const talking = speaking || heard
  const color = COLOR_RE.test(accent) ? accent : '#5865F2'
  const initial = name.trim().slice(0, 1).toUpperCase() || '?'
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full p-0 font-semibold text-ink ${src ? '' : 'avatar-fill'} ${talking ? 'ring-2 ring-accent shadow-[0_0_14px_rgba(45,212,191,0.5)]' : halo ? 'avatar-halo' : ''} ${SIZES[size]}`}
      style={!talking && !halo && live ? { boxShadow: `0 0 0 2px ${color}` } : undefined}
    >
      {src ? <img src={src} alt="" draggable={false} className="block h-full w-full max-w-none object-cover object-center" /> : initial}
    </span>
  )
}
