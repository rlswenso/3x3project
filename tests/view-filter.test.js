import test from 'node:test'
import assert from 'node:assert/strict'
import { angularDistance, dot } from '../src/tracking/pose.js'
import { orbitView } from '../src/view/projection.js'
import { ViewFilter } from '../src/view/view-filter.js'

const front = {
  w: 640,
  h: 360,
  f: 576,
  s: 42,
  x: 320,
  y: 180,
  r: [1, 0, 0],
  d: [0, -1, 0],
  z: [0, 0, 1],
  count: 2,
}

test('damps jitter across video frames without changing the camera samples', () => {
  const filter = new ViewFilter()
  filter.observe(front, 0)
  let worst = 0
  for (let i = 1; i <= 60; i++) {
    const sign = i % 2 ? -1 : 1
    const input = orbitView({ ...front, x: 320 + sign * 2, s: 42 + sign }, sign * 1.5, 0)
    const reference = structuredClone(input)
    filter.observe(input, i * 33)
    for (const dt of [1, 17]) {
      filter.step(i * 33 + dt)
      worst = Math.max(worst, Math.abs(filter.current.x - front.x))
      assert.ok(angularDistance(front, filter.current) < 0.8)
      assert.ok(Math.abs(filter.current.s - front.s) < 0.6)
    }
    assert.deepEqual(input, reference)
  }
  assert.ok(worst < 1)
})

test('physical motion advances between camera frames with bounded lag and no overshoot', () => {
  const filter = new ViewFilter()
  filter.observe(front, 0)
  const destination = orbitView({ ...front, x: 360, s: 49 }, 18, 8)
  filter.observe(destination, 10)
  let error = angularDistance(front, destination)
  let x = front.x
  for (let i = 1; i <= 6; i++) {
    filter.step(16 * i)
    const next = angularDistance(filter.current, destination)
    assert.ok(next < error)
    assert.ok(filter.current.x > x && filter.current.x <= destination.x)
    assert.ok(Math.abs(dot(filter.current.r, filter.current.d)) < 1e-10)
    assert.ok(Math.abs(dot(filter.current.z, filter.current.z) - 1) < 1e-10)
    error = next
    x = filter.current.x
  }
  assert.ok(x > 355 && error < 4)
  assert.equal(filter.step(150), false)
  assert.equal(filter.current.x, x)
  filter.observe(destination, 180)
  filter.step(190)
  assert.ok(filter.current.x > x && filter.current.x < destination.x)
})

test('rejects a lone jump and requires two consistent observations to change frames', () => {
  const filter = new ViewFilter()
  const other = orbitView({ ...front, x: 150, s: 25 }, 89, 0)
  filter.observe(front, 0)
  assert.equal(filter.observe(other, 30), false)
  assert.equal(filter.step(37), false)
  assert.equal(filter.current, front)
  assert.equal(filter.observe(front, 60), true)
  assert.equal(filter.observe(other, 90), false)
  assert.equal(filter.observe(other, 125), true)
  filter.step(138)
  assert.ok(angularDistance(filter.current, front) < 30)
  assert.ok(filter.current.x < front.x)
})

test('a lone face cannot flip the model by a quarter turn but can still translate it', () => {
  const filter = new ViewFilter()
  filter.observe(front, 0)
  const lone = { ...front, x: 340, r: front.d, d: [-1, 0, 0], count: 1, provisional: true }
  for (let i = 1; i < 6; i++) {
    filter.observe(lone, 30 * i)
    assert.equal(filter.target.translationOnly, true)
    filter.step(30 * i + 4)
  }
  assert.ok(filter.current.x > 335)
  assert.ok(angularDistance(filter.current, front) < 1e-5)
})

test('shortest arc across rotation wrap, frozen loss, and direct jump on checkpoint', () => {
  const filter = new ViewFilter()
  const left = orbitView(front, 175, 0),
    right = orbitView(front, -175, 0)
  filter.observe(left, 0)
  filter.observe(right, 30)
  filter.step(35)
  assert.ok(angularDistance(filter.current, right) < 10)
  assert.ok(angularDistance(filter.current, left) < 10)
  filter.hold()
  const held = filter.current
  assert.equal(filter.step(50), false)
  assert.equal(filter.current, held)
  filter.observe(front, 60)
  assert.equal(filter.current, front)
  filter.observe(left, 700)
  filter.observe(left, 740)
  assert.equal(filter.current, left)
})

test('a distinct lone center can replace the previous preview after a second consistent fit', () => {
  const filter = new ViewFilter()
  filter.observe({ ...front, count: 1, provisional: true, faceId: 2 }, 0)
  const right = orbitView({ ...front, count: 1, provisional: true, faceId: 1 }, -90, 0)
  assert.equal(filter.observe(right, 33), false)
  assert.equal(filter.observe(right, 66), true)
  filter.step(80)
  assert.ok(angularDistance(front, filter.current) > 1)
  assert.ok(angularDistance(right, filter.current) < 90)
})

// Synthetic 30 Hz measurements, independent display ticks, 1 s of
// constant translation (180 px/s) and rotation (90 degrees/s). Compare
// against the physical trajectory, including time between camera frames.
function displayMotion(hz, delayed = false) {
  const filter = new ViewFilter()
  const path = (ms) => orbitView({ ...front, x: 320 + 0.18 * ms }, 0.09 * ms, 0)
  const lag = [],
    step = []
  let last
  const ticksPerSample = hz / 30
  for (let i = 0; i <= hz; i++) {
    const t = (i * 1000) / hz
    const sample = i % ticksPerSample === 0
    // The RAF timestamp is unaffected when the video callback runs first.
    const now = t + (delayed && sample ? (i % (2 * ticksPerSample) === 0 ? 6 : 1) : 0)
    const target = path(t)
    if (sample) filter.observe(target, now, t)
    filter.step(now, t)
    const p = filter.current
    if (t >= 200) {
      lag.push([(target.x - p.x) / 0.18, angularDistance(p, target) / 0.09])
      step.push([((p.x - last.x) * hz) / 180, (angularDistance(last, p) * hz) / 90])
    }
    last = p
  }
  const mean = (pairs, index) => pairs.reduce((sum, p) => sum + p[index], 0) / pairs.length
  const variation = (index) =>
    100 * Math.sqrt(step.reduce((sum, p) => sum + (p[index] - 1) ** 2, 0) / step.length)
  return { lagX: mean(lag, 0), lagYaw: mean(lag, 1), variationX: variation(0), variationYaw: variation(1) }
}

test('30 Hz motion follows at a steady 60 or 120 Hz even when the video callback runs first', () => {
  for (const hz of [60, 120]) {
    const metrics = displayMotion(hz)
    const limit = hz === 60 ? 20 : 28
    assert.ok(metrics.lagX < limit && metrics.lagYaw < limit, JSON.stringify(metrics))
    assert.ok(metrics.variationX < 2 && metrics.variationYaw < 2, JSON.stringify(metrics))
    assert.deepEqual(displayMotion(hz, true), metrics)
  }
})

const rms = (series) => Math.sqrt(series.reduce((sum, n) => sum + n * n, 0) / series.length)

function rotated(yaw, pitch, roll) {
  const p = orbitView(front, yaw, pitch)
  const c = Math.cos((roll * Math.PI) / 180)
  const s = Math.sin((roll * Math.PI) / 180)
  const r = p.r.map((v, i) => v * c + p.d[i] * s)
  const d = p.d.map((v, i) => v * c - p.r[i] * s)
  return { ...p, r, d }
}

test('mixed translation, scale and rotation track the measured arc without extrapolating', () => {
  const filter = new ViewFilter()
  const errors = []
  for (let i = 0; i <= 120; i++) {
    const t = i / 60
    const camera = {
      ...rotated(40 * Math.sin(t * 4), 32 * Math.cos(t * 2), 20 * Math.sin(t * 5)),
      x: 320 + 60 * Math.sin(t * 3),
      y: 180 + 27 * Math.cos(t * 4),
      s: 42 + 6 * Math.cos(t * 6),
    }
    if (i % 2 === 0) {
      assert.ok(filter.observe(camera, t * 1000))
      assert.equal(filter.target, camera)
    }
    const { current: start, target } = filter
    filter.step(t * 1000)
    const end = filter.current
    for (const key of ['x', 'y', 's']) assert.ok((end[key] - start[key]) * (end[key] - target[key]) <= 0)
    const arc = angularDistance(start, end) + angularDistance(end, target)
    assert.ok(arc <= angularDistance(start, target) + 1e-4)
    if (t >= 0.3) errors.push(angularDistance(end, camera))
  }
  assert.ok(rms(errors) < 2.6, 'RMS angular error ' + rms(errors))
})

test('irregular stationary jitter stays quiet and a sudden 24° rotation settles within two ticks', () => {
  const filter = new ViewFilter()
  const errors = []
  for (let i = 0; i < 120; i++) {
    const t = i / 60
    if (i % 2 === 0)
      filter.observe(rotated(1.5 * Math.sin(t * 30), Math.sin(t * 34), 0.4 * Math.cos(t * 50)), t * 1000)
    filter.step(t * 1000)
    if (t >= 0.3) errors.push(angularDistance(front, filter.current))
  }
  assert.ok(rms(errors) < 0.45)
  const next = rotated(24, 0, 0)
  filter.observe(next, 2000)
  filter.step(2000)
  filter.step(2000 + 1000 / 60)
  assert.ok(angularDistance(next, filter.current) < 1)
})

test('translation-only updates freeze the displayed angle and cannot initialize a new view', () => {
  const filter = new ViewFilter()
  const shift = { ...rotated(-90, 0, 0), x: 344, translationOnly: true }
  assert.equal(filter.observe(shift, 0), false)
  filter.observe(front, 10)
  filter.observe(rotated(24, 0, 0), 43)
  filter.step(45)
  const held = filter.current
  assert.ok(angularDistance(front, held) > 1)
  assert.ok(filter.observe(shift, 76))
  filter.step(80)
  assert.ok(filter.current.x > held.x)
  assert.equal(filter.current.r, held.r)
  assert.equal(filter.current.d, held.d)
  assert.equal(filter.current.z, held.z)
  filter.hold()
  assert.equal(filter.observe(shift, 110), false)
})

test('duplicate and stale presentation timestamps cannot confirm a jump', () => {
  const filter = new ViewFilter()
  const jump = rotated(90, 0, 0)
  filter.observe(front, 8, 0)
  assert.equal(filter.observe(jump, 40, 33), false)
  assert.equal(filter.observe(jump, 72, 33), false)
  assert.equal(filter.observe(jump, 180, 66), false)
  assert.equal(filter.current, front)
  assert.equal(filter.target, front)
})

test('an unconfirmed jump stops a moving display and stale frames cannot advance it', () => {
  const filter = new ViewFilter()
  filter.observe(front, 0)
  filter.observe(orbitView({ ...front, x: 360 }, 18, 0), 33)
  filter.step(36, 33)
  const before = filter.current
  assert.ok(before.x > front.x && before.x < 360)
  assert.equal(filter.observe(orbitView({ ...front, x: 120 }, -90, 0), 50), false)
  assert.equal(filter.step(53, 50), false)
  assert.equal(filter.current, before)
  filter.observe(front, 66)
  assert.equal(filter.step(170, 80), false)
  assert.equal(filter.current, before)
  filter.hold()
  const checkpoint = orbitView({ ...front, x: 134 }, -70, 17)
  assert.ok(filter.observe(checkpoint, 190))
  assert.equal(filter.current, checkpoint)
  assert.equal(filter.step(200, 198), false)
})

test('a returning uniform side preserves roll after a short hold until an adjacent side confirms it', () => {
  const filter = new ViewFilter()
  filter.observe(front, 0)
  filter.hold()
  const rotated = { ...front, x: 346, r: front.d, d: [-1, 0, 0], faceId: 2, provisional: true, count: 1 }
  filter.observe(rotated, 485)
  assert.equal(filter.current.x, 346)
  assert.ok(angularDistance(filter.current, front) < 1e-5)
  assert.equal(filter.observe({ ...rotated, provisional: false, count: 2 }, 520), false)
  assert.equal(filter.observe({ ...rotated, provisional: false, count: 2 }, 553), true)
  assert.ok(angularDistance(filter.target, rotated) < 1e-5)
})
