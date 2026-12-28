import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, regrip, turn, project } from '../src/cube.js'
import { turnSummary } from '../src/offline/record.js'
import { replay } from '../src/trial.js'
import { Reconstructor } from '../src/offline/reconstruct.js'
import { renderFree } from './fixtures/free-fixture.js'
import { degrade } from './fixtures/degrade.js'

const mixed = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const width = 640
const height = 360
const frameMs = 1000 / 30
const time = (i) => 1200.25 + i * frameMs + Math.sin(i) * 1.5
const hidden = new Uint8ClampedArray(width * height * 4)

function analyze(frames, options = {}) {
  const engine = new Reconstructor({
    initialState: mixed,
    startMs: time(0),
    endMs: time(frames.length - 1),
    source: 'automatic',
    ...options,
  })
  for (const [i, pixels] of frames.entries()) {
    if (pixels) engine.push(pixels, width, height, time(i))
  }
  const result = engine.finish()
  const { log } = result
  assert.deepEqual(Object.keys(log).sort(), ['elapsedMs', 'events', 'initialState'])
  assert.equal(log.events[0].atMs, 0)
  assert.equal(log.events[0].type, 'pose')
  assert.deepEqual(log.events.at(-1), {
    type: 'finish',
    atMs: log.elapsedMs,
    source: options.source ?? 'automatic',
    verified: false,
  })
  let last = 0
  for (const event of log.events) {
    assert.ok(Number.isInteger(event.atMs) && event.atMs >= last)
    last = event.atMs
  }
  return result
}

function moving(state, action, degrees, i, render = renderFree) {
  return render(state, {
    action,
    degrees,
    x: 300 + Math.sin(i / 7) * 18,
    y: 180 + Math.cos(i / 5) * 7,
    size: 132,
    yaw: 31,
    pitch: 26,
    roll: 7,
    seed: i + 1,
    noise: 3,
    blur: 1,
    seam: 0.033,
    shadow: 0.7,
  })
}

// Continuous sequence. Only the final action has a stationary tail.
// Script and reference state stay on this side of the pixel interface.
function sequence(script, { start = mixed, step = 15, render } = {}) {
  let state = start
  const frames = []
  const frame = (action = '', angle = 0) => frames.push(moving(state, action, angle, frames.length, render))
  for (let i = 0; i < 5; i++) frame()
  const ends = []
  for (const move of script) {
    const end = move.endsWith('2') ? 180 : 90
    const sign = move.endsWith("'") ? -1 : 1
    for (let i = step; i <= end; i += step) frame(move[0], sign * i)
    ends.push(frames.length - 1)
    state = turn(state, move)
  }
  for (let i = 0; i < 8; i++) frame()
  return { frames, state, ends }
}

function assertSequence(script, options = {}) {
  const moves = script.split(' ')
  const { frames, state } = sequence(moves, options)
  const { log } = analyze(frames, { initialState: options.start ?? mixed })
  assert.deepEqual(
    log.events.slice(1, -1).map((e) => e.move ?? e.reason),
    moves,
  )
  assert.equal(replay(log).state, state)
  assert.equal(replay(log).complete, true)
}

test('translation, variable presentation times and camera noise keep the cube intact', () => {
  const { frames } = sequence([])
  const { log, stats } = analyze(frames, { initialPose: null })
  assert.equal(stats.initialVerified, true)
  assert.equal(log.events[0].pose, FACES)
  assert.equal(log.events.length, 2)
  assert.equal(replay(log).state, mixed)
})

test('no dwell between outer turns on a mixed cube, with inverses and half turns', () => {
  assertSequence("R U R' U'")
  assertSequence('R B L F U D')
  assertSequence("R2 U L2 F' B2")
})

test('later frames disambiguate a slow half turn from the same prefix ending in a quarter turn', () => {
  assertSequence('L2', { step: 5 })
  assertSequence('L', { step: 5 })
  assertSequence('R2', { step: 5, start: SOLVED })
})

test('a weak onset after a slow front turn can be confirmed without sampling exact alignment', () => {
  const frames = []
  let state = mixed
  const sample = (name = '', angle = 0) => frames.push(moving(state, name, angle, frames.length))
  for (let i = 0; i < 5; i++) sample()
  for (let i = 0; i < 30; i++) sample('F', 1.6 + 3 * i)
  state = turn(state, 'F')
  for (let i = 0; i < 30; i++) sample('U', -1.6 - 3 * i)
  state = turn(state, "U'")
  for (let i = 0; i < 8; i++) sample()
  const { log } = analyze(frames)
  assert.deepEqual(
    log.events.slice(1, -1).map((e) => e.move ?? e.reason),
    ['F', "U'"],
  )
  assert.equal(replay(log).state, state)
})

test('defocus, illumination gradient, sensor noise and busy background', () => {
  assertSequence("R U R' U'", { render: degrade })
})

test('a briefly covered center during pickup needs a second view before confirming motion', () => {
  function lift(count, first = 5) {
    return Array.from({ length: 26 }, (_, i) =>
      renderFree(mixed, {
        x: 260 + 4 * i,
        y: 152 + i,
        size: 120,
        action: 'R',
        degrees: Math.min(90, Math.max(0, (i - 11) * 15)),
        paintCenter: (face, u, v) => {
          if (face === 1 && i >= first && i < first + count) return [170, 121, 92]
          if (!face && Math.abs(u) < 0.22 && Math.abs(v) < 0.22) return [20, 30, 178]
          return null
        },
      }),
    )
  }
  for (const count of [1, 3]) {
    const { log, stats } = analyze(lift(count))
    assert.equal(stats.bridged, count)
    assert.deepEqual(
      log.events.slice(1, -1).map((e) => e.move),
      ['R'],
    )
  }
  assert.equal(analyze(lift(3, 13)).log.events[1].move, 'R')
  assertGap(lift(8))
  assertGap(lift(3).slice(0, 8))
})

test('a sustained single-face view cannot exclude a hidden back turn', () => {
  const still = renderFree(mixed)
  const front = Array.from({ length: 13 }, (_, i) =>
    renderFree(mixed, {
      yaw: 0,
      pitch: 0,
      action: 'B',
      degrees: Math.min(90, i * 15),
    }),
  )
  assertGap([still, still, ...front, ...Array(6).fill(still)])
})

test('whole cube rotations establish poses without permuting stickers', () => {
  for (const axis of 'xyz') {
    for (const end of [90, -90, 180]) {
      const frames = Array.from({ length: 25 }, (_, i) =>
        renderFree(mixed, {
          action: axis,
          degrees: Math.sign(end) * Math.min(Math.abs(end), 15 * Math.max(0, i - 4)),
        }),
      )
      const { log } = analyze(frames)
      const name = axis + (end === 180 ? '2' : end < 0 ? "'" : '')
      assert.deepEqual(
        log.events.slice(1, -1).map((e) => e.rotation ?? e.reason),
        [name],
      )
      assert.equal(replay(log).state, mixed)
      assert.equal(replay(log).pose, regrip(FACES, name))
      assert.equal(turnSummary(log), '0.00 HTM/s')
    }
  }
})

test('a layer leaving immediately after a regrip still uses its original center name', () => {
  const pose = regrip(FACES, 'y')
  const frames = Array.from({ length: 11 }, (_, i) =>
    renderFree(mixed, { action: 'y', degrees: Math.max(0, i - 4) * 15 }),
  )
  // After y, the face facing the camera is the original R.
  for (let i = 1; i <= 14; i++)
    frames.push(renderFree(project(mixed, pose), { action: 'F', degrees: Math.min(i * 15, 90) }))
  const { log } = analyze(frames)
  assert.deepEqual(
    log.events.slice(1, -1).map((e) => e.rotation ?? e.move),
    ['y', 'R'],
  )
  assert.equal(replay(log).pose, pose)
  assert.equal(replay(log).state, turn(mixed, 'R'))
})

// Fixed-center R2 projects onto different faces as the grip changes. The
// reader sees only pixels and timestamps, including a short final rest.
function regrippedHalf(start, step, jump = false) {
  const middle = regrip(start, 'y')
  const final = regrip(middle, 'x')
  const frames = []
  const show = (state, pose, action = '', degrees = 0) => {
    const view = { action, degrees, seed: frames.length + 12, noise: 3 }
    frames.push(renderFree(project(state, pose), view))
  }
  for (let i = 0; i < 5; i++) show(mixed, start)
  for (let angle = step; angle <= 90; angle += step) show(mixed, start, 'y', angle)
  const face = FACES[middle.indexOf('R')]
  for (let angle = step; angle <= 180; angle += step) show(mixed, middle, face, angle)
  const after = turn(mixed, 'R2')
  if (!jump) for (let angle = step; angle <= 90; angle += step) show(after, middle, 'x', angle)
  for (let i = 0; i < (jump ? 14 : 5); i++) show(after, final)
  const pts = (i) => (i * 1000) / 60
  const engine = new Reconstructor({
    initialState: mixed,
    startMs: 0,
    endMs: Math.round(pts(frames.length - 1)),
  })
  frames.forEach((data, i) => engine.push(data, width, height, pts(i)))
  return { ...engine.finish(), middle, final, after }
}

test('at 60 fps a regrip during half-turn confirmation keeps its own timestamp and fixed centers', () => {
  for (const start of [FACES, regrip(FACES, 'z')])
    for (const step of [15, 18]) {
      const { log, stats, middle, final, after } = regrippedHalf(start, step)
      assert.deepEqual(
        log.events.slice(1, -1).map((e) => e.rotation ?? e.move ?? e.reason),
        ['y', 'R2', 'x'],
      )
      assert.equal(replay(log, 1).pose, middle)
      assert.equal(replay(log, 1).state, mixed)
      assert.equal(replay(log, 2).state, after)
      assert.equal(replay(log).pose, final)
      assert.equal(replay(log).state, after)
      assert.equal(stats.moves, 1)
      assert.equal(stats.regrips, 2)
      assert.equal(log.events[3].atMs, Math.round(((4 + 360 / step) * 1000) / 60))
      assert.equal(turnSummary(log), 'R2 · ' + (1000 / log.elapsedMs).toFixed(2) + ' HTM/s')
    }
})

test('a whole-grip jump without intermediate views cannot certify the adjoining layer motion', () => {
  const { log } = regrippedHalf(FACES, 15, true)
  assert.equal(replay(log).gap, true)
  assert.equal(turnSummary(log), 'Rate unavailable')
  assert.equal(replay(log).state, mixed)
})

function assertGap(frames, options) {
  const { log } = analyze(frames, options)
  assert.deepEqual(
    log.events.map((e) => e.type),
    ['pose', 'gap', 'finish'],
  )
  assert.equal(log.events[1].lastConfirmedIndex, 0)
  assert.equal(replay(log).gap, true)
  assert.equal(replay(log).state, mixed)
  return log
}

test('unseen turn, repeated static intermediate, reversal, wide turn and slice remain unconfirmed', () => {
  for (const [action, angles] of [
    ['R', [90]],
    ['R', [30, 30, 30, 90]],
    ['R', [15, 30, 45, 30, 15, 0]],
    ['M', [15, 30, 45, 60, 75, 90]],
    ['Rw', [15, 30, 45, 60, 75, 90]],
  ]) {
    const frames = [0, 0, 0, ...angles, ...Array(8).fill(angles.at(-1))].map((degrees) =>
      renderFree(mixed, { action, degrees }),
    )
    assertGap(frames)
  }
})

test('missing interval and occlusion preserve elapsed time with no false same-state recovery', () => {
  const still = renderFree(mixed)
  for (const missing of [null, hidden]) {
    const frames = [...Array(5).fill(still), ...Array(15).fill(missing), ...Array(6).fill(still)]
    const log = assertGap(frames)
    assert.equal(log.elapsedMs, Math.round(time(25) - time(0)))
  }
  assertGap([...Array(5).fill(still), ...Array(7).fill(null)])
  assertGap([...Array(6).fill(hidden), ...Array(5).fill(still)])
  assertGap(Array(10).fill(renderFree(turn(mixed, 'R'))))
})

test('only a supplied full checkpoint agreeing with the video can resume after a loss', () => {
  const still = renderFree(mixed)
  const frames = [still, still, hidden, hidden, ...sequence(['U']).frames]
  const point = { ptsMs: time(5), pose: FACES, state: mixed }
  assertGap(frames, { checkpoints: [{ ...point, state: turn(mixed, 'R') }] })
  assertGap(frames, { checkpoints: [{ ...point, ptsMs: time(1) }] })
  const { log } = analyze(frames, { checkpoints: [point] })
  assert.deepEqual(
    log.events.map((e) => e.type),
    ['pose', 'gap', 'recovery', 'move', 'finish'],
  )
  assert.equal(replay(log, 2).jump, true)
  assert.equal(replay(log, 1).gap, true)
  assert.equal(replay(log).state, turn(mixed, 'U'))
  assert.equal(replay(log).complete, false)
})

test('pre-roll and post-roll provide evidence but are excluded from the timer', () => {
  const { frames, ends } = sequence(['R'])
  const { log } = analyze(frames, { startMs: time(4), endMs: time(ends[0]), source: 'manual' })
  assert.equal(log.elapsedMs, Math.round(time(ends[0]) - time(4)))
  assert.equal(log.events[1].move, 'R')
  assert.equal(log.events[1].atMs, log.elapsedMs)
  const early = analyze(frames, { endMs: time(4) })
  assert.equal(early.log.events.length, 2)
})

test('invalid frames and times cannot create evidence and duplicate timestamps cannot add votes', () => {
  const options = { initialState: mixed, startMs: 0, endMs: 20 }
  assert.throws(() => new Reconstructor({ ...options, initialState: 'bad' }))
  assert.throws(() => new Reconstructor({ ...options, endMs: -1 }))
  const engine = new Reconstructor(options)
  assert.throws(() => engine.push(hidden, 2, 2, 0), /RGBA/)
  engine.push(renderFree(mixed), width, height, 0)
  engine.push(hidden, width, height, 0)
  assert.throws(() => engine.push(hidden, width, height, -1), /timestamp/)
  const { log, stats } = engine.finish()
  assert.equal(stats.duplicates, 1)
  assert.equal(log.events.length, 2)
  assert.deepEqual(engine.finish().log, log)
  assert.throws(() => engine.push(hidden, width, height, 1), /finished/)
})
