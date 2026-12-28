import { bridgeCenter, pickupPose, stationaryPair } from '../src/offline/center-bridge.js'
import { locate } from '../src/tracking/pose.js'
import { sampler } from '../src/tracking/evidence.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { detect } from '../src/vision/detect.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, turn } from '../src/cube.js'
import { Reconstructor } from '../src/offline/reconstruct.js'
import { renderFree } from './fixtures/free-fixture.js'

const initialState = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const positions = [
  [-0.57, 0],
  [-0.51, -0.46],
  [-0.45, 0.5],
  [0.57, -0.47],
]

// A synthetic thumb overlaps the moving cube for twelve frames. Its
// warm color can be classified as a sticker despite erasing the seams.
function cover(data, x, y, radius) {
  for (let row = Math.ceil(y - radius); row <= y + radius; row++) {
    const dx = Math.sqrt(radius * radius - (row - y) ** 2)
    for (let col = Math.ceil(x - dx); col <= x + dx; col++) data.set([153, 107, 85], 4 * (row * 640 + col))
  }
}

function pickup([u, v], radius, variant = 'after') {
  const engine = new Reconstructor({ initialState, startMs: 0, endMs: 42 * 33 })
  for (let n = 0; n <= 42; n++) {
    const k = Math.min(1, Math.max(0, (n - 4) / 14))
    const x = 310 + 30 * k
    const y = 218 - 80 * k
    const size = 90 + 25 * k
    const view = {
      x,
      y,
      size,
      yaw: 6 + Math.min(24, Math.max(0, n - 18) * 3),
      pitch: 25 - 4 * k,
      roll: 5 * k,
      seam: 0.023,
      seed: n + 1,
      noise: 3,
    }
    if (variant === 'after' && n > 26) {
      view.action = 'R'
      view.degrees = Math.min(90, ((n - 26) * 90) / 8)
    } else if (n > 6 && ['Rw', 'M', 'jump', 'reverse'].includes(variant)) {
      view.action = ['jump', 'reverse'].includes(variant) ? 'R' : variant
      view.degrees = Math.min(90, (n - 6) * 7.5)
      if (variant === 'jump') view.degrees = 90
      if (variant === 'reverse') view.degrees = Math.max(0, 90 - 15 * Math.abs(n - 12))
    }
    const data = renderFree(initialState, view)
    if (n > 6 && n < 19) cover(data, x + u * size, y + v * size, radius * size)
    if (n >= 10 && n <= 15) {
      if (variant === 'missing') continue
      if (variant === 'covered') data.fill(0)
    }
    engine.push(data, 640, 360, n * 33)
  }
  const { log, stats } = engine.finish()
  return { events: log.events.slice(1, -1), stats }
}

test('a sustained edge grip can preserve the first visible turn after pickup', () => {
  for (const position of [positions[0], positions[1], positions[3]]) {
    const { events, stats } = pickup(position, 0.34)
    assert.ok(stats.gripFrames >= 1)
    assert.deepEqual(events, [{ type: 'move', move: 'R', atMs: 34 * 33 }])
  }
})

test('grip evidence cannot explain an unseen turn, reversal, unsupported action or lost interval', () => {
  for (const variant of ['jump', 'reverse', 'Rw', 'M', 'covered', 'missing']) {
    const { events } = pickup(positions[1], 0.34, variant)
    assert.deepEqual(
      events.map((e) => e.type),
      ['gap'],
      variant,
    )
  }
})

test('covering just the far strip can hide a back turn despite two visible centers', () => {
  const view = { yaw: 0, pitch: 32, size: 120 }
  const still = renderFree(initialState, view)
  function masked(state) {
    const data = renderFree(state, view)
    for (let i = 0; i < 118 * 640 * 4; i += 4) data.set([153, 107, 85], i)
    return data
  }
  const before = masked(initialState)
  const after = masked(turn(initialState, 'B'))
  assert.deepEqual(before, after)
  const engine = new Reconstructor({ initialState, startMs: 0, endMs: 22 * 33 })
  for (let i = 0; i <= 22; i++) {
    const hidden = i < 10 ? before : after
    engine.push(i < 5 || i >= 17 ? still : hidden, 640, 360, i * 33)
  }
  const { log } = engine.finish()
  assert.deepEqual(
    log.events.map((e) => e.type),
    ['pose', 'gap', 'finish'],
  )
  assert.equal(log.events[1].atMs, 5 * 33)
})

if (process.env.PICKUP_SWEEP === '1')
  test('four synthetic grip positions and four sizes before R', (t) => {
    let exact = 0
    for (const position of positions)
      for (const radius of [0.16, 0.22, 0.28, 0.34]) {
        const { events } = pickup(position, radius)
        if (events.length === 1 && events[0].move === 'R') exact++
        else
          assert.deepEqual(
            events.map((e) => e.type),
            ['gap'],
          )
      }
    t.diagnostic(JSON.stringify({ exact, incomplete: 16 - exact, wrong: 0 }))
  })

test('desk verification needs two complete aligned lattices and never overlooks a conflicting turn', () => {
  const view = { size: 110, x: 320, y: 180, pitch: 30, yaw: 0 }
  const classify = classifier(DEFAULT)
  const grids = (state, updates) => detect(renderFree(state, { ...view, ...updates }), 640, 360)
  const faces = grids(initialState)
  const camera = locate(faces, classify, 640, 360)
  const check = (reading) => stationaryPair(camera, reading, classify, initialState)
  assert.ok(check(faces))
  assert.equal(check(faces.slice(0, 1)), false)
  assert.equal(check([faces[0], faces[0]]), false)
  assert.equal(check(grids(initialState, { x: 326 })), false)
  for (const move of ['R', 'U', 'F', 'B', 'L2', "D'"])
    assert.equal(check(grids(turn(initialState, move))), false, move)
  const hidden = structuredClone(faces)
  hidden[0].observed[2] = false
  assert.equal(check(hidden), false)
  const glare = structuredClone(faces)
  glare[0].glare[4] = true
  assert.equal(check(glare), false)
})

test('a masked first center requires independent stationary evidence on both faces', () => {
  const data = renderFree(initialState, { size: 110, x: 320, y: 180, pitch: 30, yaw: 0 })
  const faces = detect(data, 640, 360)
  const classify = classifier(DEFAULT)
  const camera = locate(faces, classify, 640, 360)
  const frame = { data, width: 640, height: 360, faces }
  // Explicitly mask a center and three cells of one face. Only 13
  // non-centers can contribute, even if pixels under the mask agree.
  const check = (atStart = true) =>
    bridgeCenter({ read: sampler(frame, classify), blobs: faces.blobs }, camera, initialState, atStart)
  for (const i of [0, 2, 4, 8]) faces[0].observed[i] = false
  assert.equal(check(false), null)
  assert.equal(check(), camera)
  faces[0].observed[6] = false
  assert.equal(check(), null)
})

// Replay the same 400 ms lift at each cadence. The renderer alone knows
// the thumb position, the action and the exact time of the first twist.
function lift(yaw, fps, variant) {
  const engine = new Reconstructor({
    initialState: variant === 'wrong' ? turn(initialState, 'U') : initialState,
    startMs: 0,
    endMs: 1200,
  })
  let lock
  for (let i = -fps / 10; i <= fps * 1.2; i++) {
    const ms = (i * 1000) / fps
    const k = Math.min(1, Math.max(0, ms / 400))
    const x = 310 + 30 * k,
      y = 212 - 70 * k,
      size = 90 + 20 * k
    const view = {
      x,
      y,
      size,
      yaw: yaw + Math.max(0, Math.min(1, (ms - 400) / 200)) * (30 - yaw),
      pitch: 25 - 4 * k,
      roll: 5 * k,
      seam: 0.023,
      seed: i + 20,
      noise: 3,
    }
    if (variant !== 'still' && ms > 600) {
      view.action = 'R'
      view.degrees = Math.min(90, (90 * (ms - 600)) / 300)
    }
    const data = renderFree(initialState, view)
    if (ms >= 0 && ms < 400) cover(data, x + 0.5 * size, y - 0.46 * size, 0.33 * size)
    if (variant === 'hidden' && ms >= 0 && ms < 400) data.fill(0)
    if (variant === 'hand')
      for (let pixel = 0; pixel < data.length; pixel += 4) data.set([153, 107, 85, 255], pixel)
    engine.push(data, 640, 360, ms)
    if (engine.stats.initialVerified && lock == null) lock = ms
  }
  const { log, stats } = engine.finish()
  return { lock, events: log.events.slice(1, -1), stats }
}

test('an edge grip during pickup retains the scan through the first fixed-center turn', () => {
  for (const yaw of [12, 18])
    for (const fps of [30, 60]) {
      const label = [yaw, fps].join(' / ')
      const still = lift(yaw, fps, 'still')
      assert.equal(still.lock, 0, label)
      assert.deepEqual(still.events, [], label)
      const moving = lift(yaw, fps, 'R')
      assert.equal(moving.lock, 0, label)
      assert.deepEqual(
        moving.events.map((e) => [e.type, e.move]),
        [['move', 'R']],
        label,
      )
      assert.ok(Math.abs(moving.events[0].atMs - 900) <= Math.ceil(1000 / fps), label)
    }
})

test('a stale desk pose, a hand alone and a wrong scan cannot establish a pickup', () => {
  for (const variant of ['wrong', 'hand', 'hidden'])
    for (const yaw of [12, 18])
      for (const fps of [30, 60]) {
        const label = [variant, yaw, fps].join(' / ')
        const { lock, events, stats } = lift(yaw, fps, variant)
        assert.equal(lock, undefined, label)
        assert.equal(stats.initialVerified, false, label)
        assert.deepEqual(
          events.map((e) => [e.type, e.atMs]),
          [['gap', 0]],
          label,
        )
      }
})

test('the pickup predictor drops stale and duplicate motion estimates before fitting', () => {
  for (const [previous, dt] of [
    [81, 20],
    [20, 81],
    [0, 20],
    [20, 0],
    [20, 50],
  ]) {
    assert.equal(pickupPose(null, { blobs: Array(12) }, { dt: previous }, null, dt, initialState), null)
  }
})
