import { app } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

function settingsPath(): string {
  return join(app.getPath('userData'), 'concord-settings.json')
}

export function readSettings(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath(), 'utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Preserva as demais chaves do arquivo, incluindo as de versões anteriores. */
export function writeSettings(patch: Record<string, unknown>): void {
  writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), ...patch }), 'utf8')
}
