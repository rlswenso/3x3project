// The real solve panel on a simulated page. Real are the attempt, both saved
// files and the reader that reopens them; the recorder and workers are not.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, test } from 'node:test'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { readAttempt } from '../src/offline/diagnostics.js'
import { inspect } from '../src/offline/media.js'
import { draftLog } from '../src/offline/record.js'
import { DEFAULT } from '../src/vision/colors.js'
import { landmarks, mixed, scene } from './fixtures/desk-scene.js'
import { Element } from './fixtures/element.js'
import { recording } from './fixtures/empty-video.js'

let downloads = [],
  workers = [],
  questions = []
class Control extends Element {
  click() {
    if (this.download) downloads.push({ name: this.download, blob: urls.get(this.href) })
  }
}
const body = new Element()
const elements = new Map()
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, new Control())
    body.append(elements.get(id))
  }
  return elements.get(id)
}
const stored = new Map()
const urls = new Map()
const pageEvents = new Map()
const fakes = {
  document: {
    getElementById: element,
    querySelector: (key) => (key === 'main[data-solve]' ? null : element(key.replace('#', ''))),
    createElement: () => new Control(),
  },
  window: {
    matchMedia: () => ({ matches: true }),
    addEventListener: (name, run) => pageEvents.set(name, run),
  },
  navigator: {},
  sessionStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) },
  requestAnimationFrame: () => 1,
  cancelAnimationFrame() {},
  confirm: (question) => questions.push(question) > 0,
  Worker: class {
    constructor() {
      workers.push(this)
    }
    postMessage(job) {
      this.job = job
    }
    terminate() {}
  },
  VideoDecoder: class {
    static isConfigSupported = async () => ({ supported: true })
  },
}
for (const [name, value] of Object.entries(fakes))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
URL.createObjectURL = (blob) => {
  const url = 'blob:' + urls.size
  urls.set(url, blob)
  return url
}
URL.revokeObjectURL = () => {}
// Releasing a download or waiting for the hand model must not keep the test
// process open.
const later = globalThis.setTimeout
globalThis.setTimeout = (run, ms, ...args) => {
  const timer = later(run, ms, ...args)
  if (ms >= 5000) timer.unref()
  return timer
}
const { solvePanel } = await import('../src/ui/solve.js')

const state = turn(SOLVED, 'R')
const track = { getSettings: () => ({ width: 640, height: 360, frameRate: 30, resizeMode: 'none' }) }
const camera = { status: 'live', video: { srcObject: { getVideoTracks: () => [track] } } }
const analyses = () => workers.filter((w) => w.job?.blob)
const shown = (id) => !element(id).hidden
const until = async (done) => {
  for (let i = 0; !done() && i < 100; i++) await new Promise((resolve) => later(resolve, 5))
  assert.ok(done())
}

let panel
function open({ state: scanned = state } = {}) {
  const scan = { state: scanned, pose: FACES, source: 'scan', colors: DEFAULT }
  let initial = scan
  const calls = { rescans: 0, scanAgain: () => (initial = scan) }
  const render = () => (panel.current ? panel.draw() : panel.standby())
  const reset = () => {
    initial = null
    calls.rescans++
    render()
  }
  panel = solvePanel(camera, () => initial, render, reset, false)
  return calls
}
function gather(on) {
  element('gather').checked = on
  element('gather').onchange()
}
// Prepare, lift at 400 ms, and be ready for the end 1.5 s later.
async function solve(frames) {
  element('prepare').onclick()
  const s = panel.current
  const video = await recording(frames)
  s.capture = { stop: async () => video, discard() {} }
  Object.assign(s, { phase: 'running', epoch: 600, start: 1000, startMs: 400, method: 'automatic' })
  return { s, video }
}
// A repeated save asks for the video first.
const pair = async () => {
  const [report, video] = downloads.splice(0).sort((a, b) => a.name.localeCompare(b.name))
  return { report, video, data: JSON.parse(await report.blob.text()) }
}
afterEach(() => {
  panel.current?.close()
  downloads = []
  workers = []
  questions = []
  stored.clear()
})

test('with the switch off a finished solve is analyzed as before', async () => {
  open()
  assert.equal(element('gather').checked, false)
  const { s, video } = await solve()
  await s.finish(2500, 'automatic')
  assert.equal(s.phase, 'analysis')
  assert.equal(analyses().length, 1)
  assert.equal(analyses()[0].job.blob, video)
  assert.ok(shown('saveVideo') && shown('reviewActions') && shown('cancelAnalysis'))
  assert.ok(!shown('saveRecording') && !shown('analyzeNow'))
  assert.equal(element('saveVideo').nextElementSibling, element('saveDiagnostics'))
})

for (const [how, end] of [
  ['by itself', (s) => s.finish(2500, 'automatic')],
  ['by Finish manually', (s) => s.finish(2500, 'manual')],
])
  test(`data gathering: a solve that ends ${how} is not analyzed, and saves what the normal flow saves`, async () => {
    // The normal flow first: its pair is saved while the analysis runs.
    open()
    const normal = await solve()
    await end(normal.s)
    await until(() => shown('saveDiagnostics'))
    element('saveDiagnostics').onclick()
    element('saveVideo').onclick()
    const usual = await pair()
    normal.s.close()
    workers = []

    const calls = open()
    gather(true)
    const { s, video } = await solve()
    await end(s)
    await until(() => !element('saveRecording').disabled)
    assert.equal(s.phase, 'held')
    assert.equal(analyses().length, 0)
    assert.ok(shown('saveRecording') && shown('analyzeNow') && shown('newSolve'))
    assert.ok(!shown('reviewActions') && !shown('cancelAnalysis'))

    element('saveRecording').onclick()
    assert.equal(downloads.length, 2)
    const held = await pair()
    const [, stamp] = held.report.name.match(/^diagnostics-(\d{4}-.*Z)\.json$/)
    assert.equal(held.video.name, 'solve-' + stamp + '.webm')
    assert.equal(held.video.blob, video)
    const reopened = readAttempt(held.data, await inspect(held.video.blob))
    assert.deepEqual(reopened, readAttempt(usual.data, await inspect(usual.video.blob)))
    assert.equal(reopened.initial.state, state)
    assert.deepEqual([reopened.startMs, reopened.endMs], [400, 1900])
    assert.equal(analyses().length, 0)

    // Saved: on to the next scan without a question.
    element('newSolve').onclick()
    assert.deepEqual(questions, [])
    assert.equal(panel.current, null)
    assert.equal(calls.rescans, 1)
    assert.ok(!shown('saveRecording') && !shown('analyzeNow'))
  })

test('data gathering: Analyze now runs the normal analysis, and an unsaved solve is not dropped silently', async () => {
  open()
  gather(true)
  const { s, video } = await solve()
  await s.finish(2500, 'automatic')
  await until(() => s.kept)
  element('analyzeNow').onclick()
  assert.equal(s.phase, 'analysis')
  assert.equal(analyses().length, 1)
  const { blob, options } = analyses()[0].job
  assert.equal(blob, video)
  assert.deepEqual([options.initialState, options.startMs, options.endMs], [state, 400, 1900])
  assert.ok(shown('cancelAnalysis') && shown('saveVideo') && !shown('saveRecording'))
  assert.equal(element('saveVideo').nextElementSibling, element('saveDiagnostics'))
  // Correcting the times afterwards analyzes again, as in the normal flow.
  element('cancelAnalysis').onclick()
  assert.equal(s.phase, 'review')
  s.trim(300, 1700)
  assert.equal(s.phase, 'analysis')
  s.close()

  open()
  const next = await solve()
  await next.s.finish(2500, 'automatic')
  await until(() => next.s.kept)
  element('newSolve').onclick()
  assert.deepEqual(questions, ['Discard this recording? Save it first if needed.'])
})

test('data gathering: a missed lift is marked by hand and then kept, not analyzed', async () => {
  open()
  gather(true)
  const { s } = await solve()
  Object.assign(s, { phase: 'ready', start: null, startMs: undefined, method: undefined })
  await s.markLater()
  assert.equal(s.phase, 'trim')
  assert.equal(element('analyze').textContent, 'Use these times')
  s.trim(300, 1700)
  await until(() => s.kept)
  assert.equal(s.phase, 'held')
  assert.equal(analyses().length, 0)
  element('saveRecording').onclick()
  const { data, video } = await pair()
  const reopened = readAttempt(data, await inspect(video.blob))
  assert.deepEqual([reopened.startMs, reopened.endMs, reopened.source], [300, 1700, 'manual'])
})

test('the switch lasts for the page session and may change until the solve ends', async () => {
  open()
  gather(true)
  element('gather').checked = false
  open()
  assert.equal(element('gather').checked, true)
  const { s } = await solve()
  assert.equal(s.hold, true)
  gather(false)
  await s.finish(2500, 'automatic')
  assert.equal(s.phase, 'analysis')
  // Too late for this one.
  gather(true)
  assert.equal(s.phase, 'analysis')
  assert.equal(s.hold, false)
})

// What Chrome does when the user blocks cookies.
test('blocked storage leaves the page working, with the switch kept in memory', async (t) => {
  const usual = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  t.after(() => Object.defineProperty(globalThis, 'sessionStorage', usual))
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      throw new DOMException('Access is denied for this document.', 'SecurityError')
    },
  })
  element('gather').checked = true
  open()
  assert.equal(element('gather').checked, false)
  gather(true)
  const { s } = await solve()
  await s.finish(2500, 'automatic')
  await until(() => s.kept)
  assert.equal(s.phase, 'held')
  element('newSolve').onclick()
  assert.equal(element('gather').checked, true)
})

async function held(frames) {
  const made = await solve(frames)
  await made.s.finish(2500, 'automatic')
  await until(() => made.s.kept)
  return made
}

test('a requested download is not called certain, and can be repeated until the next recording starts', async () => {
  const calls = open()
  gather(true)
  const { s, video } = await held()
  element('saveRecording').onclick()
  const first = await pair()
  const hint = element('notice').textContent
  for (const name of [first.report.name, first.video.name]) assert.ok(hint.includes(name), hint)
  assert.match(hint, /Check that both arrived/)
  // The browser may have dropped the video, which the page cannot see.
  assert.equal(element('saveRecording').disabled, false)
  assert.ok(!shown('saveAgain'))
  element('newSolve').onclick()
  assert.deepEqual(questions, [])
  assert.equal(s.blob, null)
  const again = async () => {
    assert.ok(shown('saveAgain'))
    element('saveAgain').onclick()
    const { report, video: copy, data } = await pair()
    assert.deepEqual([report.name, copy.name], [first.report.name, first.video.name])
    assert.equal(copy.blob, video)
    assert.deepEqual(data, first.data)
  }
  await again()
  assert.match(element('privacy').textContent, /Temporary video/)

  // The next solve is prepared, but nothing is recorded yet.
  calls.scanAgain()
  element('prepare').onclick()
  await again()
  const next = panel.current
  next.epoch = 600
  next.update('ready')
  assert.ok(!shown('saveAgain'))
})

// Chrome may let only the first download of a click through.
test('with one download per click, a second save brings the missing video', async () => {
  for (const second of ['saveRecording', 'saveAgain']) {
    open()
    gather(true)
    const { video } = await held()
    const arrived = []
    const click = (id) => {
      element(id).onclick()
      arrived.push(downloads.splice(0)[0])
    }
    click('saveRecording')
    if (second === 'saveAgain') element('newSolve').onclick()
    click(second)
    const [report, copy] = arrived
    const [, stamp] = report.name.match(/^diagnostics-(.*Z)\.json$/)
    assert.equal(copy.name, 'solve-' + stamp + '.webm')
    assert.equal(copy.blob, video)
    const { startMs, endMs } = readAttempt(JSON.parse(await report.blob.text()), await inspect(copy.blob))
    assert.deepEqual([startMs, endMs], [400, 1900])
  }
})

test('the saved pair is offered while another video is open', async () => {
  const calls = open()
  gather(true)
  const { video } = await held()
  element('saveRecording').onclick()
  assert.ok(!shown('saveAgain'))
  element('newSolve').onclick()
  calls.scanAgain()
  element('videoFile').files = [await recording()]
  element('videoFile').onchange()
  await until(() => panel.current.phase === 'trim')
  assert.ok(shown('saveAgain'))
  downloads = []
  element('saveAgain').onclick()
  assert.equal((await pair()).video.blob, video)
  element('newSolve').onclick()
  assert.ok(shown('saveAgain'))
})

test('the switch is disabled while it cannot change what happens to the solve', async () => {
  open()
  gather(true)
  const off = () => !!element('gather').disabled
  const { s, video } = await solve()
  s.notify()
  assert.equal(off(), false)
  let stopped
  s.capture = { stop: () => new Promise((resolve) => (stopped = resolve)), discard() {} }
  const done = s.finish(2500, 'automatic')
  assert.equal(s.phase, 'stopping')
  assert.equal(off(), true)
  stopped(video)
  await done
  await until(() => s.kept)
  assert.equal(off(), false)
  s.close()

  open()
  const marked = (await solve()).s
  Object.assign(marked, { phase: 'ready', start: null, startMs: undefined, method: undefined })
  const loading = marked.markLater()
  assert.equal(off(), true)
  await loading
  assert.equal(marked.phase, 'trim')
  assert.equal(off(), true)
  element('newSolve').onclick()
  assert.equal(off(), false)
})

const ASK = {
  recording: 'Discard this recording? Save it first if needed.',
  unfit: 'Discard this recording? The saved files may not open together again.',
  attempt: 'Discard this attempt and any temporary video? Save the log first if needed.',
  analysis: 'Stop the analysis and discard this attempt? Save it first if needed.',
}
const finishAnalysis = (s) =>
  s.worker.onmessage({
    data: {
      media: { ...s.media, frames: 40, fps: 30, maxGapMs: 33, duplicatePts: 0 },
      stats: { analyzed: 30 },
      wallMs: 9,
      log: draftLog(s.initial, s.elapsed, s.source, 'Unclear'),
    },
  })

test('once an analysis was started, a saved pair no longer skips the question', async () => {
  for (const [after, question] of [
    [() => {}, ASK.analysis],
    [finishAnalysis, ASK.attempt],
    [() => element('cancelAnalysis').onclick(), ASK.attempt],
  ]) {
    open()
    gather(true)
    const { s } = await held()
    element('saveRecording').onclick()
    element('analyzeNow').onclick()
    after(s)
    element('newSolve').onclick()
    assert.deepEqual(questions.splice(0), [question])
    // The user agreed to discard the video, so no copy of it may stay behind.
    assert.equal(panel.current, null)
    assert.ok(!shown('saveAgain'))
    assert.match(element('privacy').textContent, /Local only · No audio/)
  }
})

test('a saved pair that may not reopen is not dropped without a question', async () => {
  open()
  gather(true)
  // 1.4 s of pictures for a finish at 1.9 s.
  const { s } = await held(42)
  element('saveRecording').onclick()
  const { data } = await pair()
  assert.throws(() => readAttempt(data, s.media), /Invalid lift or set-down/)
  element('newSolve').onclick()
  assert.deepEqual(questions.splice(0), [ASK.unfit])

  open()
  const next = await held(42)
  element('saveRecording').onclick()
  element('analyzeNow').onclick()
  finishAnalysis(next.s)
  assert.equal(next.s.phase, 'review')
  element('newSolve').onclick()
  assert.deepEqual(questions, [ASK.attempt])
})

test('Remove video also releases the saved copy of that video, but not of another solve', async () => {
  const calls = open()
  gather(true)
  const { s } = await held()
  element('saveRecording').onclick()
  element('analyzeNow').onclick()
  finishAnalysis(s)
  element('remove').onclick()
  assert.match(element('notice').textContent, /Video released/)
  assert.match(element('privacy').textContent, /Local only · No audio/)
  element('newSolve').onclick()
  assert.ok(!shown('saveAgain'))
  downloads = []
  element('saveAgain').onclick()
  assert.equal(downloads.length, 0)

  calls.scanAgain()
  const saved = await held()
  element('saveRecording').onclick()
  element('newSolve').onclick()
  calls.scanAgain()
  element('videoFile').files = [await recording()]
  element('videoFile').onchange()
  await until(() => panel.current.phase === 'trim')
  panel.current.trim(300, 1700)
  element('cancelAnalysis').onclick()
  element('remove').onclick()
  element('newSolve').onclick()
  assert.ok(shown('saveAgain'))
  downloads = []
  element('saveAgain').onclick()
  assert.equal(downloads[0].blob, saved.video)
})

test('the question names only what exists', async () => {
  // Still recording: nothing can be saved yet.
  open()
  gather(true)
  const ready = (await solve()).s
  Object.assign(ready, { phase: 'ready', start: null, startMs: undefined, method: undefined })
  element('newSolve').onclick()
  assert.deepEqual(questions.splice(0), ['Discard this recording?'])

  // The recorder failed at the finish: a time and a log, but no video.
  open()
  const { s } = await solve()
  s.capture = { stop: () => Promise.reject(Error('Recording did not finish.')), discard() {} }
  await s.finish(2500, 'automatic')
  assert.equal(s.phase, 'review')
  assert.ok(!s.blob && s.log)
  element('newSolve').onclick()
  assert.deepEqual(questions, ['Discard this attempt? Save the log first if needed.'])
})

test('leaving the page drops the saved pair and its button together', async () => {
  for (const nextPrepared of [false, true]) {
    const calls = open()
    gather(true)
    await held()
    element('saveRecording').onclick()
    element('newSolve').onclick()
    if (nextPrepared) {
      calls.scanAgain()
      element('prepare').onclick()
    }
    assert.ok(shown('saveAgain'))
    // Chrome may show this same page again from its back/forward cache.
    pageEvents.get('pagehide')({ persisted: true })
    pageEvents.get('pageshow')?.({ persisted: true })
    assert.ok(!shown('saveAgain'))
    assert.match(element('privacy').textContent, /Local only · No audio/)
  }
})

// They appear where Finish manually was, so a fast second click would land on them.
test('Analyze now and Next solve take no click in the moment they appear', async () => {
  const off = () => [!!element('analyzeNow').disabled, !!element('newSolve').disabled]
  open()
  gather(true)
  const { s } = await held()
  assert.ok(shown('analyzeNow') && shown('newSolve'))
  assert.deepEqual(off(), [true, true])
  assert.equal(element('saveRecording').disabled, false)
  await until(() => !element('newSolve').disabled)
  assert.deepEqual(off(), [false, false])
  s.notify()
  assert.deepEqual(off(), [false, false])
  s.close()

  // A solve that is analyzed right away never waits, not even after one that did.
  const calls = open()
  await held()
  element('newSolve').onclick()
  calls.scanAgain()
  gather(false)
  const next = await solve()
  await next.s.finish(2500, 'manual')
  assert.equal(next.s.phase, 'analysis')
  assert.ok(shown('newSolve') && !element('newSolve').disabled)
})

test('the page uses one spelling of analyze', async () => {
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  assert.match(page, />Analyze now</)
  assert.doesNotMatch(page, /analys(e|ing)\b/i)
})

// The start rule and the recorder together, on drawn pictures of the cube and
// both hands. The pictures run ahead of the page clock, so none is too old.
async function filmed(t, on) {
  const clips = []
  const video = await recording(150)
  const fake = {
    MediaStream: class {},
    MediaRecorder: class {
      static isTypeSupported = () => true
      state = 'inactive'
      constructor() {
        clips.push(this)
      }
      start() {
        this.state = 'recording'
        this.onstart({ timeStamp: performance.now() })
      }
      stop() {
        this.state = 'inactive'
        this.ondataavailable({ data: video })
        this.onstop()
      }
    },
  }
  for (const [name, value] of Object.entries(fake)) {
    globalThis[name] = value
    t.after(() => delete globalThis[name])
  }
  Object.assign(track, { readyState: 'live', enabled: true })
  open({ state: mixed })
  gather(on)
  element('prepare').onclick()
  const s = panel.current
  const from = performance.now()
  const see = (first, last, options) => {
    const view = { tone: [38, 42, 44], ...options }
    for (let at = first; at <= last; at += 50)
      s.observe(scene(88, at, view).data, 640, 360, from + at, landmarks(view))
  }
  see(50, 300)
  await until(() => s.epoch != null)
  see(350, 1000)
  assert.equal(s.phase, 'ready')
  return { s, see, clips, sinceEpoch: (at) => from + at - s.epoch }
}
const up = { dx: 1.14, dy: -0.5, y: -0.9 }
const down = { dx: 1.14, dy: 0.12 }

for (const on of [false, true])
  test(`data gathering ${on ? 'on' : 'off'}: only a confirmed lift starts a solve, timed and saved from when the cube left the desk`, async (t) => {
    const { s, see, clips, sinceEpoch } = await filmed(t, on)
    assert.equal(s.hold, on)
    assert.equal(clips.length, 1)
    const idle = () => {
      assert.equal(s.phase, 'ready')
      assert.deepEqual([s.start, s.startMs, s.elapsed, s.blob], [null, undefined, null, undefined])
      assert.deepEqual([clips.length, clips[0].state, analyses().length], [1, 'recording', 0])
      for (const id of ['saveRecording', 'analyzeNow', 'finishTimer', 'saveVideo'])
        assert.ok(!shown(id), id)
      assert.ok(shown('markTimer') && !element('gather').disabled)
    }
    // Up for a moment, and put back.
    see(1050, 1200, up)
    idle()
    assert.equal(element('trackStatus').textContent, 'Starting…')
    assert.ok(element('timer').classList.contains('pending'))
    see(1250, 1500, down)
    idle()
    assert.equal(element('trackStatus').textContent, 'Ready')
    assert.ok(!element('timer').classList.contains('pending'))
    assert.equal(element('timer').textContent, '00:00.000')

    // Up to stay: the cube leaves the desk between the pictures at 1500 and 1550.
    see(1550, 2300, up)
    assert.equal(s.phase, 'running')
    assert.ok(s.startMs >= sinceEpoch(1500) && s.startMs <= sinceEpoch(1550), `${s.startMs}`)
    assert.equal(element('trackStatus').textContent, 'Timing')
    see(2350, 2600, down)
    see(2650, 3100)
    await until(() => (on ? s.kept : s.phase === 'analysis' && s.media))
    assert.equal(s.source, 'automatic')
    assert.ok(s.endMs >= sinceEpoch(2300) && s.endMs <= sinceEpoch(2450), `${s.endMs}`)
    assert.deepEqual([clips.length, clips[0].state, analyses().length], [1, 'inactive', on ? 0 : 1])

    // The pair saved before any analysis has answered carries that start.
    downloads = []
    if (on) element('saveRecording').onclick()
    else {
      element('saveDiagnostics').onclick()
      element('saveVideo').onclick()
    }
    const { data, video } = await pair()
    assert.deepEqual([data.fromMs, data.toMs], [s.startMs, s.endMs])
    assert.deepEqual([data.startMethod, data.finishMethod], ['automatic', 'automatic'])
    assert.equal(data.timer.readyEntries, 1)
    const reopened = readAttempt(data, await inspect(video.blob))
    assert.deepEqual([reopened.startMs, reopened.endMs], [s.startMs, s.endMs])
    // And so does the analysis, whose statistics count from it.
    if (on) element('analyzeNow').onclick()
    assert.equal(analyses().length, 1)
    assert.equal(analyses()[0].job.options.startMs, s.startMs)
  })

test('data gathering: leaving during an unconfirmed lift keeps no solve that was not marked', async (t) => {
  const marked = await filmed(t, true)
  marked.see(1050, 1200, up)
  assert.notEqual(marked.s.since, null)
  element('markTimer').onclick()
  await until(() => marked.s.phase === 'trim')
  assert.deepEqual([marked.s.start, marked.s.since, marked.s.elapsed], [null, null, null])
  assert.ok(!shown('saveRecording'))
  assert.equal(element('timer').textContent, '00:00.000')
  marked.s.trim(300, 1700)
  await until(() => marked.s.kept)
  assert.equal(element('timer').textContent, '00:01.400')
  assert.equal(analyses().length, 0)
  marked.s.close()

  const left = await filmed(t, true)
  left.see(1050, 1200, up)
  element('newSolve').onclick()
  assert.deepEqual(questions, ['Discard this recording?'])
  assert.equal(panel.current, null)
  assert.ok(!shown('saveAgain') && !shown('saveRecording'))
})
