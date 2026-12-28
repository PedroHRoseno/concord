/** Processo principal do bench. O mesmo arquivo abre o "jogo" (`--papel=jogo`) ou o transmissor. */
const { app, BrowserWindow, desktopCapturer, session } = require('electron')
const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

const arg = (name, fallback = '') => {
  const found = process.argv.find((item) => item.startsWith(`--${name}=`))
  return found ? found.slice(name.length + 3) : fallback
}
const role = arg('papel', 'host')
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = '1'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
app.setPath('userData', path.join(os.tmpdir(), `concord-bench-${role}`))
app.commandLine.appendSwitch('ignore-gpu-blocklist')

if (role === 'jogo') {
  app.commandLine.appendSwitch('disable-frame-rate-limit')
  app.commandLine.appendSwitch('disable-gpu-vsync')
  app.whenReady().then(() => {
    const win = new BrowserWindow({
      width: 1920, height: 1080, useContentSize: true, frame: false, show: false, title: 'Concord Bench Game',
      webPreferences: { backgroundThrottling: false }
    })
    win.loadURL(arg('url')).then(() => win.showInactive())
    // Se o transmissor sumir, o jogo não fica aberto sozinho.
    setInterval(() => http.get(new URL('/vivo', arg('url')), (res) => res.resume()).on('error', () => app.exit(0)), 2000)
  })
} else {
  // As mesmas opções de `src/main/index.ts`.
  app.commandLine.appendSwitch('enable-gpu-rasterization')
  app.commandLine.appendSwitch('enable-zero-copy')
  app.commandLine.appendSwitch('enable-features', 'MediaFoundationD3D11VideoCapture,D3D11VideoDecoder,VaapiVideoDecoder,VaapiVideoEncoder,VaapiIgnoreDriverChecks')
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
  app.whenReady().then(() => host().catch((error) => {
    console.error(error)
    app.exit(1)
  }))
}

async function host() {
  const root = arg('paginas')
  let handNext = null
  let handResult = null
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/vivo') return void res.end('ok')
    if (url.pathname === '/game/next') {
      const timer = setTimeout(() => { handNext = null; res.end('{}') }, 20000)
      handNext = (measure) => { clearTimeout(timer); handNext = null; res.end(JSON.stringify({ measure })) }
      return
    }
    if (url.pathname === '/game/result') {
      let body = ''
      req.on('data', (part) => { body += part })
      req.on('end', () => { res.end('ok'); handResult?.(JSON.parse(body)) })
      return
    }
    const file = path.join(root, path.normalize(url.pathname))
    if (!file.startsWith(root) || !fs.existsSync(file)) { res.statusCode = 404; return void res.end() }
    const type = { '.html': 'text/html', '.js': 'text/javascript' }[path.extname(file)] || 'application/octet-stream'
    res.setHeader('content-type', type)
    fs.createReadStream(file).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`

  const game = spawn(process.execPath, [__filename, '--papel=jogo', `--url=${origin}/game.html?${arg('jogo')}`], { stdio: 'ignore' })
  const finish = (code) => { game.kill(); server.close(); app.exit(code) }
  setTimeout(() => { console.error('Tempo esgotado.'); finish(1) }, Number(arg('limite', '900')) * 1000)

  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    // Minimizada ou em outra área de trabalho, a janela do jogo sai da lista até voltar.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })
      const source = sources.find((item) => item.name === 'Concord Bench Game')
      if (source) return callback({ video: source })
      if (attempt === 0) console.error('Esperando a janela "Concord Bench Game" ficar visível.')
      await sleep(500)
    }
    console.error('A janela "Concord Bench Game" não voltou: deixe-a aberta e visível durante a medida.')
    finish(1)
  })
  const open = async (page, blink) => {
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, enableBlinkFeatures: blink } })
    win.webContents.on('console-message', (event) => { if (process.env.BENCH_LOG || (event.level !== 'info' && !event.message.includes('Security Warning'))) console.error(`[${page}] ${event.message}`) })
    await win.loadURL(`${origin}/${page}`)
    return win
  }
  const viewers = await open('viewers.html')
  const page = await open('host.html', 'RTCEncodedSource,RTCEncodedVideoFrameConstructor')
  const call = (code) => page.webContents.executeJavaScript(`bench.${code}`, true)
  await sleep(3000)

  const measureGame = (ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('O jogo não respondeu.')), ms + 15000)
    handResult = (result) => { clearTimeout(timer); resolve(result) }
    const ask = () => (handNext ? handNext(ms) : setTimeout(ask, 50))
    ask()
  })
  const cpu = () => {
    const pid = page.webContents.getOSProcessId()
    const total = { transmissor: 0, gpu: 0 }
    for (const metric of app.getAppMetrics()) {
      if (metric.pid === pid) total.transmissor += metric.cpu.cumulativeCPUUsage || 0
      if (metric.type === 'GPU') total.gpu += metric.cpu.cumulativeCPUUsage || 0
    }
    return { at: Date.now(), ...total }
  }
  const gpuEngines = () => new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve({})
    const script = 'Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object { $_.UtilizationPercentage -gt 0 } | ForEach-Object { "$($_.Name)|$($_.UtilizationPercentage)" }'
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15000 }, (_error, stdout) => {
      const totals = {}
      for (const line of String(stdout).split(/\r?\n/)) {
        const match = /^pid_(\d+).*engtype_(.*)\|(\d+)$/.exec(line.trim())
        if (!match) continue
        const key = Number(match[1]) === game.pid ? `jogo:${match[2]}` : match[2]
        totals[key] = (totals[key] || 0) + Number(match[3])
      }
      resolve(totals)
    })
  })

  const warm = Number(arg('aquecimento', '10000'))
  const window_ = Number(arg('medida', '10000'))
  const results = []
  try {
    if (arg('entrada')) results.push(await entrance(call, arg('entrada')))
    else if (arg('resistencia')) results.push(await endurance(call, Number(arg('resistencia')), arg('modo', 'unico')))
    else for (const scenario of arg('cenarios').split(',')) {
      const [mode, count] = scenario.split(':')
      const drop = arg('decodificar') !== '1'
      if (mode !== 'base') {
        await call(`capture(${mode === 'previa'})`)
        for (let index = 0; index < Number(count); index += 1) await call(`add('${mode}', ${drop})`)
      }
      await sleep(mode === 'base' ? 1500 : warm)
      const before = await call('snapshot()')
      const cpuBefore = cpu()
      const fps = await measureGame(window_)
      const cpuAfter = cpu()
      const after = await call('snapshot()')
      const gpu = await gpuEngines()
      const seconds = (cpuAfter.at - cpuBefore.at) / 1000
      results.push({
        mode, count: Number(count || 0), game: fps, gpu, before, after,
        cpu: { transmissor: (cpuAfter.transmissor - cpuBefore.transmissor) / seconds, gpu: (cpuAfter.gpu - cpuBefore.gpu) / seconds }
      })
      console.error(`${scenario}: ${fps.fps.toFixed(0)} fps, 1% ${fps.low.toFixed(0)}`)
      await call('stop()')
      await sleep(700)
    }
    fs.writeFileSync(arg('saida'), JSON.stringify({ cpu: os.cpus()[0].model, threads: os.cpus().length, gpu: await app.getGPUInfo('complete').then((info) => info.auxAttributes?.glRenderer || '').catch(() => ''), electron: process.versions.electron, results }, null, 2))
    finish(0)
  } catch (error) {
    console.error(error)
    finish(1)
  }
  void viewers
}

/** Duas pessoas assistindo, e o que acontece com todos quando a terceira entra. */
async function entrance(call, mode) {
  await call('capture()')
  await call(`add('${mode}', false)`)
  await call(`add('${mode}', false)`)
  await sleep(12000)
  await call(`add('${mode}', false)`)
  const trace = []
  for (let index = 0; index < 32; index += 1) {
    trace.push(await call('snapshot()'))
    await sleep(250)
  }
  await call('stop()')
  return { mode: 'entrada', trace }
}

/** Três espectadores com decodificação real; um sai e outro entra a cada poucos segundos. */
async function endurance(call, seconds, mode) {
  await call('capture()')
  const ids = []
  for (let index = 0; index < 3; index += 1) ids.push(await call(`add('${mode}', false)`))
  await sleep(6000)
  const end = Date.now() + seconds * 1000
  const samples = []
  let previous = await call('snapshot()')
  let turn = 0
  while (Date.now() < end) {
    await sleep(5000)
    const now = await call('snapshot()')
    const span = (now.at - previous.at) / 1000
    samples.push({
      t: Math.round(now.at / 1000), bitrate: now.share?.bitrate, shared: now.senders.filter((item) => item.shared).map((item) => item.id),
      viewers: now.receivers.map((row) => {
        const old = previous.receivers.find((item) => item.id === row.id)
        return { id: row.id, novo: !old, fps: old ? (row.decoded - old.decoded) / span : null, freezes: row.freezes - (old?.freezes || 0), frozenFor: row.frozenFor - (old?.frozenFor || 0), jitterMs: row.jitterMs, avSyncMs: row.avSyncMs }
      })
    })
    turn += 1
    if (turn % 3 === 0) {
      await call(`remove('${ids.shift()}')`)
      await sleep(1000)
      ids.push(await call(`add('${mode}', false)`))
      now.receivers = (await call('snapshot()')).receivers
      now.at = await call('snapshot()').then((item) => item.at)
    }
    if (turn % 7 === 0) await call('capture()')
    previous = turn % 3 === 0 || turn % 7 === 0 ? await call('snapshot()') : now
  }
  const final = await call('snapshot()')
  await call('stop()')
  return { mode: 'resistencia', seconds, samples, final }
}
