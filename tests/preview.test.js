import { Preview } from '../src/tracking/preview.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, turn } from '../src/cube.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { detectedFrame } from './fixtures/frame.js'
import { pixel, previewView, angularDistance } from '../src/tracking/pose.js'
import { acquire } from '../src/tracking/tracker.js'
import { stickers } from '../src/geometry.js'
import { renderFree } from './fixtures/free-fixture.js'

const classify = classifier(DEFAULT)
function observation(view) {
  const data = renderFree(SOLVED, view)
  return detectedFrame(data)
}
test('one observed plane can drive a preview without establishing a notation frame', () => {
  for (const roll of [0, 27, 64, 110]) {
    const frame = observation({ yaw: 0, pitch: 0, x: 330, y: 167, roll, size: 114 })
    assert.equal(frame.faces.length, 1)
    const p = previewView(frame, classify)
    assert.ok(p.provisional)
    assert.equal(acquire(frame, SOLVED, DEFAULT), null)
    const points = frame.faces[0].points
    for (const [i, uv] of points.entries()) {
      const [x, y] = pixel(p, stickers[18 + i].center)
      assert.ok(Math.hypot(x - uv[0], y - uv[1]) < 2)
    }
    assert.ok(Math.abs(p.x - 330) < 5 && Math.abs(p.y - 167) < 5 && Math.abs(3 * p.s - 114) < 4)
  }
})
test('centers anchor a continuous view that follows position, roll and apparent depth', () => {
  let prev
  for (let i = 0; i <= 15; i++) {
    const v = { yaw: 27, pitch: 26, x: 180 + 17 * i, y: 149 + 4 * i, size: 97 + i * 2, roll: i * 3 }
    const frame = observation(v)
    const fit = previewView(frame, classify, prev)
    assert.ok(fit && !fit.provisional)
    assert.ok(Math.abs(fit.x - v.x) < 2 && Math.abs(fit.y - v.y) < 2 && Math.abs(3 * fit.s - v.size) < 3)
    if (prev) assert.ok(angularDistance(prev, fit) < 6 && angularDistance(prev, fit) > 1)
    prev = fit
  }
  assert.equal(previewView({ faces: [], width: 640, height: 360 }, classify, prev), null)
})

test('inspection follows regrips, resets the dwell and never tracks a layer change', () => {
  const practice = new Preview()
  const start = { state: SOLVED, pose: 'URFDLB', colors: DEFAULT }
  const show = (frame, at) => practice.observe(frame, start, at, false)
  const home = observation({ yaw: 28, pitch: 22 })
  const rotated = observation({ yaw: 118, pitch: 22 })
  for (const t of [0, 33, 66, 99]) show(home, t)
  assert.equal(practice.ready, true)
  show(rotated, 132)
  assert.equal(start.pose, 'UBRDFL')
  assert.equal(practice.ready, false)
  for (const t of [165, 198, 231]) show(rotated, t)
  assert.equal(practice.ready, true)
  show(observation({ yaw: 118, pitch: 22, action: 'R', degrees: 90 }), 264)
  assert.equal(practice.ready, false)
  assert.equal(practice.tracker, null)
  assert.equal(practice.quietTracker, null)
  assert.equal(practice.blocked, '')
  assert.deepEqual(practice.sequence, [])
  assert.equal(start.state, SOLVED)
})

test('untimed turns update the baseline, interrupted motion never arms a trial', () => {
  const practice = new Preview()
  const start = { state: SOLVED, pose: 'URFDLB', colors: DEFAULT }
  let t = 0
  function show(view) {
    practice.observe(observation(view), start, (t += 34), true)
  }
  for (let i = 0; i < 5; i++) show({})
  assert.ok(practice.ready)
  for (let i = 1; i <= 12; i++) {
    show({ action: 'R', degrees: Math.min(90, 15 * i), x: 320 + i })
    if (i === 3) assert.ok(!practice.ready)
  }
  assert.ok(practice.ready)
  assert.deepEqual(practice.history, ['R'])
  assert.equal(start.state, turn(SOLVED, 'R'))
  for (const degrees of [75, 60, 45]) show({ action: 'R', degrees, x: 332 })
  practice.reset()
  show({ action: 'R', degrees: 90 })
  assert.ok(practice.blocked)
  assert.equal(practice.ready, false)
  assert.equal(start.state, turn(SOLVED, 'R'))
})

test('all six isolated 60px faces can drive a provisional view without arming', () => {
  const orientations = [
    [0, 90],
    [90, 0],
    [0, 0],
    [0, -90],
    [270, 0],
    [180, 0],
  ]
  let previous = null
  for (const [id, [yaw, pitch]] of orientations.entries()) {
    const frame = observation({ size: 60, yaw, pitch, x: 301, y: 187, roll: 12 })
    const p = previewView(frame, classify, previous)
    assert.equal(p.faceId, id)
    assert.equal(p.provisional, true)
    assert.ok(Math.hypot(p.x - 301, p.y - 187) < 2)
    assert.equal(acquire(frame, SOLVED, DEFAULT), null)
    previous = p
  }
  const pair = previewView(observation({ yaw: 32, pitch: 32 }), classify, previous)
  assert.equal(pair.provisional, false)
  assert.equal(pair.count, 2)
})

test('roll of a small lone face stays continuous as the detector reorders the grid', () => {
  let previous = null
  for (let i = 0; i < 25; i++) {
    const frame = observation({ size: 60, yaw: 0, pitch: 0, x: 305 + i, roll: 5 * i })
    const view = previewView(frame, classify, previous)
    assert.equal(view.faceId, 2)
    assert.equal(view.provisional, true)
    if (previous) assert.ok(angularDistance(previous, view) < 12)
    previous = view
  }
})

test('single-face reacquisition selects an equivalent orientation after a large scale change', () => {
  const frame = observation({ size: 60, yaw: 0, pitch: 0 })
  const prior = previewView(frame, classify)
  const next = observation({ size: 150, yaw: 0, pitch: 0 })
  const face = next.faces[0]
  for (const key of ['points', 'rgb', 'observed']) {
    face[key] = [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => face[key][i])
  }
  const view = previewView(next, classify, prior)
  assert.ok(view.provisional)
  assert.ok(angularDistance(prior, view) < 3)
  assert.ok(Math.abs(3 * view.s - 150) < 3)
  assert.equal(acquire(next, SOLVED, DEFAULT), null)
})

test('an asymmetric scanned face reappears at its measured angle after a quarter-turn roll', () => {
  const state = "R B L D F' U L2".split(' ').reduce(turn, SOLVED)
  for (const roll of [0, 89, 180, -110]) {
    const data = renderFree(state, { yaw: 0, pitch: 0, roll, size: 110 })
    const frame = detectedFrame(data)
    const p = previewView(frame, classify, null, state)
    assert.ok(p.provisional && p.pattern)
    for (let i = 0; i < 9; i++) {
      const [x, y] = pixel(p, stickers[18 + i].center)
      const offset = (Math.round(y) * 640 + Math.round(x)) * 4
      const value = classify([...data.slice(offset, offset + 3)])
      assert.equal('URFDLB'[value], state[18 + i])
    }
    assert.equal(acquire(frame, state, DEFAULT), null)
  }
})

test('untimed diagnostics count lost locks once and never invent a practice move', () => {
  const p = new Preview()
  const state = { state: SOLVED, pose: 'URFDLB', colors: DEFAULT }
  const frame = observation({})
  for (let i = 0; i < 5; i++) p.observe(frame, state, i * 34, true)
  assert.ok(p.ready)
  p.reset('Camera interrupted')
  p.reset('Still unavailable')
  assert.equal(p.losses, 1)
  assert.equal(p.lastLoss, 'Camera interrupted')
  assert.equal(p.ready, false)
  assert.deepEqual(p.history, [])
  for (let i = 10; i < 15; i++) p.observe(frame, state, i * 34, true)
  p.observe({ ...frame, faces: [], data: new Uint8ClampedArray(frame.data.length) }, state, 604, true)
  assert.equal(p.losses, 2)
  assert.match(p.lastLoss, /covered/)
  assert.equal(p.ready, false)
})
