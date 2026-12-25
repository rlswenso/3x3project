// Browser integration with a generated stream. Only getUserMedia is replaced.
// No camera permissions, imported recordings or app-side test interfaces.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { serve } from '../server.js'
import { FACES, SOLVED, turn, project } from '../src/cube.js'
import { reference } from '../operator/scan.mjs'

const source = await readFile(new URL('fixtures/free-fixture.js', import.meta.url), 'utf8')
const fixtures = source.replace('export function renderFree', 'function renderFree')
const printSource = await readFile(new URL('fixtures/printed.js', import.meta.url), 'utf8')
const printFixture = printSource.replace(/^import .*$/m, '').replace('export function', 'function')
const shots = process.env.SHOTS
if (shots) await mkdir(shots, { recursive: true })
const server = serve(0)
await new Promise((r) => server.once('listening', r))
const root = 'http://127.0.0.1:' + server.address().port
const firstCorner = { yaw: 32, pitch: 32 }
const opposite = { yaw: 212, pitch: -32 }
const home = { yaw: 28, pitch: 22 }

async function verify(engine, options) {
  const browser = await engine.launch(options)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = [],
    requests = []
  const click = (id) => page.locator('#' + id).click()
  const waitFor = (id, value) =>
    page.waitForFunction(([key, v]) => document.getElementById(key).textContent.trim() === v, [id, value])
  const shot = async (name) => {
    if (shots)
      await page.screenshot({ path: shots + '/' + engine.name() + '-' + name + '.png', fullPage: true })
  }
  const status = () => page.evaluate(() => window.tracks.map((t) => t.readyState))
  const display = (params) => page.evaluate((args) => window.sample(...args), [SOLVED, params])
  const clock = () => page.getAttribute('#timer', 'aria-label')
  const ready = () => page.waitForSelector('#run:enabled')
  const matched = () => page.waitForSelector('#tryTracking:enabled')
  const expectScan = async (state) => {
    await waitFor('trackStatus', 'Scan passed')
    assert.equal((await page.textContent('#facelets')).replaceAll(' ', ''), state)
    assert.equal(await page.isHidden('#run'), true)
    assert.equal(await page.isDisabled('#run'), true)
    assert.equal(await page.isVisible('#scanBar'), true)
    assert.equal(await page.isHidden('#warmup'), true)
  }
  async function tryTracking() {
    await matched()
    await click('tryTracking')
    await ready()
    await waitFor('trackStatus', 'Ready')
  }
  const model = page.locator('#cube')
  const footprint = () =>
    model.evaluate((el) => {
      // Measure only the rendered 3D canvas, never the video element.
      const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
      let n = 0,
        totalX = 0,
        totalY = 0
      for (let y = 0; y < el.height; y += 4)
        for (let x = 0; x < el.width; x += 4) {
          const i = 4 * (x + y * el.width)
          if (pixels[i + 3] > 210 && pixels[i] + pixels[i + 1] + pixels[i + 2] > 80) {
            n++
            totalX += x
            totalY += y
          }
        }
      return { x: totalX / n, y: totalY / n, area: n }
    })
  const expectModel = async (state) => {
    assert.ok((await model.getAttribute('aria-label')).includes(state.match(/.{9}/g).join(' ')))
  }
  const scanCount = (n) =>
    page.waitForFunction(
      (target) => document.getElementById('scanCount').textContent.replace(/\s/g, '').includes(target),
      n + '/6',
    )
  async function scan(recovery = false) {
    await display(firstCorner)
    await scanCount(3)
    if (!recovery) {
      assert.equal(await page.isDisabled('#run'), true)
      await expectModel(SOLVED.slice(0, 27) + '?'.repeat(27))
    } else await expectModel(turn(SOLVED, 'R'))
    await shot(recovery ? 'rescan' : 'partial')
    await display(opposite)
    await scanCount(6)
    await display(home)
    // Keep the third view steady long enough for the new pose to settle.
    await page.waitForTimeout(350)
    if (recovery) await waitFor('checkpoint', 'Resume trial')
    else {
      await expectScan(SOLVED)
      await tryTracking()
    }
  }
  async function move(action) {
    // Translate the cube while turning. Only rasterized video reaches the app.
    for (const degrees of [15, 30, 45, 60, 75, 90]) {
      await display({ ...home, action, degrees, x: 320 + degrees / 6, y: 180 - degrees / 10 })
      await page.waitForTimeout(90)
    }
  }
  async function inspectModel() {
    const box = await model.boundingBox()
    await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.2, { steps: 8 })
    await page.mouse.up()
    assert.equal(await model.getAttribute('data-inspecting'), 'true')
    await model.dblclick()
    assert.equal(await model.getAttribute('data-inspecting'), 'false')
    await model.press('ArrowRight')
    assert.equal(await model.getAttribute('data-inspecting'), 'true')
    await model.press('Home')
    assert.equal(await model.getAttribute('data-inspecting'), 'false')
  }
  page.setDefaultTimeout(6000)
  page.on('pageerror', (err) => errors.push(err))
  page.on('request', (r) => requests.push(r.url()))
  try {
    console.log(engine.name(), browser.version(), 'synthetic 640×360 stream')
    await page.addInitScript({
      content: `(() => {
      ${fixtures}
      const printed = (() => {
        ${printFixture}
        return printedView
      })()
      const cam = document.createElement('canvas')
      cam.width = 640
      cam.height = 360
      const c = cam.getContext('2d')
      window.tracks = []
      let current, tick = 0
      window.sample = (state, params) => {
        current = new ImageData(renderFree(state, params), cam.width, cam.height)
        if(params.glare) for(let y=161;y<199;y++)
          current.data.fill(255,4*(y*640+302),4*(y*640+338))
      }
      window.sample('${SOLVED}', ${JSON.stringify(firstCorner)})
      function paint() {
        if(window.printScene) {
          const { state, face } = window.printScene
          const pixels = printed(state, face, tick % 8, {
            shape: face === 0 ? 'bars' : 'plain',
            reflection: face === 0 ? 'spot' : 'none'
          })
          current = new ImageData(pixels, cam.width, cam.height)
        } else if(window.movingState) {
          const t=tick/26
          window.sample(window.movingState,{
            x:320+80*Math.sin(t),y:180+26*Math.sin(1.4*t),
            size:113+14*Math.cos(t),pitch:25+4*Math.cos(t),
            yaw:30+5*Math.sin(t),roll:9*Math.sin(t),palette:window.movingPalette
          })
        }
        c.putImageData(current, 0, 0)
        // Keep frames arriving even when holding the rendered cube still.
        c.fillStyle = tick++ % 2 ? 'black' : 'white'
        c.fillRect(0, 0, 2, 2)
      }
      setInterval(paint, ${process.env.CADENCE ? 1000 / 30 : 45})
      const mock = async constraints => {
        if (!constraints.video || constraints.audio) throw Error('Unexpected camera constraints')
        if (window.mode === 'deny') throw new DOMException('test', 'NotAllowedError')
        if (window.mode === 'late') await new Promise(r => window.grant = r)
        paint()
        const stream = cam.captureStream(30)
        tracks.push(...stream.getTracks())
        return stream
      }
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: mock } })
    })()`,
    })
    await page.goto(root + '/#live')
    await page.evaluate(() => {
      window.twists = []
      const model = document.getElementById('cube')
      new MutationObserver(() => {
        if (model.dataset.turning) window.twists.push(model.dataset.turning)
      }).observe(model, { attributes: true, attributeFilter: ['data-turning'] })
    })
    assert.equal(await page.evaluate(() => Object.hasOwn(navigator, 'mediaDevices')), true)
    await page.waitForSelector('#timer[aria-label]', { state: 'attached' })
    assert.deepEqual(await status(), [])
    await shot('idle')
    await click('help')
    await page.locator('#helpDialog .dismiss').click()

    await page.evaluate(() => (window.mode = 'deny'))
    await click('openCam')
    await waitFor('camStatus', 'Blocked')
    await page.evaluate(() => (window.mode = 'late'))
    await click('openCam')
    await click('closeCam')
    await page.evaluate(() => window.grant())
    await page.waitForFunction(() => window.tracks[0]?.readyState === 'ended')
    await page.evaluate(() => (window.mode = ''))
    await click('openCam')
    await waitFor('camStatus', 'Live')
    await click('closeCam')
    assert.deepEqual(await status(), ['ended', 'ended'])

    // Normal flow never supplies a state, color calibration or expected moves.
    await click('openCam')
    await waitFor('camStatus', 'Live')
    await scan()
    await expectModel(SOLVED)
    assert.equal(await model.getAttribute('data-following'), 'true')
    const center = await footprint()
    await display({ ...home, x: 196, y: 126, size: 94, roll: 20 })
    await page.waitForTimeout(350)
    const shifted = await footprint()
    assert.ok(shifted.x < center.x - 75 && shifted.y < center.y - 35 && shifted.area < center.area * 0.75)
    await shot('following')
    await inspectModel()
    assert.equal(await model.getAttribute('data-following'), 'true')
    await display(home)
    await page.waitForTimeout(350)
    await ready()
    await shot('ready')
    await click('run')
    await waitFor('timeStatus', 'Running')
    await move('R')
    await page.waitForSelector('#events .move')
    await page.waitForFunction(() => window.twists.includes('R'))
    await shot('running')
    assert.match(await page.innerText('#events'), /Move R/)
    const afterR = turn(SOLVED, 'R')
    await expectModel(afterR)
    await page.locator('#details summary').click()
    await click('drop')
    await waitFor('trackStatus', 'Tracking gap')
    assert.equal(await model.getAttribute('data-following'), 'false')
    assert.equal(await model.getAttribute('data-turning'), '')
    const first = await clock()
    await shot('gap')
    await display(firstCorner)
    await click('rescan')
    await scan(true)
    assert.notEqual(first, await clock())
    assert.equal(await page.innerText('#timeStatus'), 'Running')
    assert.equal(await page.locator('#events .recovery').count(), 0)
    await expectModel(afterR)
    await click('checkpoint')
    await waitFor('trackStatus', 'Tracking')
    await expectModel(SOLVED)
    await click('closeCam')
    await waitFor('trackStatus', 'Tracking gap')
    await click('run')
    await waitFor('trackStatus', 'Open gap')
    assert.equal(await page.locator('#review').isVisible(), true)
    for (const id of ['delivered', 'processed', 'skipped', 'latency']) {
      assert.ok(Number(await page.textContent('#' + id)) > 0, id)
    }
    assert.match(
      await page.textContent('#diagnostics'),
      /\d+ ≤150 ms.*latency origin (presentation|mixed|callback)/,
    )
    assert.match(await page.textContent('#diagnostics'), /Scan [\d.]+ s.*Validation [\d.]+ ms/)
    const end = await clock()
    await click('prev')
    await click('prev')
    assert.match(await page.innerText('#notice'), /Checkpoint jump/)
    await click('prev')
    assert.match(await page.innerText('#notice'), /Jumped back/)
    await expectModel(afterR)
    await click('next')
    assert.match(await page.innerText('#notice'), /Checkpoint jump/)
    await expectModel(SOLVED)
    assert.equal(end, await clock())
    await shot('replay')
    await inspectModel()
    await expectModel(SOLVED)
    const file = page.waitForEvent('download')
    await click('save')
    const record = JSON.parse(await readFile(await (await file).path(), 'utf8'))
    assert.deepEqual(Object.keys(record), ['elapsedMs', 'initialState', 'events'])
    assert.equal(record.initialState, SOLVED)
    assert.deepEqual(
      record.events.map((e) => e.type),
      ['pose', 'move', 'gap', 'recovery', 'gap', 'finish'],
    )
    assert.equal(record.events[0].pose, FACES)
    assert.equal(record.events[0].source, 'scan')
    assert.equal(record.events[1].move, 'R')
    assert.equal(record.events[2].lastConfirmedIndex, 1)
    assert.match(record.events[2].reason, /withheld/)
    assert.equal(record.events[3].source, 'scan')
    assert.equal(record.events[3].state, SOLVED)
    assert.equal(record.events[3].pose, FACES)
    assert.equal(record.events[4].lastConfirmedIndex, 3)
    assert.equal(record.events[4].reason, 'Camera closed')
    assert.equal(record.events.at(-1).source, 'manual')
    assert.equal(record.events.at(-1).verified, false)
    assert.equal(record.events.at(-1).atMs, record.elapsedMs)
    assert.ok(record.events.every((e, i, events) => i === 0 || e.atMs >= events[i - 1].atMs))
    assert.deepEqual(await status(), ['ended', 'ended', 'ended'])

    // Explicit manual entry is tested separately, along with a whole-cube y.
    await click('run')
    await click('edit')
    await page.fill('#state', 'U')
    assert.equal(await page.isDisabled('#applyState'), true)
    await click('solved')
    await page.check('#verified')
    await click('applyState')
    await display(home)
    await click('openCam')
    await ready()
    await click('run')
    await waitFor('timeStatus', 'Running')
    assert.match(await page.textContent('#events'), /Manual start/)
    await move('y')
    await page.waitForFunction(() => document.querySelector('#events').textContent.includes('Regrip y'))
    assert.equal(await page.locator('#events .move').count(), 0)
    await page.evaluate(() => window.tracks.at(-1).dispatchEvent(new Event('ended')))
    await waitFor('trackStatus', 'Tracking gap')
    assert.equal(await page.innerText('#timeStatus'), 'Running')
    await click('openCam')
    await waitFor('camStatus', 'Live')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.ok((await status()).every((s) => s === 'ended'))
    // Untimed recognition starts after opting in. The timed log begins
    // with the new state and contains no warm-up events.
    await click('run')
    await click('run')
    await display({ yaw: 0, pitch: 0, glare: true })
    await click('openCam')
    await page.waitForSelector('#glare:visible')
    await scanCount(0)
    await shot('glare')
    await display({
      yaw: 0,
      pitch: 0,
      palette: [
        [245, 245, 245],
        [220, 24, 40],
        [25, 163, 163],
        [250, 225, 20],
        [255, 120, 20],
        [25, 85, 220],
      ],
    })
    await page.getByRole('button', { name: 'Identify center color' }).click()
    await page.locator('#choices').getByText('Red').click()
    await page.waitForSelector('#colorError:visible')
    await page.locator('#choices').getByText('Green').click()
    await scanCount(1)
    await shot('reference')
    await click('rescan')
    await scan()
    await move('R')
    await page.waitForSelector('#warmup:visible')
    await expectModel(afterR)
    assert.equal((await page.textContent('#facelets')).replaceAll(' ', ''), SOLVED)
    assert.equal(await page.innerText('#timeStatus'), 'Idle')
    assert.equal(await page.locator('#events li').count(), 0)
    await shot('warmup')
    await click('run')
    await click('run')
    await expectModel(afterR)
    assert.equal(await page.locator('#events .move').count(), 0)
    assert.equal(await model.getAttribute('data-following'), 'false')
    assert.ok((await status()).every((s) => s === 'ended'))
    // Replay and checkpoint jumps cannot trigger extra twist animations.
    assert.deepEqual(await page.evaluate(() => window.twists), ['R', 'R'])
    await click('run')
    const mixed = reference("R F' D L U R2 F B' D")
    for (const [i, face] of [1, 2, 3, 4, 5, 0].entries()) {
      await page.evaluate((scene) => (window.printScene = scene), { state: mixed, face })
      if (!i) await click('openCam')
      await scanCount(i + 1)
    }
    await expectScan(mixed)
    await page.waitForFunction(() =>
      document.getElementById('diagnostics').textContent.includes('Track settings 640×360'),
    )
    console.log('Printed center scan', await page.textContent('#scanMetrics'))
    await page.evaluate(() => (window.printScene = null))
    const muted = [
      [204, 208, 195],
      [134, 38, 37],
      [21, 136, 77],
      [205, 199, 63],
      [231, 92, 54],
      [12, 88, 158],
    ]
    const renderMixed = (view) =>
      page.evaluate((args) => window.sample(...args), [mixed, { palette: muted, ...view }])
    const sides = [
      [-90, 0],
      [0, 0],
      [90, 0],
      [180, 0],
      [0, 90],
      [0, -90],
    ]
    for (const [i, [yaw, pitch]] of sides.entries()) {
      await renderMixed({ yaw, pitch, roll: 13 + i * 27, x: 175 + 55 * i, y: 145 + 12 * i, size: 73 })
      if (!i) await click('rescan')
      await page.waitForTimeout(380)
    }
    await scanCount(6)
    // Six isolated views can pass assembly before any two-face lock.
    await expectScan(mixed)
    assert.equal(await page.isDisabled('#tryTracking'), true)
    await page.getByRole('button', { name: 'Rescan U', exact: true }).click()
    await scanCount(5)
    await waitFor('trackStatus', 'Scanning')
    assert.equal(await page.textContent('#facelets'), '')
    await renderMixed({ yaw: 0, pitch: 90, size: 100 })
    await expectScan(mixed)
    assert.match(await page.textContent('#scanMetrics'), /Face retries 1, color corrections 0/)
    await renderMixed({ ...home, yaw: 118, size: 126 })
    await matched()
    await expectModel(project(mixed, 'UBRDFL'))
    await expectScan(mixed)
    await renderMixed({ ...home, size: 126, action: 'R', degrees: 90 })
    await page.waitForSelector('#tryTracking:disabled')
    await expectScan(mixed)
    await renderMixed({ ...home, size: 126 })
    await matched()
    await expectScan(mixed)
    await expectModel(mixed)
    assert.equal(
      await page
        .locator('#centers button')
        .allTextContents()
        .then((labels) => labels.join('')),
      '',
    )
    await shot('muted')
    if (process.env.CADENCE) {
      await tryTracking()
      // On-device benchmark. Generate only camera pixels, vary pose and
      // distance continuously, keep the actual puzzle unchanged.
      await page.evaluate(
        ([state, colors]) => {
          window.movingState = state
          window.movingPalette = colors
        },
        [mixed, muted],
      )
      await page.waitForTimeout(200)
      await ready()
      await click('run')
      await page.waitForTimeout(Number(process.env.CADENCE) * 1000)
      const recent = await page.textContent('#poseMetrics')
      assert.match(recent, /Measured pose \d+ fps/)
      await click('run')
      console.log(
        'Synthetic moving preview, no layer turns',
        recent,
        await page.evaluate(() => {
          const read = (id) => document.getElementById(id).textContent
          return {
            elapsed: read('timer'),
            status: read('trackStatus'),
            deliveredFPS: read('delivered'),
            processedFPS: read('processed'),
            skipped: read('skipped'),
            p95ms: read('latency'),
            metrics: read('diagnostics'),
            events: read('events'),
          }
        }),
      )
    } else await click('closeCam')
    assert.ok((await status()).every((s) => s === 'ended'))
    assert.deepEqual(errors, [])
    assert.ok(requests.every((url) => url.startsWith(root) || url.startsWith('blob:' + root)))
    console.log('PASS', record.events.map((e) => e.type).join(' → '), 'and separate y regrip')
  } catch (error) {
    console.log(await page.innerText('body'), errors)
    await shot('error')
    throw error
  } finally {
    await browser.close()
  }
}
try {
  await verify(chromium, { channel: 'chrome' })
  if (!process.argv.includes('--chrome-only')) await verify(webkit, {})
} finally {
  server.close()
}
