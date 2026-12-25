import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, FACES, regrip, turn } from '../src/cube.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { detectedFrame } from './fixtures/frame.js'
import { surfaces } from '../src/tracking/surfaces.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
import { closestPose, angularDistance, pixel } from '../src/tracking/pose.js'
import { stickers } from '../src/geometry.js'
import { Preview, measuredView } from '../src/tracking/preview.js'
import { ScanFlow } from '../src/tracking/flow.js'
import { renderFree } from './fixtures/free-fixture.js'

const classify = classifier(DEFAULT)
const small = { yaw: 0, pitch: 31, x: 295, y: 250, size: 62, seam: 0.012 }

// Withhold the regular detector outputs to test the contour pass in isolation.
function observation(options, previous, paint) {
  const data = renderFree(SOLVED, { ...small, ...options })
  paint?.(data)
  const frame = { data, width: 640, height: 360, faces: [] }
  frame.surface = surfaces(frame, classify, SOLVED, previous)
  return frame
}

test('two uniform faces resolve roll and translation without any sticker lattice', () => {
  for (const options of [small, { yaw: 27, pitch: 0, x: 410, y: 240, size: 70 }]) {
    let pose = FACES
    for (const roll of [0, 90, 180, 270]) {
      const frame = observation({ ...options, roll })
      const p = frame.surface
      assert.ok(p?.anchored)
      assert.equal(closestPose(p), pose)
      assert.equal(acquire(frame, SOLVED, DEFAULT)?.pose, pose)
      assert.ok(Math.hypot(p.x - options.x, p.y - options.y) < 2)
      assert.ok(Math.abs(p.s * 3 - options.size) < 2)
      assert.equal(frame.faces.length, 0)
      pose = regrip(pose, 'z')
    }
  }
})

test('featureless silhouettes drive the display but cannot arm, bridge a skip or establish a move', () => {
  const first = observation({})
  const lock = acquire(first, SOLVED, DEFAULT)
  const tracker = new FreeTracker(SOLVED, lock.pose, DEFAULT, lock.camera)
  const flow = new ScanFlow()
  let prev
  for (let i = 0; i < 12; i++) {
    const x = 285 + 5 * i
    const frame = observation({ seam: 0, x, roll: i * 2 }, prev)
    const p = measuredView(frame, classify, SOLVED, prev, null, flow, i * 33)
    assert.ok(p)
    if (prev) assert.ok(angularDistance(p, prev) < 8)
    assert.ok(Math.abs(p.x - x) < 2)
    assert.equal(acquire(frame, SOLVED, DEFAULT), null)
    assert.equal(tracker.canBridge(frame), false)
    const event = tracker.read(frame, i * 33)
    assert.ok(!event || event.type === 'gap')
    prev = p
  }
  assert.ok(tracker.lost)
  const blank = observation({}, prev, (pixels) => pixels.fill(0))
  assert.equal(blank.surface, null)
  assert.equal(measuredView(blank, classify, SOLVED, prev, null, flow, 440), null)
})

test('a lone face, wrong state and opposites cannot establish a contour lock', () => {
  const front = observation({ pitch: 0, yaw: 0, x: 320, y: 180 })
  assert.equal(front.surface, null)
  const frame = observation({})
  assert.equal(acquire(frame, turn(SOLVED, 'R'), DEFAULT), null)
  assert.equal(surfaces(frame, classify, "R D U B' F L".split(' ').reduce(turn, SOLVED)), null)
  const opposite = observation({}, null, (data) => {
    for (let i = 0; i < data.length; i += 4) if (data[i] === DEFAULT[0][0]) data.set(DEFAULT[5], i)
  })
  assert.equal(opposite.surface, null)
})

test('a small center logo leaves measurable rim color, an obscured center does not', () => {
  const plain = observation({})
  const [x, y] = pixel(plain.surface, stickers[4].center)
  for (const radius of [4, 12]) {
    const frame = observation({}, null, (data) => {
      for (let j = Math.floor(y - radius); j <= y + radius; j++)
        for (let i = Math.floor(x - radius); i <= x + radius; i++)
          if (Math.hypot(i + 0.5 - x, j + 0.5 - y) < radius) data.set([16, 20, 27], 4 * (640 * j + i))
    })
    assert.equal(!!acquire(frame, SOLVED, DEFAULT), radius === 4)
  }
})

test('cool shadow on white stays distinct from blue and yellow', () => {
  assert.equal(classify([181, 190, 227]), 0)
  assert.equal(classify([18, 76, 175]), 5)
  assert.equal(classify([232, 211, 65]), 3)
  assert.equal(classify([108, 132, 182]), 5)
})

test('surface fallback preserves real layer evidence on all six axes', () => {
  for (const layer of FACES)
    for (const degrees of [90, -90, 180]) {
      const preview = new Preview()
      const target = { state: SOLVED, pose: FACES, colors: DEFAULT }
      let previous
      for (let i = -4; i <= Math.abs(degrees) / 15 + 6; i++) {
        const data = renderFree(SOLVED, {
          size: 72,
          yaw: 26,
          pitch: 0,
          roll: 7,
          seam: 0.027,
          action: layer,
          degrees: Math.sign(degrees) * Math.max(0, Math.min(Math.abs(degrees), 15 * i)),
        })
        const frame = detectedFrame(data)
        if (!preview.tracker?.motion) frame.surface = surfaces(frame, classify, target.state, previous)
        preview.observe(frame, target, 34 * (i + 4), true)
        if (i === 0) assert.ok(preview.ready)
        previous = preview.fit?.camera ?? frame.surface
      }
      const move = layer + (degrees === 90 ? '' : degrees < 0 ? "'" : '2')
      assert.deepEqual(preview.history, [move])
      assert.equal(target.state, turn(SOLVED, move))
    }
})

test('a moving R layer separates from a rigid contour on a translated, three-sided cube', () => {
  const target = { state: SOLVED, pose: FACES, colors: DEFAULT }
  const preview = new Preview()
  let previous
  for (let i = -4; i <= 24; i++) {
    const degrees = Math.max(0, Math.min(90, 15 * Math.ceil(i / 3)))
    const data = renderFree(SOLVED, { action: 'R', degrees, x: 320 + degrees / 6, y: 180 - degrees / 10 })
    const frame = detectedFrame(data)
    if (!preview.tracker?.motion) frame.surface = surfaces(frame, classify, target.state, previous)
    preview.observe(frame, target, 33 * (i + 4), true)
    previous = preview.fit?.camera ?? frame.surface
  }
  assert.deepEqual(preview.history, ['R'])
  assert.equal(target.state, turn(SOLVED, 'R'))
  assert.equal(preview.blocked, '')
})

test('a rotating cube with faint seams holds the model steady through a timed loss', () => {
  const start = observation({})
  const lock = acquire(start, SOLVED, DEFAULT)
  const tracker = new FreeTracker(SOLVED, lock.pose, DEFAULT, lock.camera)
  let camera = lock.camera
  for (let i = 1; i <= 15; i++) {
    const next = observation({ x: 295 + i * 2, y: 250 - i, roll: i * 2 }, camera)
    assert.ok(next.surface)
    assert.ok(angularDistance(camera, next.surface) < 7)
    const event = tracker.read(next, i * 33)
    assert.equal(event, null)
    camera = next.surface
  }
  assert.equal(tracker.canonical, SOLVED)
  const covered = observation({}, camera, (data) => data.fill(0))
  const gap = tracker.read(covered, 560)
  assert.equal(gap?.type, 'gap')
  const last = tracker.camera
  assert.equal(tracker.read(start, 800), gap)
  assert.equal(tracker.camera, last)
})
