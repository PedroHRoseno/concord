/**
 * Mede quanto a transmissão tira do FPS de um jogo. Uso, na raiz:
 *   npm run bench -w desktop-app                       tabela completa em bench/RESULTADOS.md
 *   npm run bench -w desktop-app -- --cenarios=unico:3 só um cenário, na tela
 *   npm run bench -w desktop-app -- --resistencia=600  espectadores entrando e saindo
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const app = resolve(here, '..')
const OLD_TAG = 'v1.11.0'
const args = process.argv.slice(2)
const option = (name) => args.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3)

let cache = app
while (!existsSync(join(cache, 'node_modules', 'vite'))) cache = dirname(cache)
cache = join(cache, 'node_modules', '.cache', 'concord-bench')
const pages = join(cache, 'pages')
mkdirSync(pages, { recursive: true })

const oldFile = join(cache, 'sdp-antigo.ts')
const old = spawnSync('git', ['show', `${OLD_TAG}:desktop-app/src/renderer/src/lib/sdp.ts`], { cwd: app, encoding: 'utf8' })
const hasOld = old.status === 0
writeFileSync(oldFile, hasOld ? old.stdout : readFileSync(join(app, 'src/renderer/src/lib/sdp.ts'), 'utf8'))

const alias = { '@renderer': join(app, 'src/renderer/src'), '@bench/sdp-antigo': oldFile }
await build({
  configFile: false,
  root: here,
  base: './',
  logLevel: 'warn',
  resolve: { alias },
  build: { outDir: pages, emptyOutDir: true, target: 'esnext', rollupOptions: { input: [join(here, 'host.html'), join(here, 'viewers.html')] } }
})
copyFileSync(join(here, 'game.html'), join(pages, 'game.html'))

const complete = !option('cenarios') && !option('resistencia') && !option('entrada')
const before = hasOld ? 'antigo' : 'atual'
const scenarios = option('cenarios') ?? ['base', 'captura:0', 'previa:0', `${before}:1`, `${before}:3`, `${before}:5`, 'base', 'unico:1', 'unico:3', 'unico:5', 'base'].join(',')
const output = join(cache, 'resultado.json')
const electron = createRequire(import.meta.url)('electron')

function measure(game) {
  const extra = args.filter((item) => !item.startsWith('--cenarios='))
  if (game) extra.push(`--jogo=${game}`)
  const run = spawnSync(electron, [join(here, 'main.cjs'), `--paginas=${pages}`, `--saida=${output}`, `--cenarios=${scenarios}`, ...extra], { stdio: 'inherit' })
  if (run.status !== 0) process.exit(run.status ?? 1)
  return JSON.parse(readFileSync(output, 'utf8'))
}

/** Onde o jogo encosta no limite muda tudo: o custo de transmitir pesa mais no processador. */
const PROFILES = [
  ['Jogo limitado pela placa de vídeo', ''],
  ['Jogo limitado pelo processador', 'steps=20&main=2&threads=15']
]
const data = measure(complete && !option('jogo') ? PROFILES[0][1] : undefined)
if (option('entrada')) {
  const { trace } = data.results[0]
  const begin = trace[0].at
  for (const [index, point] of trace.entries()) {
    const old = trace[index - 1]
    if (!old || index % 2) continue
    const cells = point.receivers.map((row) => {
      const before = trace[index - 2]?.receivers.find((item) => item.id === row.id)
      const span = (point.at - (trace[index - 2]?.at ?? point.at)) / 1000
      return before ? `${row.id} ${((row.decoded - before.decoded) / span).toFixed(0)}fps ${(((row.bytes - before.bytes) * 8) / span / 1e6).toFixed(1)}M ${row.jitterMs.toFixed(0)}ms trav=${row.frozenFor.toFixed(1)} pli=${row.pli}` : row.id
    })
    const share = point.share ? ` | grupo ${(point.share.bitrate / 1e6).toFixed(1)}M banda ${point.share.viewers.map((item) => `${item.id}:${(item.budget / 1e6).toFixed(1)}`).join(' ')}` : ''
    console.log(`${((point.at - begin) / 1000).toFixed(1)}s ${cells.join(' | ')}${share}`)
  }
  process.exit(0)
}
if (option('resistencia')) {
  const rows = data.results[0].samples.flatMap((sample) => sample.viewers.filter((viewer) => !viewer.novo).map((viewer) => ({ ...viewer, t: sample.t })))
  const fps = rows.map((row) => row.fps).sort((a, b) => a - b)
  const frozen = rows.reduce((sum, row) => sum + row.frozenFor, 0)
  console.log(`amostras ${rows.length} · fps mínimo ${fps[0]?.toFixed(1)} · mediana ${fps[Math.floor(fps.length / 2)]?.toFixed(1)} · travamentos ${rows.reduce((sum, row) => sum + row.freezes, 0)} (${frozen.toFixed(1)} s)`)
  console.log(`no encoder único no fim: ${data.results[0].final.share?.viewers.length ?? 0} de ${data.results[0].final.senders.length}`)
  process.exit(0)
}

const names = { base: 'Sem transmitir', captura: 'Só a captura, ninguém vendo', previa: 'Captura + prévia oculta da 1.11.0', antigo: 'Versão 1.11.0, um encoder por pessoa', atual: 'Um encoder por pessoa', unico: 'Encoder único' }
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1)

function tableOf(data) {
  const bases = data.results.filter((row) => row.mode === 'base').map((row) => row.game)
  const baseFps = mean(bases.map((row) => row.fps))
  const baseLow = mean(bases.map((row) => row.low))
  const drop = (value, base) => (bases.length ? `${value.toFixed(0)} (${(((value - base) / base) * 100).toFixed(1)}%)` : value.toFixed(0))
  const lines = data.results.map((row) => {
    const span = (row.after.at - row.before.at) / 1000
    const rate = (list, before, key) => list.map((item) => (item[key] - (before.find((old) => old.id === item.id)?.[key] ?? 0)) / span)
    const received = rate(row.after.receivers, row.before.receivers, 'frames')
    const sent = rate(row.after.senders, row.before.senders, 'bytes')
    const own = row.after.senders.filter((item) => !item.shared)
    const ms = row.after.share?.viewers.length ? row.after.share.encodeMs : mean(own.map((item) => {
      const before = row.before.senders.find((old) => old.id === item.id)
      return (1000 * (item.encodeTime - (before?.encodeTime ?? 0))) / Math.max(1, item.frames - (before?.frames ?? 0))
    }))
    const encoders = own.length + (row.after.share ? 1 : 0)
    const place = row.after.share ? 'GPU' : [...new Set(own.map((item) => (item.hardware ? 'GPU' : 'CPU')))].join('/')
    const engine = Object.entries(row.gpu).filter(([name]) => /codec|encode/i.test(name)).reduce((sum, [, value]) => sum + value, 0)
    const limited = [...new Set(own.map((item) => item.limited).filter((item) => item && item !== 'none'))].join(', ')
    return [
      names[row.mode], row.count || '–', drop(row.game.fps, baseFps), drop(row.game.low, baseLow),
      encoders ? `${encoders} ${place}` : '–', encoders ? ms.toFixed(1) : '–',
      `${row.cpu.transmissor.toFixed(2)} + ${row.cpu.gpu.toFixed(2)}`, `${engine}%`,
      received.length ? Math.min(...received).toFixed(0) : '–',
      sent.length ? `${((sent.reduce((sum, value) => sum + value, 0) * 8) / 1e6).toFixed(0)}` : '–', limited || '–'
    ]
  })
  const head = ['Modo', 'Pessoas', 'FPS do jogo', '1% piores', 'Encoders', 'ms/quadro', 'CPU (núcleos): app + processo GPU', 'Encoder da GPU', 'Menor fps recebido', 'Upload (Mbps)', 'Limitado por']
  return [head, head.map(() => '---'), ...lines].map((cells) => `| ${cells.join(' | ')} |`).join('\n')
}

const first = tableOf(data)
console.log(first)
if (complete && !option('jogo')) {
  const second = tableOf(measure(PROFILES[1][1]))
  console.log(second)
  writeFileSync(join(here, 'RESULTADOS.md'), `# Quanto a transmissão tira do jogo

Gerado por \`npm run bench -w desktop-app\` em ${new Date().toISOString().slice(0, 10)}.
${data.cpu.trim()} (${data.threads} threads) · ${data.gpu || 'GPU não identificada'} · Electron ${data.electron}

Um "jogo" WebGL sem limite de FPS roda em outro processo. O bench captura a janela dele e transmite em 1080p60, até 12 Mbps por pessoa, para espectadores na mesma máquina. Eles descartam a imagem antes de decodificar, então a queda é só de quem transmite. A referência é a média das medidas sem transmitir.

Com uma pessoa assistindo, o "encoder único" é o próprio encoder da conexão: a troca só acontece a partir de duas.

Cada linha é uma medida de 10 segundos, na ordem da tabela. O FPS do jogo costuma subir ao longo da execução, o que favorece quem é medido por último. Para comparar dois modos, repita-os alternados com \`--cenarios\`.

## ${PROFILES[0][0]}

${first}

## ${PROFILES[1][0]}

${second}
`)
}
