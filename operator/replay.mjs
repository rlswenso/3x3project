// Replay an operator-selected screen recording locally. See docs/timing.md.
// Only off-line processing is measured. The camera and recorder are absent.
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { serve } from '../server.js'
import { FACES, validate } from '../src/cube.js'

export async function replay(run, setup) {
  const [video, config] = process.argv.slice(2)
  if (!video || !config) throw Error('Usage: node <script> clip.mov plan.json')
  const plan = JSON.parse(await readFile(config, 'utf8'))
  const { delegate = 'CPU' } = plan
  if (delegate !== 'CPU' && delegate !== 'GPU') throw Error('Expected a CPU or GPU delegate.')
  const { state, colors, crops, fromMs, toMs, manualStartMs, intervalMs = 0, startupMs = 45 } = plan
  if (typeof state !== 'string' || validate(state))
    throw Error('Expected a legal 54-letter starting state.')
  const channel = (c) => Number.isFinite(c) && c >= 0 && c <= 255
  if (
    colors &&
    (!Array.isArray(colors) ||
      colors.length !== 6 ||
      !colors.every((c) => Array.isArray(c) && c.length === 3 && c.every(channel)))
  )
    throw Error('Expected six RGB triplets.')
  if (![fromMs, toMs, intervalMs, startupMs].every((v) => Number.isFinite(v) && v >= 0) || toMs <= fromMs)
    throw Error('Invalid time range or sampling interval.')
  if (
    manualStartMs != null &&
    (!crops || !Number.isFinite(manualStartMs) || manualStartMs < fromMs || manualStartMs >= toMs)
  )
    throw Error('Use a manual mark only inside the selected screen recording interval.')
  if (
    crops !== undefined &&
    (!Array.isArray(crops) ||
      !crops.length ||
      !crops.every(
        (crop, i) =>
          Array.isArray(crop) &&
          crop.length === 5 &&
          crop.every((v) => Number.isSafeInteger(v) && v >= 0) &&
          crop[3] > 0 &&
          crop[4] > 0 &&
          (i ? crop[0] > crops[i - 1][0] : crop[0] <= fromMs),
      ))
  )
    throw Error('Supply increasing [atMs, x, y, width, height] crops covering the replay.')

  const server = serve(0)
  let browser
  try {
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port
    browser = await chromium.launch({ channel: 'chrome' })
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.context().route('**/*', (route) => {
      const req = route.request()
      return req.method() === 'GET' && new URL(req.url()).origin === url ? route.continue() : route.abort()
    })
    await page.goto(url)
    await setup?.(page, url)
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'localClip'
      document.body.append(input)
    })
    await page.setInputFiles('#localClip', video)
    // A recording made by the app has no screen furniture to remove.
    // Its accompanying diagnostics contain the marked solve interval.
    const original =
      !crops &&
      (await page.evaluate(async () => {
        const { inspect } = await import('/src/offline/media.js')
        return inspect(document.querySelector('#localClip').files[0])
      }))
    const report = await page.evaluate(run, {
      crops: crops ?? [[0, 0, 0, original.width, original.height]],
      original,
      fromMs,
      toMs,
      manualStartMs,
      intervalMs,
      startupMs,
      delegate,
      source: plan.finishMethod === 'automatic' ? 'automatic' : 'manual',
      initial: { state, colors, source: 'scan', pose: FACES },
    })
    console.log(JSON.stringify({ chrome: browser.version(), ...report }, null, 2))
  } finally {
    await browser?.close()
    server.close()
  }
}
