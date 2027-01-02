import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, turn, FACES } from '../src/cube.js'
import { Solve } from '../src/offline/session.js'
import { diagnostics } from '../src/offline/diagnostics.js'
import { HandFrames } from '../src/offline/hands.js'
import { landmarks, mixed, scene } from './fixtures/desk-scene.js'
import { renderFree } from './fixtures/free-fixture.js'

const state = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const view = { size: 88, x: 320, y: 215, yaw: 31, pitch: 22 }
const image = renderFree(state, view)
const solve = () => new Solve({ state, pose: FACES, source: 'scan' }, () => {})

function pipeline() {
  let now = 0
  const sent = [],
    seen = [],
    timers = new Set()
  let failed = 0
  const host = {
    performance: { now: () => now },
    setTimeout(fn) {
      timers.add(fn)
      return fn
    },
    clearTimeout(fn) {
      timers.delete(fn)
    },
    Worker: class {
      postMessage(job, transfer) {
        sent.push(structuredClone(job, { transfer }))
      }
      terminate() {}
    },
  }
  const frames = new HandFrames(
    (data, w, h, t, hands) => seen.push([t, data[0], hands.length, sent.length]),
    () => failed++,
    host,
  )
  const worker = frames.worker
  worker.onmessage({ data: { ready: true } })
  return {
    frames,
    sent,
    seen,
    timers,
    failures: () => failed,
    submit(t) {
      now = t
      frames.send(Uint8ClampedArray.of(t, 0, 0, 255), 1, 1, t)
    },
    answer(index, t) {
      now = t
      worker.onmessage({ data: { ...sent[index], hands: [[]] } })
    },
  }
}

test('overload retains one newest preview, starts it before the desk check and never mixes pixels', () => {
  const p = pipeline()
  for (const t of [0, 16, 32, 48, 48]) p.submit(t)
  assert.equal(p.sent.length, 1)
  assert.equal(p.timers.size, 1)
  p.answer(0, 50)
  assert.deepEqual(
    p.sent.map((x) => x.atMs),
    [0, 48],
  )
  p.answer(1, 74)
  assert.deepEqual(p.seen, [
    [0, 0, 1, 2],
    [48, 48, 1, 2],
  ])
  assert.equal(p.frames.stats.replaced, 2)
  assert.equal(p.timers.size, 0)
  p.submit(80)
  p.submit(96)
  p.frames.close()
  p.answer(2, 100)
  assert.equal(p.frames.next, null)
  assert.equal(p.sent.length, 3)
  assert.equal(p.seen.length, 2)
  assert.equal(p.timers.size, 0)
})

test('a stall discards old queued pixels, a watchdog cancels both slots exactly once', () => {
  const p = pipeline()
  p.submit(0)
  p.submit(33)
  p.answer(0, 190)
  assert.equal(p.frames.stats.late, 1)
  assert.equal(p.frames.stats.expired, 1)
  assert.equal(p.sent.length, 1)
  p.submit(194)
  p.submit(210)
  const [timeout] = p.timers
  timeout()
  p.answer(1, 225)
  timeout()
  assert.equal(p.failures(), 1)
  assert.equal(p.timers.size, 0)
  assert.equal(p.seen.length, 0)
  assert.equal(p.frames.next, null)
})

test('stationary recheck uses current pixels, rejects a turn or cover, and reacquires after a pause', () => {
  const s = solve()
  const first = s.deskAnchor(image, 640, 360, 100)
  assert.ok(first)
  assert.deepEqual(s.deskAnchor(image, 640, 360, 133), first)
  assert.equal(s.rechecks, 1)
  assert.equal(s.deskAnchor(renderFree(turn(state, 'R'), view), 640, 360, 166), undefined)
  assert.equal(s.deskAnchor(new Uint8ClampedArray(image.length), 640, 360, 199), undefined)
  assert.equal(s.matchedAt, 133)
  assert.ok(s.deskAnchor(image, 640, 360, 350))
  assert.deepEqual(diagnostics(s).desk, { searches: 4, rechecks: 1, exposureChecks: 0 })
})

test('a stopped preview cancels Ready without waiting for a camera callback and ignores pending results', () => {
  const s = solve()
  s.metrics.observation(100, 120)
  s.matchedAt = 100
  s.phase = s.timer.phase = 'ready'
  s.timer.rest = { at: 20 }
  s.timer.desk = { width: 640, height: 360 }
  s.expire(280)
  assert.equal(s.phase, 'ready')
  s.expire(281)
  s.observe(image, 640, 360, 260, [])
  assert.equal(s.phase, 'prepare')
  assert.equal(s.timer.rest, null)
  assert.equal(s.timer.desk, null)
  assert.equal(s.matchedAt, -Infinity)
  assert.equal(s.timer.stats.readyLosses, 1)
  s.epoch = 50
  s.timer.start(350)
  s.begin(350, 'automatic')
  s.expire(410, true)
  assert.equal(s.phase, 'running')
  assert.equal(s.start, 350)
  assert.match(s.hint, /manually/)
})

// Ready with both hands at rest at 600, then the cube up in the hands.
function lifted(...views) {
  const s = new Solve({ state: mixed, pose: FACES, source: 'scan' }, () => {})
  s.epoch = 0
  s.timer.arm(0)
  const see = (t, options) => s.observe(scene(88, t, options).data, 640, 360, t, landmarks(options))
  for (let t = 50; t <= 600; t += 50) see(t, { tone: [38, 42, 44] })
  assert.equal(s.phase, 'ready')
  const up = { dx: 1.14, dy: -0.5, y: -0.9, tone: [38, 42, 44] }
  for (const t of views) see(t, up)
  return { s, see, up, down: { ...up, y: 0, dy: 0.4 } }
}

test('the clock runs from a candidate lift before it is confirmed, and returns to zero without one', () => {
  const { s, see, up, down } = lifted(650, 700, 750)
  assert.equal(s.phase, 'ready')
  assert.equal(s.start, null)
  const { since } = s
  assert.ok(since >= 600 && since <= 650, `${since}`)
  assert.match(s.hint, /^Keep the cube up/)
  assert.equal(s.clock(1000), 1000 - since)
  for (let t = 800; t <= 1400; t += 50) see(t, up)
  assert.equal(s.phase, 'running')
  assert.equal(s.start, since)
  assert.equal(s.clock(1500), 1500 - since)

  const back = lifted(650, 700, 750)
  for (let t = 800; t <= 1400; t += 50) back.see(t, down)
  assert.equal(back.s.phase, 'ready')
  assert.equal(back.s.start, null)
  assert.equal(back.s.clock(1500), 0)
  assert.match(back.s.hint, /^Pick the cube up/)
})

test('the clock of a candidate lift stops when the hands put the hidden cube down', () => {
  // Gripped, up from 750 to 900, and then hidden for 1,500 ms.
  const hidden = (after) => {
    const { s, see, up, down } = lifted()
    for (const t of [650, 700]) see(t, down)
    for (const t of [750, 800, 850, 900]) see(t, up)
    const { since } = s
    assert.ok(since >= 700 && since <= 750, `${since}`)
    const options = { up, down }[after]
    const shown = []
    for (let t = 950; t < 2450; t += 50) {
      see(t, { ...options, visible: false })
      shown.push(s.since)
    }
    assert.equal(s.phase, 'ready')
    return { s, see, up, down, since, shown }
  }
  const back = hidden('down')
  assert.deepEqual([...new Set(back.shown)], [null])
  assert.equal(back.s.clock(2450), 0)
  assert.match(back.s.hint, /^Pick the cube up/)
  for (let t = 2450; t <= 2900; t += 50) back.see(t, back.down)
  assert.deepEqual([back.s.phase, back.s.start, back.s.since], ['ready', null, null])
  // The next lift is told and timed on its own.
  back.see(2950, back.up)
  const { since } = back.s
  assert.ok(since >= 2900 && since <= 2950, `${since}`)
  for (let t = 3000; t <= 3700; t += 50) back.see(t, back.up)
  assert.equal(back.s.start, since)

  // Nothing says that a cube still up in the hands was put down.
  const stays = hidden('up')
  assert.deepEqual([...new Set(stays.shown)], [stays.since])
  for (let t = 2450; t <= 3100; t += 50) stays.see(t, stays.up)
  assert.equal(stays.s.start, stays.since)
})

test('a low lift starts from the session, which tells the timer how steeply the camera looks', () => {
  // Without the angle, this height could be a push along the desk.
  const { s, see, up } = lifted()
  for (let t = 650; t <= 2400; t += 50) see(t, { ...up, y: -0.26, dy: 0.14 })
  assert.equal(s.phase, 'running')
  assert.ok(s.start >= 600 && s.start <= 650, `${s.start}`)
})

test('a candidate lift ends with Ready, however the attempt leaves it', async () => {
  for (const [name, leave, phase] of [
    ['time marked by hand', (s) => s.markLater(), 'stopping'],
    ['manual start', (s) => s.begin(800, 'manual'), 'running'],
    ['camera closed', (s) => s.interrupted(), 'failed'],
    ['recorder failure', (s) => s.failure(new Error('codec')), 'failed'],
    ['new solve', (s) => s.close(), 'ready'],
  ]) {
    const { s } = lifted(650, 700, 750)
    assert.notEqual(s.since, null, name)
    s.capture = { stop: async () => new Blob(['video']), discard() {} }
    s.matchedAt = performance.now()
    const seen = []
    s.notify = () => seen.push(s.since)
    const left = leave(s)
    assert.equal(s.phase, phase, name)
    assert.equal(s.since, null, name)
    await left
    assert.ok(
      seen.every((since) => since === null),
      name,
    )
  }
})

test('the opening pose is that of the cube at rest, not as it is turned in the hands', async (t) => {
  const original = globalThis.Worker
  t.after(() => {
    if (original) globalThis.Worker = original
    else delete globalThis.Worker
  })
  const jobs = []
  globalThis.Worker = class {
    postMessage(job) {
      jobs.push(job)
    }
    terminate() {}
  }
  const { s, see, up } = lifted()
  const { pose } = s.initial
  const turned = { ...up, yaw: 31 + 90 }
  see(650, up)
  for (let t = 700; t <= 1500; t += 50) see(t, turned)
  assert.equal(s.phase, 'running')
  // The turned cube was matched in the hands.
  assert.notEqual(s.pose, pose)
  assert.equal(s.initial.pose, pose)
  s.blob = new Blob(['video'])
  s.media = { durationMs: 9000 }
  s.startMs = s.start
  s.endMs = 5000
  s.elapsed = s.endMs - s.startMs
  s.analyze()
  assert.equal(jobs.at(-1).options.initialPose, pose)
  s.unresolved('stopped')
  assert.equal(s.log.events[0].pose, pose)

  // Put back turned, with the hands away again: the new pose is the opening one.
  const back = lifted()
  for (let t = 650; t <= 800; t += 50) back.see(t, turned)
  assert.equal(back.s.initial.pose, pose)
  for (let t = 850; t <= 1700; t += 50) back.see(t, { tone: [38, 42, 44], yaw: 31 + 90 })
  assert.equal(back.s.start, null)
  assert.notEqual(back.s.initial.pose, pose)

  // A manual start is the cube as it is seen now.
  const manual = lifted()
  for (let t = 650; t <= 800; t += 50) manual.see(t, turned)
  manual.s.matchedAt = performance.now()
  manual.s.begin(850, 'manual')
  assert.equal(manual.s.initial.pose, manual.s.pose)
  assert.notEqual(manual.s.initial.pose, pose)
})

test('a pause in the preview keeps a candidate lift for 600 ms and then cancels Ready', () => {
  const { s, see, up } = lifted(650, 700, 750)
  const { since } = s
  s.expire(1350)
  assert.equal(s.phase, 'ready')
  for (let t = 1350; t <= 2000; t += 50) see(t, up)
  assert.equal(s.start, since)

  const lost = lifted(650, 700, 750).s
  lost.expire(1351)
  assert.equal(lost.phase, 'prepare')
  assert.equal(lost.clock(1400), 0)
  const stopped = lifted(650, 700, 750).s
  stopped.expire(760, true)
  assert.equal(stopped.phase, 'prepare')
  assert.equal(stopped.clock(800), 0)
})

test('attempt summary separates preview callback, video, and timing gaps with bounded age counts', () => {
  const s = solve()
  s.preview(10, { mediaTime: 1, missed: 5 })
  s.preview(55, { mediaTime: 1.04, missed: 1, captureTime: 15, presentationTime: 48 })
  s.preview(255, { mediaTime: 1.13, missed: 0 })
  s.metrics.observation(8, 35)
  s.metrics.observation(35, 72)
  s.metrics.observation(248, 275)
  const report = diagnostics(s)
  assert.equal(report.state, state)
  assert.equal(report.preview.missedPresentations, 1)
  assert.equal(report.preview.captureToCallback.n, 1)
  assert.equal(report.preview.captureToCallback.p95Ms, 40)
  assert.equal(report.preview.presentationToCallback.p95Ms, 7)
  assert.equal(report.preview.callbackInterval.maxMs, 200)
  assert.equal(Math.round(report.preview.videoInterval.maxMs), 90)
  assert.equal(report.preview.observationInterval.over180Ms, 1)
  assert.equal(report.preview.decisionAge.p95Ms, 37)
})

test('preparation can claim a prewarmed worker, fall back before lift, and preserve the recorder epoch', (t) => {
  const original = globalThis.Worker
  t.after(() => {
    if (original) globalThis.Worker = original
    else delete globalThis.Worker
  })
  globalThis.Worker = class {
    constructor(url, { name }) {
      this.name = name
    }
    terminate() {
      this.stopped = true
    }
  }
  const stream = {
    getVideoTracks: () => [
      { getSettings: () => ({ deviceId: 'secret', width: 1280, height: 720, frameRate: 60 }) },
    ],
  }
  const warm = HandFrames.warm()
  warm.worker.onmessage({ data: { ready: true, startupMs: 234 } })
  const s = new Solve({ state, pose: FACES }, () => {}, stream, warm)
  t.after(() => s.close())
  assert.equal(s.handFrames, warm)
  assert.equal(s.handFrames.worker.name, 'warm-gpu')
  assert.equal(s.handStats.startupMs, 234)
  assert.doesNotMatch(JSON.stringify(diagnostics(s)), /secret|deviceId/)
  s.epoch = 5
  s.timer.arm(5)
  s.timer.rest = { at: 0 }
  s.phase = s.timer.phase = 'ready'
  warm.worker.onmessage({ data: { error: 'GPU context lost' } })
  assert.equal(s.handStats.delegate, 'CPU')
  assert.equal(s.handFrames.worker.name, 'hands')
  assert.equal(s.phase, 'prepare')
  assert.equal(s.epoch, 5)
  assert.ok(s.timer.rest == null)
  assert.equal(s.failedGPU.delegate, 'GPU')
  s.handFrames.worker.onmessage({ data: { error: 'WASM unavailable' } })
  assert.equal(s.handFrames, null)
  assert.match(s.warning, /color detection/)
  const cold = HandFrames.warm()
  const ignored = cold.worker
  const immediate = new Solve({ state, pose: FACES }, () => {}, stream, cold)
  t.after(() => immediate.close())
  assert.equal(ignored.stopped, true)
  ignored.onmessage({ data: { ready: true } })
  assert.equal(immediate.handStats.delegate, 'CPU')
  assert.equal(immediate.handFrames.ready, false)
})
