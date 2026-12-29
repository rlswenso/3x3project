// One synthetic WebM in an isolated Chrome profile. No camera, user files,
// remote debugging port or external origin. Chrome exits after dumping the DOM.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromeCase } from './chrome-input.mjs'
import { readLog } from '../src/offline/record.js'
import { score, scoreEnding } from './score.mjs'

const id = process.argv[2]
const { clip, input, warmup, finalHold, weak } = chromeCase(id)
if (process.argv[3] !== undefined) {
  assert.equal(process.argv[3], '--profile')
  input.options.profileSearch = true
}
const { times, endMs } = clip
assert.ok(times.length <= 450)
const root = new URL('../', import.meta.url)
const modules = /^\/(?:vendor\/mediabunny|bench\/chrome-page|src\/(?:[a-z-]+\/)*[a-z-]+)\.js$/
const page = `<!doctype html><title>pending</title>
  <img src="/wait" alt=""><script type="module" src="/bench/chrome-page.js"></script>`
let next = 0
let hold
let renderMs = 0
const server = createServer(async ({ method, headers, url }, res) => {
  const reply = (type, data) => {
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Permissions-Policy': 'camera=(), microphone=()',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self'; frame-ancestors 'none'",
    })
    res.end(data)
  }
  try {
    if (method !== 'GET' || headers.host !== host) return res.writeHead(403).end()
    if (url === '/') return reply('text/html', page)
    if (url === '/input') return reply('application/json', JSON.stringify(input))
    // Keep page load pending until the asynchronous workers have finished.
    if (url === '/wait' && !hold) {
      hold = res
      return
    }
    if (url === '/ready') {
      hold?.writeHead(204).end()
      return res.writeHead(204).end()
    }
    if (url === '/picture/' + next && next < times.length) {
      const start = performance.now()
      const pixels = clip.render(next++)
      renderMs += performance.now() - start
      return reply(
        'application/octet-stream',
        Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength),
      )
    }
    if (modules.test(url)) return reply('text/javascript', await readFile(new URL(url.slice(1), root)))
  } catch (error) {
    console.error(error.message)
  }
  if (!res.headersSent) res.writeHead(404)
  res.end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const host = '127.0.0.1:' + server.address().port
const profile = await mkdtemp(join(tmpdir(), 'cube-chrome-'))
// The longer 60 fps pair doubles the frame count and can exhaust all
// three search stages. Give both members the same budget per frame. The
// weak-seam cases run one serial pair of searches on larger pictures.
const timeoutMs = weak ? 280000 : finalHold ? 180000 * (clip.fps / 30) : 180000
const deadline = setTimeout(() => hold?.writeHead(408).end(), timeoutMs)
try {
  const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const child = spawn(chrome, [
    '--headless',
    '--dump-dom',
    '--disable-background-networking',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + profile,
    'http://' + host + '/',
  ])
  let html = ''
  child.stdout.setEncoding('utf8').on('data', (data) => (html += data))
  child.stderr.pipe(process.stderr)
  const [code] = await once(child, 'close')
  assert.equal(code, 0)
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1]
  assert.ok(title && title !== 'pending', 'Chrome did not finish the diagnostic')
  const { log, error, ...metrics } = JSON.parse(decodeURIComponent(title))
  if (error) throw Error(error)
  assert.equal(metrics.decoded, times.length)
  const checked = readLog(log)
  const result = finalHold ? scoreEnding(checked, clip, metrics.suggested) : score(checked, clip)
  console.log(JSON.stringify({ id, renderMs, ...metrics, score: result }))
  if (
    log.elapsedMs !== Math.round(endMs) ||
    !result.safe ||
    (warmup && !result.exact) ||
    (finalHold && !result.endingPass)
  )
    process.exitCode = 1
} finally {
  clearTimeout(deadline)
  server.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 2 })
}
