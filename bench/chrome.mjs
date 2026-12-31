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
import { score, scoreEnding, scoreSequence } from './score.mjs'

const id = process.argv[2]
const { clip, input, warmup, finalHold, sequence, maxFrames, ...limit } = chromeCase(id)
if (process.argv[3] !== undefined) {
  assert.equal(process.argv[3], '--profile')
  input.options.profileSearch = true
}
const { times, endMs } = clip
assert.ok(times.length <= maxFrames)
// Tests shorten the time limit with BENCH_LIMIT_MS. Nothing can raise it.
const override = process.env.BENCH_LIMIT_MS
let { timeoutMs } = limit
if (override) {
  const cap = override.trim() ? Number(override) : NaN
  if (!Number.isFinite(cap) || cap < 0)
    throw Error(
      'BENCH_LIMIT_MS must be a non-negative number of milliseconds, not ' + JSON.stringify(override),
    )
  timeoutMs = Math.min(timeoutMs, cap)
}
const root = new URL('../', import.meta.url)
const modules = /^\/(?:vendor\/mediabunny|bench\/chrome-page|src\/(?:[a-z-]+\/)*[a-z-]+)\.js$/
const page = `<!doctype html><title>pending</title>
  <img src="/wait" alt=""><script type="module" src="/bench/chrome-page.js"></script>`
let next = 0
let hold
// Answer the pending page load once. A later one gets a new `hold`.
const release = (status, headers) => {
  hold?.writeHead(status, headers).end()
  hold = undefined
}
let finished = false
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
    if (url === '/clock')
      return reply('application/json', JSON.stringify({ elapsedMs: performance.now() - startedAt }))
    if (url === '/input') return reply('application/json', JSON.stringify(input))
    // Keep page load pending until the asynchronous workers have finished.
    if (url === '/wait' && finished) return res.writeHead(204).end()
    if (url === '/wait' && !hold) {
      hold = res
      return
    }
    if (url === '/ready') {
      finished = true
      release(204)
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
let child
let html = ''
let stopping
// Only the child started below, even if it hangs or a helper keeps its pipes.
const stop = () => {
  child?.kill('SIGKILL')
  child?.stdout.destroy()
  child?.stderr.destroy()
}
// Monotonic, so a change of the system clock cannot move the limit.
const startedAt = performance.now()
let expired = false
const deadline = setTimeout(() => {
  // A page that is about to be printed gets a moment. It holds the finished
  // result, or how far each search got. Otherwise there is nothing to wait for.
  const printing = finished ? !html.includes('</title>') : !!hold
  expired = !finished
  finished = true
  release(408)
  stopping = setTimeout(stop, printing ? 5000 : 0)
}, timeoutMs)
// Chrome gives up on a request without an answer after about five minutes.
// Have a longer case ask again before that, up to its own deadline.
const renew = setInterval(() => {
  if (!sequence || finished || !hold) return
  release(302, { Location: '/wait', 'Cache-Control': 'no-store' })
}, 120000)
try {
  const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  child = spawn(chrome, [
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
  child.stdout.setEncoding('utf8').on('data', (data) => (html += data))
  child.stderr.pipe(process.stderr)
  const [code] = await once(child, 'close')
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1]
  const shown = title && title !== 'pending' ? JSON.parse(decodeURIComponent(title)) : { pending: true }
  const { log, error, pending, finishedMs, ...metrics } = shown
  // The page sets its final title just before it calls /ready. If the limit
  // falls between the two, the result is complete and counts. A page still
  // working at the limit can also print a result, but later. That is a timeout.
  const timedOut = Number.isFinite(finishedMs) ? finishedMs > timeoutMs : expired
  // Chrome sometimes hangs while closing, after it has printed the page. A
  // longer case keeps that measurement and reports the exit code beside it,
  // or null if the driver had to stop Chrome.
  if (!sequence) {
    assert.ok(!timedOut, `Timed out after ${timeoutMs} ms without a result`)
    assert.equal(code, 0, `Chrome did not close cleanly, exit code ${code}`)
  }
  if (sequence) {
    const result = scoreSequence(log ? readLog(log) : null, clip, { ...shown, timedOut })
    console.log(
      JSON.stringify({
        id,
        chromeExit: code,
        expired,
        frames: times.length,
        renderMs,
        error,
        ...metrics,
        score: result,
      }),
    )
    // An honest gap is neither a pass nor a failure. Give it its own code.
    process.exitCode = { failed: 1, unresolved: 2 }[result.outcome] ?? 0
  } else {
    assert.ok(!pending, 'Chrome did not finish the diagnostic')
    if (error) throw Error(error)
    assert.equal(metrics.decoded, times.length)
    const checked = readLog(log)
    const result = finalHold ? scoreEnding(checked, clip, metrics.suggested) : score(checked, clip)
    console.log(JSON.stringify({ id, expired, renderMs, ...metrics, score: result }))
    if (
      log.elapsedMs !== Math.round(endMs) ||
      !result.safe ||
      (warmup && !result.exact) ||
      (finalHold && !result.endingPass)
    )
      process.exitCode = 1
  }
} finally {
  clearTimeout(deadline)
  clearTimeout(stopping)
  clearInterval(renew)
  server.close()
  server.closeAllConnections()
  await rm(profile, { recursive: true, force: true, maxRetries: 2 })
}
