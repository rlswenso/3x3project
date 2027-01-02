import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { serve } from '../server.js'
import { SOLVED, turn } from '../src/cube.js'
import { readLog } from '../src/offline/record.js'

const fixture = (await readFile(new URL('fixtures/free-fixture.js', import.meta.url), 'utf8')).replace(
  'export function',
  'function',
)
const state = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const server = serve(0)
await once(server, 'listening')
const root =
  process.env.USE_LOCAL === '1' ? 'http://localhost:4173' : 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
page.setDefaultTimeout(7000)
const errors = []
page.on('pageerror', (e) => {
  errors.push(e)
  console.log(e.message)
})
page.on('dialog', (d) => d.accept())
page.on('request', (request) => {
  if (!request.url().startsWith(root) && !request.url().startsWith('blob:' + root))
    errors.push(request.url())
})
const click = (id) => page.click('#' + id)
const wait = (id) => page.waitForSelector('#' + id)
const phase = (value) => page.waitForSelector('main[data-solve="' + value + '"]')
// The page ignores this press when its last matched picture is over 200 ms old,
// which a slow hand check can cause. The button only updates on the next
// picture, so it can still look enabled. Press again if the timer does not run
// within 250 ms, but fail after more than 5 ignored presses in the whole script.
let ignored = 0
async function startTimer() {
  const running = () =>
    page.waitForSelector('main[data-solve="running"]', { timeout: 250 }).then(
      () => true,
      () => false,
    )
  while (ignored <= 5) {
    await click('startTimer')
    if (await running()) return
    ignored++
  }
  throw new Error('Start manually was ignored ' + ignored + ' times')
}
const show = (params = {}, delay = 0) =>
  page.evaluate((args) => window.draw(args), params).then(() => page.waitForTimeout(delay))
const shot = (name) =>
  process.env.SHOTS && page.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true })
const live = () => page.evaluate(() => window.tracks.at(-1).readyState)
const save = async () => {
  const log = await download('saveSolve')
  return readFile(await log.path(), 'utf8')
}
async function download(id) {
  const next = page.waitForEvent('download')
  await click(id)
  return next
}
async function replayDownload() {
  // Temporary Playwright downloads from the generated canvas only.
  const report = await download('saveDiagnostics')
  const video = await download('saveVideo')
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['operator/reconstruction.mjs', await video.path(), await report.path()],
    { timeout: 30000 },
  )
  return JSON.parse(stdout)
}
try {
  await page.addInitScript({
    content: `(()=>{
    ${fixture}
    const canvas=document.createElement('canvas')
    canvas.width=640
    canvas.height=360
    const ctx=canvas.getContext('2d')
    let image, tick=0
    window.draw=({stickers='${state}',hands=false,dx=1.95,dy=.67,y=0,covered=false, ...opts}={})=>{
      const size=88
      const data=renderFree(stickers,{x:320,y:215+size*y,size,yaw:31,pitch:22,...opts})
      if(covered) data.fill(0)
      if(hands)for(const sign of [-1,1]){
        for(let j=0;j<360;j++)for(let i=0;i<640;i++)
          if(((i-320-sign*dx*size)/(.52*size))**2+((j-215-dy*size)/(.41*size))**2<=1)
            data.set([177,110,81,255],4*(j*640+i))
      }
      image=new ImageData(data,640,360)
    }
    draw()
    function paint(){
      ctx.putImageData(image,0,(canvas.height-image.height)/2)
      ctx.fillStyle=tick++%2?'black':'white'
      ctx.fillRect(0,0,4,4)
    }
    const create=URL.createObjectURL
    URL.createObjectURL=function(blob){
      if(blob.type.startsWith('video/'))window.generated=new File([blob],'fixture.webm',{type:blob.type})
      return create.call(URL,blob)
    }
    window.tracks=[]
    window.requests=[]
    setInterval(paint,33)
    const devices=[{kind:'videoinput',deviceId:'mac',label:'Generated Mac'},{kind:'videoinput',deviceId:'phone',label:'Generated phone'}]
    const media=Object.assign(new EventTarget(),{
      enumerateDevices:async()=>devices,
      getUserMedia:async constraints=>{
        if(constraints.audio!==false)throw Error('Unexpected audio')
        const device=constraints.video.deviceId?.exact??'mac'
        window.requests.push(device)
        // Switch from a 16:9 laptop to a taller 4:3 feed without stretching the cube.
        canvas.height=device==='phone'?480:360
        paint()
        const stream=canvas.captureStream(30)
        tracks.push(...stream.getTracks())
        return stream
      }
    })
    Object.defineProperty(navigator,'mediaDevices',{value:media})
    const request=HTMLVideoElement.prototype.requestVideoFrameCallback
    HTMLVideoElement.prototype.requestVideoFrameCallback=function(callback){
      const receive=(now,meta)=>{
        if(window.skip>0){window.skip--;return request.call(this,receive)}
        callback(now,meta)
      }
      return request.call(this,receive)
    }
  })()`,
  })
  // Deliberately force the fallback for synthetic ellipse hands. The
  // separate hand worker test loads the unmodified local model.
  // Keep interception installed. Removing it while Chrome tears down a
  // previous worker can leave Playwright waiting forever in page.unroute.
  let syntheticHands = true
  await page.route('**/src/offline/hands-worker.js', (route) => {
    if (!syntheticHands) return route.continue()
    return route.fulfill({
      contentType: 'text/javascript',
      body: 'self.postMessage({error:"Synthetic hands"})',
    })
  })
  // Hold the analysis worker's script to look at the page during analysis.
  let release
  let held
  const hold = () => (held = new Promise((done) => (release = done)))
  await page.route('**/src/offline/worker.js', async (route) => {
    await held
    // The page may have stopped this worker in the meantime.
    await route.continue().catch(() => {})
  })
  await page.goto(root)
  await click('openCam')
  await wait('device')
  await page.selectOption('#device', 'phone')
  await wait('device')
  assert.deepEqual(await page.evaluate(() => window.requests), ['mac', 'phone'])
  assert.equal(await page.evaluate(() => window.tracks[0].readyState), 'ended')
  assert.equal(await page.locator('#camera').evaluate((v) => v.videoHeight), 480)
  await click('rescan')
  for (const [yaw, pitch] of [
    [-90, 0],
    [0, 0],
    [90, 0],
    [180, 0],
    [0, 90],
    [0, -90],
  ]) {
    await show({ yaw, pitch, roll: 10, size: 118 }, 370)
  }
  await wait('prepare')
  assert.equal((await page.textContent('#facelets')).replaceAll(' ', ''), state)
  await shot('scan')
  await show({ hands: true })
  await click('prepare')
  await phase('ready')
  assert.equal(await page.isVisible('#timeStatus'), true)
  await shot('ready')
  await show({ hands: true, dx: 1.87, dy: 0.56 }, 85)
  await show({ hands: true, dx: 1.6, dy: 0.38 })
  // The clock runs dimmed while the cube is up, and returns to zero with it.
  const pending = () =>
    page.evaluate(() => ({
      dim: document.querySelector('#timer').classList.contains('pending'),
      text: document.querySelector('#timer').textContent,
      name: document.querySelector('#timer').getAttribute('aria-label'),
      status: document.querySelector('#trackStatus').textContent,
      notice: document.querySelector('#notice').textContent,
      phase: document.querySelector('main').dataset.solve,
    }))
  await show({ hands: true, dx: 1.14, y: -0.55, dy: -0.55 }, 250)
  const raised = await pending()
  await show({ hands: true, dx: 1.14, dy: 0.12 }, 300)
  assert.equal(raised.phase, 'ready')
  assert.equal(raised.dim, true)
  assert.notEqual(raised.text, '00:00.000')
  assert.equal(raised.status, 'Starting…')
  assert.match(raised.name, /^\d\d:\d\d\.\d{3}, start not confirmed yet$/)
  assert.match(raised.notice, /Keep the cube up in both hands\.$/)
  const { notice, ...back } = await pending()
  assert.match(notice, /Pick the cube up with both hands\.$/)
  assert.deepEqual(back, {
    dim: false,
    text: '00:00.000',
    name: '00:00.000',
    status: 'Ready',
    phase: 'ready',
  })
  // The clock starts once the cube has stayed up.
  await show({ hands: true, dx: 1.14, y: -0.55, dy: -0.55 })
  await phase('running')
  assert.equal((await pending()).dim, false)
  await page.waitForTimeout(260)
  await page.evaluate(() => (window.skip = 4))
  await page.waitForTimeout(360)
  await shot('running')
  await show({ hands: true, dx: 1.14, dy: 0.12 }, 130)
  hold()
  await show({ hands: true })
  await phase('analysis')
  const earlyVideo = await readFile(await (await download('saveVideo')).path())
  const early = JSON.parse(await readFile(await (await download('saveDiagnostics')).path(), 'utf8'))
  await shot('analysis')
  assert.equal(await page.getAttribute('main', 'data-solve'), 'analysis')
  assert.equal(await page.isVisible('#newSolve'), true)
  for (const id of ['saveSolve', 'editMoves', 'retry', 'remove'])
    assert.equal(await page.isVisible('#' + id), false)
  release()
  await phase('review')
  await shot('review')
  assert.equal(await live(), 'live')
  assert.equal(await page.isVisible('#timeStatus'), false)
  assert.match(await page.textContent('#mediaMetrics'), /decoded/)
  assert.match(await page.textContent('#mediaMetrics'), /640×480/)
  const automatic = readLog(JSON.parse(await save()))
  const savedReport = await download('saveDiagnostics')
  assert.match(savedReport.suggestedFilename(), /^diagnostics-.*\.json$/)
  const report = JSON.parse(await readFile(await savedReport.path(), 'utf8'))
  assert.equal(report.state, state)
  assert.equal(report.colors.length, 6)
  assert.deepEqual(report.events, automatic.events)
  assert.equal(report.timer.readyEntries, 1)
  assert.equal(report.timer.readyLosses, 0)
  assert.ok(report.preview.missedPresentations >= 4)
  assert.ok(report.preview.decisionAge.n > 4)
  assert.ok(report.desk.rechecks > 0)
  assert.ok(report.recording.frames > 0)
  assert.equal(Math.round(report.toMs - report.fromMs), automatic.elapsedMs)
  assert.doesNotMatch(JSON.stringify(report), /deviceId|groupId|blob:|landmarks|data:image|Generated phone/)
  // The same recording and marks as the pair saved at Review, no results.
  assert.equal(earlyVideo.length, await page.evaluate(() => window.generated.size))
  for (const key of ['state', 'colors', 'fromMs', 'toMs', 'startMethod', 'finishMethod', 'track'])
    assert.deepEqual(early[key], report[key])
  assert.equal(early.events, undefined)
  assert.equal(early.analysis, null)
  assert.doesNotMatch(JSON.stringify(early), /deviceId|groupId|blob:|landmarks|data:image|Generated phone/)
  assert.equal(automatic.events[0].timing, 'automatic')
  assert.equal(automatic.events.length, 2)
  assert.ok(Number(await page.textContent('#skipped')) >= 4)
  assert.equal(automatic.events.at(-1).source, 'automatic')
  assert.ok(automatic.elapsedMs >= 500 && automatic.elapsedMs < 2500)
  console.log(
    'Chrome',
    browser.version(),
    'automatic',
    automatic.elapsedMs,
    automatic.events,
    await page.textContent('#mediaMetrics'),
  )
  await click('prev')
  await click('next')
  await click('retime')
  await phase('trim')
  await click('backToReview')
  await phase('review')
  assert.equal(await page.textContent('#timer'), await page.textContent('#total'))
  await click('retry')
  await click('cancelAnalysis')
  await phase('review')
  assert.match(await page.textContent('#events'), /Analysis canceled/)
  await click('editMoves')
  await page.fill('#actions', '100 R\n200 U′\n300 x\n400 F2')
  await page.click('#moveForm .primary')
  const saved = await save()
  const revised = readLog(JSON.parse(saved))
  assert.deepEqual(
    revised.events.filter((e) => e.type === 'move').map((e) => e.move),
    ['R', "U'", 'F2'],
  )
  assert.equal(revised.elapsedMs, automatic.elapsedMs)
  await click('remove')
  assert.equal(await page.getAttribute('#clip', 'src'), null)
  await click('newSolve')
  await click('closeCam')
  assert.equal(await live(), 'ended')
  await page.setInputFiles('#logFile', {
    name: 'solve.json',
    mimeType: 'application/json',
    buffer: Buffer.from(saved),
  })
  await phase('review')
  assert.equal(await page.textContent('#position'), '6 / 6')
  await click('playLog')
  await page.waitForFunction(() => document.querySelector('#position').textContent === '1 / 6')
  await page.waitForFunction(() => document.querySelector('#position').textContent === '6 / 6')
  assert.equal(await page.textContent('#playLog'), 'Play')
  await click('newSolve')
  await wait('openLog')
  // The diagnostic file is a starting scan and clock only. Replace its
  // events with the edited replay and make sure neither order trusts them.
  const pair = (data, reverse = false) =>
    page.evaluate(
      async ({ data, reverse }) => {
        const files = new DataTransfer()
        const json = new File([JSON.stringify(data)], 'diagnostics.json', { type: 'application/json' })
        for (const file of reverse ? [window.generated, json] : [json, window.generated])
          files.items.add(file)
        const input = document.querySelector('#logFile')
        input.files = files.files
        await input.onchange()
      },
      { data, reverse },
    )
  // Select another file before a valid log's asynchronous read completes.
  await page.evaluate(async (saved) => {
    const input = document.querySelector('#logFile')
    const select = (file) => {
      const files = new DataTransfer()
      files.items.add(file)
      input.files = files.files
      return input.onchange()
    }
    await Promise.all([select(new File([saved], 'saved.json')), select(window.generated)])
  }, saved)
  assert.match(await page.textContent('#camMessage'), /diagnostics and the original video/)
  await pair({ ...report, recording: { ...report.recording, width: report.recording.width + 1 } })
  assert.match(await page.textContent('#camMessage'), /does not match/)
  assert.equal(await page.getAttribute('main', 'data-solve'), null)
  assert.equal(await page.getAttribute('#clip', 'src'), null)
  const edited = { ...report, events: revised.events, edited: true, analysis: { moves: 91 } }
  for (const [data, reverse] of [
    [edited, false],
    [edited, true],
    [early, false],
  ]) {
    await pair(data, reverse)
    await phase('review')
    assert.equal(await page.isVisible('#saveVideo'), false)
    assert.match(await page.getAttribute('#clip', 'src'), /^blob:/)
    assert.match(await page.textContent('#mediaMetrics'), /decoded/)
    const reopened = readLog(JSON.parse(await save()))
    assert.equal(reopened.initialState, state)
    assert.equal(reopened.elapsedMs, automatic.elapsedMs)
    assert.equal(reopened.events[0].timing, 'automatic')
    assert.equal(reopened.events[0].source, 'import')
    assert.equal(reopened.events.length, 2)
    assert.deepEqual(reopened.events.at(-1), automatic.events.at(-1))
    await click('newSolve')
    assert.equal(await page.getAttribute('#clip', 'src'), null)
  }
  assert.deepEqual(await page.evaluate(() => window.requests), ['mac', 'phone'])
  await click('edit')
  await page.fill('#state', state)
  await page.check('#verified')
  await click('applyState')
  syntheticHands = false
  await show({ size: 135 })
  await click('openCam')
  await click('prepare')
  await click('record')
  assert.doesNotMatch(await page.textContent('#notice'), /model unavailable/)
  await startTimer()
  await page.waitForTimeout(320)
  let stickers = state
  const expected = ['R', 'U', "R'", "U'"]
  // Show the layer part-way, then return the cube after the turn.
  const showTurn = async (stickers, move) => {
    for (const degrees of [15, 30, 45, 60, 75, 90])
      await show(
        { stickers, action: move[0], degrees: move.length === 2 ? -degrees : degrees, size: 135 },
        60,
      )
    return turn(stickers, move)
  }
  for (const move of expected) {
    stickers = await showTurn(stickers, move)
    await show({ stickers, size: 135 }, 220)
  }
  await page.waitForTimeout(480)
  await click('finishTimer')
  await phase('review')
  const manual = readLog(JSON.parse(await save()))
  console.log('Manual clock', manual.events, await page.textContent('#mediaMetrics'))
  assert.deepEqual(
    manual.events.map((e) => e.type),
    ['pose', 'move', 'move', 'move', 'move', 'finish'],
  )
  assert.deepEqual(
    manual.events.slice(1, -1).map((e) => e.move),
    expected,
  )
  assert.equal(manual.events.at(-1).source, 'manual')
  const repeated = await replayDownload()
  assert.deepEqual(
    repeated.events.filter((e) => e.type === 'move'),
    manual.events.filter((e) => e.type === 'move'),
  )
  assert.equal(repeated.events.at(-1).atMs, manual.elapsedMs)
  assert.deepEqual(repeated.unverified, [])
  // A new attempt can start from a running analysis once the video is saved.
  hold()
  await click('retry')
  await phase('analysis')
  await download('saveVideo')
  await click('newSolve')
  release()
  assert.equal(await page.getAttribute('main', 'data-solve'), null)
  assert.equal(await page.isVisible('#saveVideo'), false)
  assert.equal(await page.getAttribute('#clip', 'src'), null)
  // The source is the generated canvas stream only. Reuse it as a
  // file selected through the input without a second download.
  await click('closeCam')
  await click('edit')
  await page.fill('#state', state)
  await page.check('#verified')
  await click('applyState')
  await page.evaluate(() => {
    const files = new DataTransfer()
    files.items.add(window.generated)
    const input = document.querySelector('#videoFile')
    input.files = files.files
    input.dispatchEvent(new Event('change'))
  })
  await phase('trim')
  await page.fill('#from', '0.100')
  // An imported video has no review row during analysis, so "Save diagnostics"
  // is in Diagnostics. It moves at Review and while the time is adjusted, and
  // a keyboard user must not lose it.
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement
      return (el.id || el.tagName) + ' in ' + el.parentElement.id
    })
  const pressed = async () => {
    const next = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    return (await next).suggestedFilename()
  }
  hold()
  await click('analyze')
  await phase('analysis')
  assert.equal(await page.isVisible('#saveDiagnostics'), false)
  await page.click('#details summary')
  await page.focus('#saveDiagnostics')
  assert.equal(await focused(), 'saveDiagnostics in details')
  release()
  await phase('review')
  assert.equal(await focused(), 'saveDiagnostics in reviewActions')
  assert.match(await pressed(), /^diagnostics-.*\.json$/)
  // click() in the page leaves focus where it is.
  await page.evaluate(() => document.querySelector('#retime').click())
  await phase('trim')
  assert.equal(await focused(), 'saveDiagnostics in details')
  assert.match(await pressed(), /^diagnostics-.*\.json$/)
  await page.evaluate(() => document.querySelector('#backToReview').click())
  await phase('review')
  assert.equal(await focused(), 'saveDiagnostics in reviewActions')
  await page.click('#details summary')
  const loaded = readLog(JSON.parse(await save()))
  assert.equal(loaded.events[0].timing, 'import')
  assert.equal(await page.isVisible('#saveVideo'), false)
  assert.deepEqual(
    loaded.events.slice(1, -1).map((e) => e.move),
    expected,
  )
  await click('newSolve')
  await click('edit')
  await page.fill('#state', state)
  await page.check('#verified')
  await click('applyState')
  await show({ size: 135 })
  await click('openCam')
  await click('prepare')
  await click('record')
  await wait('markTimer')
  await page.waitForTimeout(380)
  await click('markTimer')
  await phase('trim')
  assert.equal(await page.isVisible('#saveVideo'), true)
  // Nobody has marked the time yet, so there is no pair to save.
  const unmarked = () => page.locator('#saveDiagnostics').evaluate((button) => button.hidden)
  assert.equal(await unmarked(), true)
  await page.fill('#from', '0.01')
  await page.fill('#to', '0.30')
  await click('analyze')
  await phase('review')
  const recovered = readLog(JSON.parse(await save()))
  assert.equal(recovered.elapsedMs, 290)
  assert.equal(await unmarked(), false)
  assert.equal(recovered.events.length, 2)
  assert.equal(recovered.events[0].timing, 'manual')
  assert.equal(await live(), 'live')
  await click('newSolve')
  await click('closeCam')
  assert.equal(await live(), 'ended')
  // Mark the time by hand while the clock runs dimmed for a candidate lift.
  syntheticHands = true
  await click('edit')
  await page.fill('#state', state)
  await page.check('#verified')
  await click('applyState')
  await show({ hands: true })
  await click('openCam')
  await click('prepare')
  await phase('ready')
  await show({ hands: true, dx: 1.87, dy: 0.56 }, 85)
  await show({ hands: true, dx: 1.6, dy: 0.38 })
  await show({ hands: true, dx: 1.14, y: -0.55, dy: -0.55 })
  // Press in the same step as the check, before the lift can be confirmed.
  await page.waitForFunction(() => {
    if (document.querySelector('#trackStatus').textContent !== 'Starting…') return false
    document.querySelector('#markTimer').click()
    return true
  })
  await phase('trim')
  const form = await pending()
  assert.equal(form.status, 'Select interval')
  assert.equal(form.dim, false)
  assert.equal(form.name, form.text)
  await page.fill('#from', '0.05')
  await page.fill('#to', '0.30')
  await click('analyze')
  await phase('review')
  const finished = await pending()
  assert.equal(finished.status, 'Review')
  assert.equal(finished.dim, false)
  assert.equal(finished.name, '00:00.250')
  await click('newSolve')
  await click('closeCam')
  syntheticHands = false
  await show({ size: 135 })
  // A turn hidden behind a transparent picture, then one in view. The cube
  // rests in view on both sides of the second turn, so the log recovers and
  // confirms that turn. The hidden one is only suggested.
  const hideTurn = async (stickers) => {
    await click('edit')
    await page.fill('#state', state)
    await page.check('#verified')
    await click('applyState')
    await click('openCam')
    await click('prepare')
    await click('record')
    await startTimer()
    await page.waitForTimeout(270)
    await show({ covered: true }, 300)
    await show({ stickers, size: 135 }, 380)
  }
  const hidden = turn(state, 'R')
  await hideTurn(hidden)
  await show({ stickers: await showTurn(hidden, "U'"), size: 135 }, 400)
  await click('finishTimer')
  await phase('review')
  assert.match(await page.textContent('#notice'), /\. 1 unverified turn below/)
  const seen = readLog(JSON.parse(await save()))
  assert.deepEqual(
    seen.events.map((e) => e.type),
    ['pose', 'gap', 'recovery', 'move', 'finish'],
  )
  assert.equal(seen.events[2].state, hidden)
  assert.equal(seen.events[3].move, "U'")
  assert.equal(seen.events.at(-1).verified, false)
  assert.equal(await page.textContent('#moves'), '1 logged move')
  assert.match(await page.textContent('#possibleTitle'), /^1 possible turn ·/)
  await click('possibleTitle')
  assert.match(await page.textContent('#ranges'), / · R$/)
  // Marks extend the log at its end, so a closed gap offers none.
  assert.equal(await page.isVisible('#markMove'), false)
  await click('newSolve')
  await click('closeCam')
  await show({ size: 135 })
  // Hide the cube again until the finish. The gap stays open, and the draft
  // suggestion must remain separate from all confirmed events.
  await hideTurn(hidden)
  await show({ covered: true }, 400)
  await click('finishTimer')
  await phase('review')
  assert.match(await page.textContent('#notice'), /\. 1 unverified turn below/)
  const gap = readLog(JSON.parse(await save()))
  assert.deepEqual(
    gap.events.map((e) => e.type),
    ['pose', 'gap', 'finish'],
  )
  assert.equal(gap.events.at(-1).verified, false)
  assert.equal(await page.textContent('#moves'), '0 logged moves')
  assert.match(await page.textContent('#possibleTitle'), /^1 possible turn ·/)
  assert.match(await page.textContent('#mediaMetrics'), /two readable grids/)
  assert.match(await page.textContent('#mediaMetrics'), /later frames/)
  await click('possibleTitle')
  await page.locator('#ranges button').last().click()
  await click('markMove')
  await click('undoMove')
  await click('markMove')
  assert.deepEqual(readLog(JSON.parse(await save())), gap)
  await click('editMoves')
  assert.match(await page.inputValue('#actions'), /^\d+ R\n\d+ \?$/)
  await page.click('#moveForm .primary')
  const marked = readLog(JSON.parse(await save()))
  assert.equal(marked.events[1].source, 'manual')
  assert.equal(marked.events[2].type, 'gap')
  assert.equal(await page.isVisible('#possible'), false)
  const copy = await download('saveVideo')
  assert.match(copy.suggestedFilename(), /\.(webm|mp4)$/)
  assert.equal((await readFile(await copy.path())).length, await page.evaluate(() => window.generated.size))
  await click('newSolve')
  await click('closeCam')
  await show({ size: 135 })
  // Clear a temporary recording on navigation, including all borrowed
  // camera tracks. No camera request should happen on return.
  await click('edit')
  await page.fill('#state', state)
  await page.check('#verified')
  await click('applyState')
  await click('openCam')
  await click('prepare')
  await click('record')
  await wait('markTimer')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  assert.equal(await live(), 'ended')
  assert.equal(await page.isVisible('#openCam'), true)
  assert.equal(await page.getAttribute('#clip', 'src'), null)
  assert.equal(await page.isVisible('#timeStatus'), false)
  assert.deepEqual(errors, [])
  console.log(
    'Passed automatic timing, callback skip, review, cancel, correction, JSON round trip, manual timing, four turns, file input, missed-lift recovery, gap suggestions and video download.',
  )
} catch (error) {
  // The page can be gone, and asking it for its text must not hide the first error.
  const text = await page
    .locator('main')
    .innerText()
    .catch(() => 'The page is gone, no text to show.')
  console.error(text, errors)
  // On macOS this Chrome answers to the same Dock icon as the user's own. A click
  // there brings it forward without a window, and Quit in the Dock ends it.
  if (page.isClosed()) console.error('Chrome closed during the test. Was it quit from the Dock?')
  throw error
} finally {
  console.log('Start manually presses ignored by the page: ' + ignored)
  await browser.close()
  server.close()
}
