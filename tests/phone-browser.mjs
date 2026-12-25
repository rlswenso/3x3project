// Independent generated clips only. Feed the production analysis worker
// HEVC MOV and H.264 MP4 at known timestamps, never a device recording.
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { SOLVED, turn } from '../src/cube.js'
import { serve } from '../server.js'
import { readLog } from '../src/offline/record.js'

const fixture = (await readFile(new URL('fixtures/free-fixture.js', import.meta.url), 'utf8')).replace(
  'export function',
  'function',
)
const state = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const states = [state, turn(state, 'L2'), turn(turn(state, 'L2'), "F'")]
const server = serve(0)
await once(server, 'listening')
const root = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  const external = []
  page.on('request', (r) => {
    if (!r.url().startsWith(root + '/') && !r.url().startsWith('blob:' + root)) external.push(r.url())
  })
  await page.addInitScript({ content: `(()=>{${fixture};window.renderFree=renderFree})()` })
  await page.goto(root)
  const cases =
    process.env.SMALL_CUBES === '1'
      ? Array.from({ length: 22 }, (_, i) => ['avc', 30, 30 + i, false])
      : [
          ['hevc', 60, 114, false],
          ['avc', 30, 102, false],
          ['avc', 30, 35, false],
          ['avc', 30, 42, false],
          ['hevc', 60, 114, true],
        ]
  for (const [codec, fps, size, missing] of cases) {
    const result = await page.evaluate(
      async ({ codec, fps, size, missing, states }) => {
        const { MovOutputFormat, Mp4OutputFormat, Output, BufferTarget, VideoSampleSource, VideoSample } =
          await import('/vendor/mediabunny.js')
        const output = new Output({
          target: new BufferTarget(),
          format: codec === 'hevc' ? new MovOutputFormat() : new Mp4OutputFormat(),
        })
        const source = new VideoSampleSource({ codec, bitrate: 12000000 })
        output.addVideoTrack(source)
        await output.start()
        const canvas = new OffscreenCanvas(1280, 720)
        const ctx = canvas.getContext('2d', { alpha: false })
        const multiple = fps / 30
        for (let i = 0; i <= 24 * multiple; i++) {
          const n = i / multiple
          if (missing && n >= 12 && n < 17) continue
          const index = n <= 10 ? 0 : n <= 16 ? 1 : 2
          const active = n > 4 && n <= 16
          const action = active ? (index ? 'F' : 'L') : ''
          const degrees = active ? ((index ? -90 : 180) * (n - (index ? 10 : 4))) / 6 : 0
          const pixels = window.renderFree(states[index], {
            width: 1280,
            height: 720,
            size: size * 2,
            x: 600 + Math.sin(n / 8) * 20,
            y: 370 + Math.sin(n / 4) * 12,
            yaw: 27.75,
            pitch: 15,
            roll: 18,
            seam: 0.016,
            action,
            degrees,
          })
          ctx.putImageData(new ImageData(pixels, 1280, 720), 0, 0)
          const sample = new VideoSample(canvas, { timestamp: 1.25 + i / fps, duration: 1 / fps })
          try {
            await source.add(sample)
          } finally {
            sample.close()
          }
        }
        await output.finalize()
        const blob = new Blob([output.target.buffer])
        const worker = new Worker('/src/offline/worker.js', { type: 'module' })
        try {
          return await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => {
              if (data.progress != null) return
              if (data.error) reject(Error(data.error))
              else resolve(data)
            }
            worker.onerror = (e) => reject(Error(e.message))
            worker.postMessage({
              blob,
              options: { initialState: states[0], startMs: 0, endMs: 800, source: 'manual' },
            })
          })
        } finally {
          worker.terminate()
        }
      },
      { codec, fps, size, missing, states },
    )
    const log = readLog(result.log)
    const path = log.events.slice(1, -1).map((e) => e.move ?? e.type)
    console.log(
      codec,
      fps,
      'fps',
      size,
      'px',
      missing ? 'missing interval' : 'continuous',
      path,
      result.refinement ?? 'one pass',
      Math.round(result.wallMs),
      'ms',
    )
    assert.equal(result.media.width, 1280)
    assert.equal(result.media.height, 720)
    if (missing) {
      assert.ok(path.includes('gap'))
      assert.equal(result.refinement, undefined)
      assert.ok(result.media.maxGapMs > 150)
    } else {
      assert.equal(result.media.frames, 24 * (fps / 30) + 1)
      assert.ok(Math.abs(result.media.lastMs - 800) < 1)
      if (size >= 100 || !path.includes('gap')) assert.deepEqual(path, ['L2', "F'"])
    }
    const moves = path.filter((x) => x !== 'gap')
    assert.deepEqual(moves, ['L2', "F'"].slice(0, moves.length))
  }
  assert.deepEqual(external, [])
} finally {
  await browser.close()
  server.close()
}
