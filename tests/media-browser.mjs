// Generated media only. Exercise the real Chrome recorder, file demuxer,
// WebCodecs and worker with no camera permission or file output.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { serve } from '../server.js'

const sequence = []
let timestamp = 1234000
for (let i = 0; i < 24; i++) {
  const duration = i === 11 ? 500000 : [33333, 16667, 8333][i % 3]
  sequence.push({ id: i === 6 ? 5 : i, timestamp, duration })
  timestamp += duration
}

async function generate({ format, codec, rotation, sequence }) {
  const {
    WebMOutputFormat,
    Mp4OutputFormat,
    MovOutputFormat,
    Output,
    BufferTarget,
    VideoSampleSource,
    VideoSample,
  } = await import('/vendor/mediabunny.js')
  const Format = { webm: WebMOutputFormat, mp4: Mp4OutputFormat, mov: MovOutputFormat }[format]
  const output = new Output({ format: new Format(), target: new BufferTarget() })
  const source = new VideoSampleSource({ codec, bitrate: 1000000 })
  output.addVideoTrack(source, { rotation })
  await output.start()
  const picture = new OffscreenCanvas(320, 180)
  const ctx = picture.getContext('2d')
  for (const { id, timestamp, duration } of sequence) {
    ctx.fillStyle = 'black'
    ctx.fillRect(0, 0, 320, 180)
    ctx.fillStyle = 'white'
    for (let bit = 0; bit < 5; bit++) if (id & (1 << bit)) ctx.fillRect(48 * bit, 0, 48, 48)
    const sample = new VideoSample(picture, { timestamp: timestamp / 1e6, duration: duration / 1e6 })
    try {
      await source.add(sample)
    } finally {
      sample.close()
    }
  }
  await output.finalize()
  window.clip = new Blob([output.target.buffer])
}

function worker() {
  self.onmessage = async ({ data: { blob, startMs } }) => {
    try {
      const { inspect, decode } = await import('/src/offline/media.js')
      const info = await inspect(blob)
      const ctx = new OffscreenCanvas(info.width, info.height).getContext('2d', {
        willReadFrequently: true,
      })
      const rows = []
      let borrowed
      const stats = await decode(
        blob,
        async (frame, pts, duration) => {
          if (borrowed?.codedWidth) throw new Error('Previous frame still open')
          borrowed = frame
          await Promise.resolve()
          if (frame.displayWidth !== info.width || frame.displayHeight !== info.height)
            throw new Error('Display orientation mismatch')
          ctx.drawImage(frame, 0, 0)
          let id = 0
          for (let bit = 0; bit < 5; bit++) {
            const p = bit * 48 + 24
            const [x, y] = info.rotation === 90 ? [156, p] : [p, 24]
            if (ctx.getImageData(x, y, 1, 1).data[0] > 128) id |= 1 << bit
          }
          rows.push({ id, pts, duration })
        },
        startMs,
      )
      if (borrowed?.codedWidth) throw new Error('Final frame still open')
      self.postMessage({ info, rows, stats })
    } catch (error) {
      self.postMessage({ error: error.stack })
    }
  }
}

async function replay(startMs) {
  const worker = new Worker('/media-test-worker.js', { type: 'module' })
  let timeout
  try {
    return await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Worker timeout')), 15000)
      worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data))
      worker.onerror = (event) => reject(new Error(event.message))
      worker.postMessage({ blob: window.clip, startMs })
    })
  } finally {
    clearTimeout(timeout)
    worker.terminate()
  }
}

// Variable cadence with larger gaps before and within the selected interval.
// The decoder must preserve the original clip clock across its seek.
async function checkSeek(page, format, codec, rotation, epoch = 0) {
  let timestamp = epoch
  const sequence = Array.from({ length: 128 }, (_, i) => {
    const duration = i === 24 ? 950000 : i === 109 ? 310000 : [83333, 121000, 55000][i % 3]
    const picture = { id: i % 32, timestamp, duration }
    timestamp += duration
    return picture
  })
  await page.evaluate(generate, { format, codec, rotation, sequence })
  const full = await page.evaluate(replay)
  const startMs = 9675.5
  const { rows, stats } = await page.evaluate(replay, startMs)
  assert.equal(full.stats.decodedFromMs, 0)
  assert.equal(full.stats.frames, sequence.length)
  assert.ok(Math.abs(full.stats.maxGapMs - 950) <= 1)
  if (epoch) {
    assert.ok(full.stats.firstPtsMs > 0)
    assert.deepEqual(rows, full.rows)
    assert.deepEqual(stats, full.stats)
    return
  }
  const first = full.rows.findLastIndex(({ pts }) => pts <= startMs - 1000)
  assert.ok(first > 0)
  assert.deepEqual(rows, full.rows.slice(first))
  assert.equal(stats.decodedFromMs, rows[0].pts)
  assert.equal(stats.frames, rows.length)
  for (const name of ['firstPtsMs', 'durationMs', 'lastMs', 'rotation'])
    assert.equal(stats[name], full.stats[name])
  assert.ok(Math.abs(stats.maxGapMs - 310) <= 1)
  const span = rows.at(-1).pts - rows[0].pts
  assert.equal(stats.fps, ((rows.length - 1) * 1000) / span)
  console.log(format, 'seek from', stats.decodedFromMs, 'ms, matched frames', rows.length)
  if (format === 'webm') assert.deepEqual(await page.evaluate(replay, 8000), full)
}

async function seekFailures() {
  const { decode } = await import('/src/offline/media.js')
  const { VideoSampleSink } = await import('/vendor/mediabunny.js')
  const original = VideoSampleSink.prototype.samples
  const fallback = []
  try {
    for (const mode of ['missing', 'late', 'error']) {
      VideoSampleSink.prototype.samples = function (from) {
        if (!(from > 0)) return original.call(this)
        if (mode === 'error') throw new Error('Seek failed')
        if (mode === 'missing') return []
        return original.call(this, from + 0.5)
      }
      const times = []
      const stats = await decode(window.clip, (_, pts) => times.push(pts), 9500)
      fallback.push([stats.decodedFromMs, times[0], times.length])
    }
  } finally {
    VideoSampleSink.prototype.samples = original
  }
  let calls = 0,
    frame
  const message = await decode(
    window.clip,
    (sample) => {
      calls++
      frame = sample
      throw new Error('Analysis cancelled during seek')
    },
    9500,
  ).catch((error) => error.message)
  return { fallback, calls, message, closed: frame?.codedWidth === 0 }
}

// Mutate just the rate field of the final edit in our generated MOV.
async function invalidMedia() {
  const { inspect, decode } = await import('/src/offline/media.js')
  const clip = window.clip
  const changed = await clip.arrayBuffer()
  const data = new DataView(changed)
  const box = new TextDecoder('latin1').decode(changed).indexOf('elst') - 4
  if (box < 0) throw new Error('Missing test edit list')
  data.setUint32(box + data.getUint32(box) - 4, 0x8000)
  const messages = []
  for (const file of [new Blob(), new Blob(['#EXTM3U']), clip.slice(0, 32), new Blob([changed])]) {
    try {
      await inspect(file)
      messages.push(null)
    } catch (error) {
      messages.push(error.message)
    }
  }
  let held
  try {
    await decode(clip, (frame) => {
      held = frame
      throw new Error('Analysis cancelled')
    })
  } catch (error) {
    messages.push(error.message)
  }
  return { messages, closed: held?.codedWidth === 0 }
}

// Drive recorder events independently of real-time scheduling. These faults
// are explicit simulations; record() below uses Chrome's actual encoder.
async function faults() {
  const { Capture } = await import('/src/offline/media.js')
  const native = window.MediaRecorder
  const stream = document.createElement('canvas').captureStream()
  const issues = []
  const make = () => new Capture(stream, (e) => issues.push(e.message))
  let recorder
  window.MediaRecorder = class {
    static isTypeSupported() {
      return true
    }
    constructor(input) {
      if (
        input === stream ||
        input.getTracks().length !== 1 ||
        input.getVideoTracks()[0] !== stream.getVideoTracks()[0]
      )
        throw new Error('Recorder must borrow exactly the original video track.')
      recorder = this
    }
    start() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
    }
  }
  try {
    const normal = make()
    let ready = false
    const startup = normal.start().then(() => {
      ready = true
    })
    await new Promise((r) => setTimeout(r, 20))
    if (ready) throw new Error('Armed before start event')
    recorder.onstart(new Event('start'))
    await startup
    recorder.ondataavailable({ data: new Blob(['first']) })
    const finish = normal.stop()
    recorder.ondataavailable({ data: new Blob(['last']) })
    recorder.onstop()
    const text = await (await finish).text()
    const pending = make()
    const beforeStart = pending.start()
    pending.discard()
    const aborted = await beforeStart.catch((e) => e.name)
    const interrupted = make()
    const started = interrupted.start()
    recorder.onstart(new Event('start'))
    await started
    const beforeStop = interrupted.stop()
    interrupted.discard()
    interrupted.discard()
    const discarded = await beforeStop.catch((e) => e.name)
    for (const trigger of [
      () => recorder.ondataavailable({ data: { size: 512 * 1024 * 1024 + 1 } }),
      () => recorder.onstop(),
      () => recorder.onerror({ error: new DOMException('Unexpected abort', 'AbortError') }),
    ]) {
      const capture = make()
      const live = capture.start()
      recorder.onstart(new Event('start'))
      await live
      recorder.ondataavailable({ data: new Blob(['lead-in']) })
      trigger()
      if (recorder.state !== 'inactive' || capture.bytes || recorder.ondataavailable)
        throw new Error('Recorder resources leaked')
    }
    return { text, aborted, discarded, issues, active: stream.active }
  } finally {
    window.MediaRecorder = native
    stream.getTracks().forEach((track) => track.stop())
  }
}

async function record() {
  const { Capture } = await import('/src/offline/media.js')
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 180
  const ctx = canvas.getContext('2d')
  const stream = canvas.captureStream(30)
  const drawn = []
  const recorder = new Capture(stream)
  const timer = setInterval(() => {
    const id = drawn.length
    drawn.push(performance.now())
    ctx.fillStyle = 'black'
    ctx.fillRect(0, 0, 320, 180)
    ctx.fillStyle = 'white'
    for (let bit = 0; bit < 5; bit++) if (id & (1 << bit)) ctx.fillRect(48 * bit, 0, 48, 48)
  }, 50)
  try {
    const requested = performance.now()
    const epoch = await recorder.start()
    await new Promise((r) => setTimeout(r, 1100))
    window.clip = await recorder.stop()
    return {
      requested,
      epoch,
      drawn,
      bytes: window.clip.size,
      type: window.clip.type,
      active: stream.active,
      retained: recorder.bytes,
    }
  } finally {
    clearInterval(timer)
    stream.getTracks().forEach((track) => track.stop())
  }
}

const server = serve(0)
await once(server, 'listening')
const root = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (!url.startsWith(root + '/')) {
      errors.push('Unexpected network request')
      return route.abort()
    }
    if (url === root + '/media-test-worker.js')
      return route.fulfill({ contentType: 'text/javascript', body: '(' + worker.toString() + ')()' })
    return route.continue()
  })
  await page.goto(root + '/style.css')
  console.log('Chrome', browser.version(), 'synthetic 320×180 video')
  for (const [format, codec, rotation] of [
    ['webm', 'vp8', 0],
    ['mp4', 'avc', 0],
    ['mov', 'hevc', 90],
  ]) {
    await page.evaluate(generate, { format, codec, rotation, sequence })
    const { stats, info, rows } = await page.evaluate(replay)
    assert.equal(info.rotation, rotation)
    assert.equal(stats.frames, sequence.length)
    assert.equal(stats.duplicatePts, 0)
    assert.ok(Math.abs(stats.firstPtsMs - 1234) <= 1)
    assert.deepEqual(
      rows.map((r) => r.id),
      sequence.map((r) => r.id),
    )
    const errors = rows.map((r, i) =>
      Math.abs(r.pts - (sequence[i].timestamp - sequence[0].timestamp) / 1000),
    )
    console.log(format, codec, rotation, stats, 'max PTS difference (ms)', Math.max(...errors))
    assert.ok(rows.every((r) => Math.abs(r.duration - info.durationMs) <= 1))
    assert.ok(Math.max(...errors) <= 1)
    assert.ok(Math.abs(stats.maxGapMs - 500) <= 1)
  }
  const { messages, closed } = await page.evaluate(invalidMedia)
  assert.ok(messages.every(Boolean), 'Unsupported media accepted')
  assert.match(messages[3], /Unsupported video edits/)
  assert.equal(messages[4], 'Analysis cancelled')
  assert.equal(closed, true)
  await checkSeek(page, 'webm', 'vp8', 0, 1234000)
  await checkSeek(page, 'mov', 'hevc', 90)
  await checkSeek(page, 'mp4', 'avc', 0)
  await checkSeek(page, 'webm', 'vp8', 0)
  const seek = await page.evaluate(seekFailures)
  assert.deepEqual(seek.fallback, Array(3).fill([0, 0, 128]))
  assert.equal(seek.calls, 1)
  assert.equal(seek.closed, true)
  assert.equal(seek.message, 'Analysis cancelled during seek')
  const simulated = await page.evaluate(faults)
  assert.equal(simulated.text, 'firstlast')
  assert.equal(simulated.aborted, 'AbortError')
  assert.equal(simulated.discarded, 'AbortError')
  assert.equal(simulated.active, true)
  assert.equal(simulated.issues.length, 3)
  assert.match(simulated.issues[0], /512 MiB/)
  assert.match(simulated.issues[1], /ended unexpectedly/)
  assert.equal(simulated.issues[2], 'Unexpected abort')
  const capture = await page.evaluate(record)
  const { stats, rows } = await page.evaluate(replay)
  const offsets = rows.map(({ id, pts }) => capture.drawn[id] - capture.epoch - pts)
  console.log(
    capture.type,
    capture.bytes,
    stats,
    'startup (ms)',
    capture.epoch - capture.requested,
    'paint minus predicted (ms)',
    Math.min(...offsets),
    Math.max(...offsets),
  )
  assert.ok(capture.active)
  assert.equal(capture.retained, 0)
  assert.ok(stats.frames >= 10)
  assert.ok(stats.lastMs > 900, 'Final partial chunk missing')
  assert.ok(
    rows.some((row) => row.id >= 19),
    'Missing late picture',
  )
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  server.close()
}
