// Generated video only. A manual finish may be stamped just after the last
// picture. Reopen such solves in the real player and step through the events.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { serve } from '../server.js'
import { SOLVED } from '../src/cube.js'

const PAST_MS = 8
const fixture = (await readFile(new URL('fixtures/free-fixture.js', import.meta.url), 'utf8')).replace(
  'export function',
  'function',
)
const clips = [
  { name: 'recorder', recorder: true },
  { name: 'finite duration, first picture at 1234 ms', firstMs: 1234 },
  { name: 'no duration field, first picture at 1234 ms', firstMs: 1234, live: true },
]

// Build one still clip and open it with a diagnostics file whose finish lies
// a few milliseconds past its end. Returns what the page's own reader found.
async function open({ recorder, firstMs, live, pastMs, state }) {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const ctx = canvas.getContext('2d')
  const still = window.renderFree(state, { x: 320, y: 215, size: 88, yaw: 31, pitch: 22 })
  const picture = new ImageData(still, 640, 360)
  let blob
  const paint = (i) => {
    ctx.putImageData(picture, 0, 0)
    ctx.fillStyle = i % 2 ? 'black' : 'white'
    ctx.fillRect(0, 0, 4, 4)
  }
  if (recorder) {
    let i = 0
    paint(i)
    const painter = setInterval(() => paint(++i), 33)
    const { Capture } = await import('/src/offline/media.js')
    const capture = new Capture(canvas.captureStream(30))
    await capture.start()
    await new Promise((resolve) => setTimeout(resolve, 900))
    blob = await capture.stop()
    clearInterval(painter)
  } else {
    const { WebMOutputFormat, Output, BufferTarget, VideoSampleSource, VideoSample } =
      await import('/vendor/mediabunny.js')
    const output = new Output({
      format: new WebMOutputFormat({ appendOnly: !!live }),
      target: new BufferTarget(),
    })
    const source = new VideoSampleSource({ codec: 'vp8', bitrate: 4000000 })
    output.addVideoTrack(source)
    await output.start()
    for (let i = 0; i < 30; i++) {
      paint(i)
      const sample = new VideoSample(canvas, { timestamp: (firstMs + i * 33) / 1000, duration: 0.033 })
      await source.add(sample)
      sample.close()
    }
    await output.finalize()
    blob = new Blob([output.target.buffer], { type: 'video/webm' })
  }
  const { inspect } = await import('/src/offline/media.js')
  const recording = await inspect(blob)
  const { DEFAULT } = await import('/src/vision/colors.js')
  const report = {
    version: 1,
    state,
    colors: DEFAULT,
    recording,
    fromMs: 100,
    toMs: recording.durationMs + pastMs,
    startMethod: 'manual',
    finishMethod: 'manual',
  }
  const files = new DataTransfer()
  files.items.add(new File([JSON.stringify(report)], 'diagnostics.json', { type: 'application/json' }))
  files.items.add(new File([blob], 'fixture.webm', { type: blob.type }))
  const input = document.querySelector('#logFile')
  input.files = files.files
  await input.onchange()
  return recording
}

const server = serve(0)
await once(server, 'listening')
const browser = await chromium.launch({ channel: 'chrome' })
const failures = []
try {
  for (const clip of clips) {
    const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
    page.setDefaultTimeout(20000)
    page.on('pageerror', (error) => failures.push(error.message))
    await page.addInitScript({ content: fixture + '\nwindow.renderFree = renderFree' })
    await page.goto('http://127.0.0.1:' + server.address().port)
    const recording = await page.evaluate(open, { ...clip, pastMs: PAST_MS, state: SOLVED })
    await page.waitForSelector('main[data-solve="review"]')
    // The selected event, after the player has settled.
    const selected = async (step, want) => {
      await page.waitForTimeout(400)
      await page.waitForFunction(() => !document.querySelector('#clip').seeking)
      const position = await page.textContent('#position')
      const label = await page.textContent('#eventLabel')
      console.log('  ' + step + ': ' + position + ' ' + label)
      if (!label.includes(want)) failures.push(clip.name + ', ' + step + ': ' + label)
    }
    const rapid = (ids) =>
      page.evaluate((ids) => ids.forEach((id) => document.querySelector('#' + id).click()), ids)
    const drag = (ms) =>
      page.evaluate(
        (s) => (document.querySelector('#clip').currentTime = s),
        (recording.firstPtsMs + ms) / 1000,
      )
    console.log(clip.name, recording)
    await selected('on opening', 'Finish')
    // Otherwise nothing is clamped and the case shows nothing.
    const end = await page.evaluate(() => document.querySelector('#clip').duration)
    const finish = (recording.firstPtsMs + recording.durationMs + PAST_MS) / 1000
    console.log('  the player ends at ' + end + ' s, the finish is at ' + finish + ' s')
    if (!(end < finish)) failures.push(clip.name + ': the video does not end before the finish')
    // Two turns to step over, 300 and 600 ms after the lift at 100 ms.
    await page.click('#editMoves')
    await page.fill('#actions', "300 R\n600 U'")
    await page.click('#moveForm .primary')
    await selected('after editing', 'Finish')
    for (const want of ["Move U'", 'Move R', 'start']) {
      await page.click('#prev')
      await selected('one step back', want)
    }
    for (const want of ['Move R', "Move U'", 'Finish']) {
      await page.click('#next')
      await selected('one step forward', want)
    }
    await page.click('#prev')
    await selected('back from the finish', "Move U'")
    await page.click('#next')
    await selected('and forward again', 'Finish')
    await page.click('#forwardFrame')
    await selected('one frame past the finish', 'Finish')
    await rapid(['prev', 'prev', 'next', 'next'])
    await selected('four quick steps', 'Finish')
    await drag(end * 1000 - recording.firstPtsMs - 1)
    await selected('the person seeks 1 ms before the end', "Move U'")
    await drag(450)
    await selected('the person seeks', 'Move R')
    await rapid(['next', 'next'])
    await drag(450)
    await selected('the person seeks right after two steps', 'Move R')
    await page.close()
  }
  console.log('Chrome', browser.version())
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
  server.close()
}
