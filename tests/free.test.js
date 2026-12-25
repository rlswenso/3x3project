import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, FACES, turn, regrip } from '../src/cube.js'
import { Trial, replay } from '../src/trial.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
import { DEFAULT } from '../src/vision/colors.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'

const mixed = "R U' D F2 B L".split(' ').reduce(turn, SOLVED)
function frame(state, view) {
  const data = state ? renderFree(state, view) : new Uint8ClampedArray(640 * 360 * 4)
  return detectedFrame(data)
}
function start(state, view = {}) {
  const fit = acquire(frame(state, view), state, DEFAULT)
  assert.ok(fit)
  return new Trial(state, fit.pose, 0, new FreeTracker(state, fit.pose, DEFAULT, fit.camera), 'scan')
}
function perform(state, action, degrees, view = () => ({}), stride = 15) {
  const trial = start(state, view(0))
  for (let i = 1; i <= Math.abs(degrees) / stride + 6; i++) {
    const a = Math.sign(degrees) * Math.min(Math.abs(degrees), i * stride)
    trial.observe(frame(state, { ...view(i), action, degrees: a }), i * 34)
  }
  return trial
}

test('two visible faces can support translated near and far turns including both directions of a half turn', () => {
  const view = (i) => ({ x: 243 + 3 * i, y: 180 + 1.5 * i, size: 106, yaw: 40, pitch: 0, roll: 15 })
  assert.equal(frame(mixed, view(0)).faces.length, 2)
  for (const layer of FACES)
    for (const angle of [90, -90, 180, -180]) {
      const trial = perform(mixed, layer, angle, view)
      const expected = layer + (angle === 90 ? '' : angle === -90 ? "'" : '2')
      assert.deepEqual(
        trial.record.events.slice(1).map((e) => e.move ?? e.reason),
        [expected],
      )
      assert.equal(trial.state, turn(mixed, expected))
      assert.equal(trial.tracker.lastArcSign, Math.sign(angle))
      assert.deepEqual(Object.keys(trial.record.events[1]).sort(), ['atMs', 'move', 'type'])
    }
})

test('position, scale, roll and tilt can change together during a turn', () => {
  const view = (i) => ({
    x: 375 + 3 * i,
    y: 160 + 2 * i,
    yaw: -39 + i * 0.4,
    pitch: -29 + i * 0.31,
    roll: -19 + i * 0.55,
    size: 120 + i,
  })
  const trial = perform(mixed, 'F', 90, view)
  assert.deepEqual(
    trial.record.events.slice(1).map((e) => e.move ?? e.reason),
    ['F'],
  )
  assert.equal(trial.state, turn(mixed, 'F'))
})

test('panning the cube and changing distance is not a layer turn or regrip', () => {
  const view = (i) => ({ x: 175 + i * 10, y: 144 + i * 2, size: 85 + i, yaw: 35, pitch: 24, roll: i - 14 })
  const trial = start(mixed, view(0))
  for (let i = 1; i <= 28; i++) trial.observe(frame(mixed, view(i)), i * 34)
  assert.deepEqual(
    trial.record.events.map((e) => e.type),
    ['pose'],
  )
  assert.equal(trial.state, mixed)
})

test('a whole cube regrip changes pose alone on each axis', () => {
  for (const axis of 'xyz')
    for (const angle of [90, -90, 180]) {
      const trial = perform(mixed, axis, angle)
      const move = axis + (angle === 90 ? '' : angle === -90 ? "'" : '2')
      assert.equal(trial.state, mixed)
      assert.deepEqual(
        trial.record.events.slice(1).map((e) => e.rotation ?? e.reason),
        [move],
      )
      assert.equal(trial.pose, regrip(FACES, move))
    }
})

test('a slow continuous half turn must pass through 90 degrees without committing a quarter turn', () => {
  for (const angle of [180, -180]) {
    const trial = perform(SOLVED, 'R', angle, undefined, 5)
    assert.deepEqual(
      trial.record.events.slice(1).map((e) => e.move ?? e.reason),
      ['R2'],
    )
  }
})

test('wide and slice challenges cannot become inferred outer turns', () => {
  for (const action of ['Rw', 'Lw', 'Uw', 'Dw', 'Fw', 'Bw', 'M', 'E', 'S']) {
    const trial = perform(SOLVED, action, 90)
    assert.deepEqual(
      trial.record.events.map((e) => e.type),
      ['pose', 'gap'],
      action,
    )
    assert.equal(trial.state, SOLVED)
  }
})

test('an endpoint or repeated single intermediate image cannot prove the path', () => {
  for (const degrees of [[90], [30, 30, 30, 30, 90]]) {
    const trial = start(mixed)
    for (const [i, d] of degrees.concat(Array(6).fill(90)).entries()) {
      trial.observe(frame(mixed, { action: 'R', degrees: d }), 34 * (i + 1))
    }
    trial.finish(800)
    assert.deepEqual(
      trial.record.events.map((e) => e.type),
      ['pose', 'gap', 'finish'],
    )
    assert.equal(trial.state, mixed)
    assert.equal(replay(trial.record).gap, true)
    assert.equal(trial.elapsed(), 800)
  }
})

test('a brief one-face view can pass during repositioning, but a sustained front cannot cover the back', () => {
  const trial = start(SOLVED)
  const front = frame(SOLVED, { yaw: 0, pitch: 0 })
  assert.equal(acquire(front, SOLVED, DEFAULT), null)
  trial.observe(front, 34)
  assert.equal(trial.gap, false)
  trial.observe(frame(SOLVED), 68)
  assert.equal(trial.gap, false)
  for (let i = 0; i < 15; i++) trial.observe(front, 100 + i * 34)
  assert.equal(trial.gap, true)
  assert.equal(trial.record.events[1].atMs, 100)
  assert.equal(trial.state, SOLVED)
})

test('cover, identical endpoint, explicit checkpoint and new evidence preserve a replay gap', () => {
  const trial = start(mixed)
  trial.observe(frame(null), 34)
  assert.equal(trial.gap, true)
  const view = frame(mixed)
  trial.observe(view, 540)
  assert.equal(trial.gap, true)
  const fit = acquire(view, mixed, DEFAULT)
  trial.recover(mixed, fit.pose, 600, new FreeTracker(mixed, fit.pose, DEFAULT, fit.camera), 'scan')
  for (let i = 1; i <= 12; i++)
    trial.observe(frame(mixed, { action: 'R', degrees: Math.min(i * 15, 90) }), 600 + 34 * i)
  trial.finish(1200)
  assert.deepEqual(
    trial.record.events.map((e) => e.type),
    ['pose', 'gap', 'recovery', 'move', 'finish'],
  )
  assert.equal(replay(trial.record).state, turn(mixed, 'R'))
  assert.equal(replay(trial.record, 2).jump, true)
  assert.equal(replay(trial.record, 1).gap, true)
  assert.equal(replay(trial.record, 2).state, mixed)
  assert.equal(replay(trial.record).complete, false)
})

test('a localized obstruction away from the turning strip leaves usable evidence', () => {
  const trial = start(mixed)
  let partial = false
  for (let i = 1; i <= 12; i++) {
    const x = 320 + 2 * i
    const data = renderFree(mixed, { x, action: 'R', degrees: Math.min(15 * i, 90) })
    // Hide the lower left corner, with a stationary grip relative to the cube.
    for (let y = 220; y < 310; y++) data.fill(0, 4 * (y * 640 + x - 100), 4 * (y * 640 + x - 54))
    const current = detectedFrame(data)
    if (i >= 6 && current.faces.some((f) => f.partial)) partial = true
    trial.observe(current, i * 34)
  }
  assert.ok(partial)
  assert.deepEqual(
    trial.record.events.slice(1).map((e) => e.move ?? e.reason),
    ['R'],
  )
})

test('a moving strip that leaves a partial grid still supplies a turn onset', () => {
  const view = (i) => ({ x: 320 + 3 * i, y: 208, size: 120, yaw: 29, pitch: 27, roll: 0.37 * i })
  const first = frame(SOLVED, { ...view(1), action: 'D', degrees: -30 })
  assert.ok(first.faces.some((face) => face.partial))
  const trial = perform(SOLVED, 'D', -90, view, 30)
  assert.deepEqual(
    trial.record.events.slice(1).map((e) => e.move ?? e.reason),
    ["D'"],
  )
})

test('a steady grip over the stationary side can persist before and through a visible turn', () => {
  const state = "R F' U L B2 D' R2 U".split(' ').reduce(turn, SOLVED)
  const view = { size: 122, yaw: 30, pitch: 25 }
  const trial = start(state, view)
  for (let i = 1; i <= 22; i++) {
    const degrees = Math.min(90, Math.max(0, i - 10) * 15)
    const data = renderFree(state, { ...view, action: 'R', degrees })
    for (let y = 178; y <= 262; y++)
      for (let x = 223; x <= 307; x++)
        if ((x - 265) ** 2 + (y - 220) ** 2 < 42 ** 2) data.set([177, 126, 91, 255], 4 * (y * 640 + x))
    const frame = detectedFrame(data)
    trial.observe(frame, i * 33)
    if (i <= 10) {
      assert.ok(frame.faces.some((f) => f.partial))
      assert.equal(trial.tracker.missing, null)
      assert.equal(trial.tracker.motion, null)
    }
    if (i <= 15) assert.equal(trial.record.events.length, 1)
  }
  assert.deepEqual(
    trial.record.events.slice(1).map((e) => e.move ?? e.reason),
    ['R'],
  )
  assert.equal(trial.state, turn(state, 'R'))
})
