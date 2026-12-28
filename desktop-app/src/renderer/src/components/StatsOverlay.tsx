import type { HostStats, StreamStats } from '@renderer/lib/stats'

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

function encoderCount(host: HostStats): string {
  if (host.shared && host.gpuEncoders === 1 && host.cpuEncoders === 0) return '1 na GPU para todos'
  const parts = []
  if (host.gpuEncoders > 0) parts.push(`${host.gpuEncoders} na GPU`)
  if (host.cpuEncoders > 0) parts.push(`${host.cpuEncoders} na CPU`)
  return parts.join(', ')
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
          {stats.host ? line('Assistindo', String(stats.host.viewers)) : null}
          {line(stats.host ? 'Upload total' : 'Bitrate', stats.bitrateMbps > 0 ? `${stats.bitrateMbps.toFixed(1)} Mbps` : '—')}
          {line('Codec', stats.codec)}
          {stats.host
            ? line('Encoders', encoderCount(stats.host))
            : line(direction === 'outbound' ? 'Encoder' : 'Decoder', engineLabel(stats))}
          {stats.encodeMs !== null ? line('Por quadro', `${stats.encodeMs.toFixed(1)} ms`) : null}
          {stats.limitedBy ? line('Limitado por', stats.limitedBy) : null}
          {line('Ping', stats.rttMs !== null ? `${stats.rttMs} ms` : '—')}
        </>
      ) : (
        <span>{pending ? 'Coletando…' : 'Sem estatísticas'}</span>
      )}
    </div>
  )
}
