import type { StreamStats } from '@renderer/lib/stats'

interface StatsOverlayProps {
  stats: StreamStats | null
  pending: boolean
  facts?: Array<{ label: string; value: string }>
  direction?: 'inbound' | 'outbound'
}

function engineLabel(stats: StreamStats): string {
  if (!stats.engine) return stats.implementation ?? '—'
  return stats.implementation ? `${stats.engine} (${stats.implementation})` : stats.engine
}

function line(label: string, value: string) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted">{label}</span>
      <span className="truncate text-right">{value}</span>
    </div>
  )
}

export function StatsOverlay({ stats, pending, facts = [], direction = 'inbound' }: StatsOverlayProps) {
  return (
    <div className="pointer-events-none absolute left-3 top-12 z-20 min-w-44 rounded-md bg-black/75 px-2 py-1.5 font-mono text-[11px] leading-4 text-ink">
      {facts.map((fact) => (
        <div key={fact.label}>{line(fact.label, fact.value)}</div>
      ))}
      {stats ? (
        <>
          {line('Resolução', stats.width && stats.height ? `${stats.width}×${stats.height}` : '—')}
          {line('FPS', stats.fps ? String(stats.fps) : '—')}
          {line('Bitrate', stats.bitrateMbps > 0 ? `${stats.bitrateMbps.toFixed(1)} Mbps` : '—')}
          {line('Codec', stats.codec)}
          {line(direction === 'outbound' ? 'Encoder' : 'Decoder', engineLabel(stats))}
          {line('Ping', stats.rttMs !== null ? `${stats.rttMs} ms` : '—')}
        </>
      ) : (
        <span>{pending ? 'Coletando…' : 'Sem estatísticas'}</span>
      )}
    </div>
  )
}
