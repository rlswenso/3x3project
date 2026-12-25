// Exercise the local module worker and real model on blank generated frames.
// No camera, imported files, remote models or browser permission requests.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { serve } from '../server.js'

async function exercise() {
  const start = performance.now()
  const worker = new Worker('/src/offline/hands-worker.js', { type: 'module' })
  function next() {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Hand worker timeout')), 30000)
      worker.onmessage = ({ data }) => {
        clearTimeout(timeout)
        if (data.error) reject(new Error(data.error))
        else resolve(data)
      }
      worker.onerror = (event) => {
        clearTimeout(timeout)
        reject(new Error(event.message || 'Hand worker unavailable.'))
      }
    })
  }
  try {
    const { ready } = await next()
    if (!ready) throw new Error('Expected worker readiness before frames')
    const startup = performance.now() - start
    const width = 640,
      height = 360
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i = 3; i < data.length; i += 4) data[i] = 255
    let image = data
    const latencies = []
    for (const atMs of [100.25, 134.5, 167.75, 201, 235.5]) {
      const before = performance.now()
      const response = next()
      worker.postMessage({ data: image, width, height, atMs }, [image.buffer])
      if (image.byteLength) throw new Error('Frame was copied')
      const result = await response
      latencies.push(performance.now() - before)
      if (result.atMs !== atMs || result.hands.length) throw new Error('Unexpected result on blank frame')
      image = result.data
      if (
        !(image instanceof Uint8ClampedArray) ||
        image.length !== width * height * 4 ||
        image.some((v, i) => v !== (i % 4 === 3 ? 255 : 0))
      )
        throw new Error('Returned frame was changed')
    }
    const invalid = next()
    worker.postMessage({ data: image, width, height, atMs: 120 }, [image.buffer])
    const rejected = await invalid.then(
      () => '',
      (error) => error.message,
    )
    return { startup, latencies, rejected }
  } finally {
    worker.terminate()
  }
}

const server = serve(0)
let browser
try {
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage()
  const outside = [],
    assets = []
  let missing = false
  await page.context().route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin || request.method() !== 'GET') {
      outside.push(url.origin)
      return route.abort()
    }
    if (url.pathname.startsWith('/vendor/mediapipe/')) assets.push(url.pathname)
    if (missing && url.pathname.endsWith('hand_landmarker.task')) return route.fulfill({ status: 404 })
    return route.continue()
  })
  await page.goto(origin)
  const report = await page.evaluate(exercise)
  assert.match(report.rejected, /increasing timestamps/)
  const warmed = await page.evaluate(async () => {
    const { HandFrames } = await import('/src/offline/hands.js')
    const sleep = () => new Promise((resolve) => setTimeout(resolve, 10))
    const model = HandFrames.warm()
    while (!model.closed && !model.ready) await sleep()
    let result
    const frames = HandFrames.connect(
      (data, w, h, t, hands) => {
        result = { bytes: data.length, hands: hands.length, t }
      },
      () => {
        result = { failed: true }
      },
      model,
    )
    try {
      while (!frames.ready && !frames.closed) await sleep()
      const at = performance.now()
      frames.send(new Uint8ClampedArray(640 * 360 * 4), 640, 360, at)
      while (frames.pending) await sleep()
      return { stats: frames.stats, timestamp: at, result }
    } finally {
      frames.close()
    }
  })
  assert.deepEqual(warmed.result, { bytes: 640 * 360 * 4, hands: 0, t: warmed.timestamp })
  assert.equal(warmed.stats.received, 1)
  console.log('Hand detector after warmup', warmed.stats)
  missing = true
  await assert.rejects(page.evaluate(exercise), /Failed to fetch model/)
  assert.deepEqual(outside, [])
  assert.ok(assets.some((name) => name.endsWith('.wasm')))
  assert.ok(assets.some((name) => name.endsWith('.task')))
  console.log('Chrome', browser.version(), 'blank generated frames only', report)
} finally {
  await browser?.close()
  server.close()
}
