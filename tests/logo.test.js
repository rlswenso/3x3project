import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, FACES, turn } from '../src/cube.js'
import { DEFAULT, classifier } from '../src/vision/colors.js'
import { Scanner } from '../src/scan/scanner.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
import { measure, sampler, rest, symbols, clear, paths } from '../src/tracking/evidence.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'
import { printedView } from './fixtures/printed.js'

const classify = classifier(DEFAULT)
const mixed = "R U D' F2 B L".split(' ').reduce(turn, SOLVED)
const blue = DEFAULT[5]
const dark = [20, 20, 20]

// Intersect camera rays with the top face. The opaque square rotates
// with the U center. Only pixels and detected grids reach the tracker.
function printed(
  width,
  ink,
  { state = SOLVED, pitch = 40, size = 115, roll = 15, degrees = 0, offset = 0, noise = 0 } = {},
) {
  const data = renderFree(state, { size, pitch, yaw: 0, roll, action: 'U', degrees, noise })
  const rad = Math.PI / 180,
    focal = 640 * 0.9,
    depth = (focal * 3) / size
  const sp = Math.sin(pitch * rad),
    cp = Math.cos(pitch * rad)
  const sr = Math.sin(roll * rad),
    cr = Math.cos(roll * rad)
  const s = Math.sin(degrees * rad),
    c = Math.cos(degrees * rad)
  for (let j = 0; j < 360; j++)
    for (let i = 0; i < 640; i++) {
      const u = (i + 0.5 - 320) / focal,
        v = (j + 0.5 - 180) / focal
      const down = v * cr - u * sr
      const distance = (depth * sp - 1.5) / (sp + down * cp)
      const x = distance * (u * cr + v * sr),
        z = depth * cp + distance * (down * sp - cp)
      if (Math.max(Math.abs(x * c + z * s - offset), Math.abs(z * c - x * s)) < width / 2)
        data.set(ink, 4 * (j * 640 + i))
    }
  return detectedFrame(data)
}

test('printed blue and dark marks do not replace the white calibration center on a scrambled six-face scan', () => {
  for (const ink of [blue, dark]) {
    const scan = new Scanner()
    let t = 0
    function observe({ faces }) {
      for (let i = 0; i < 6; i++) scan.read(faces, (t += 33))
    }
    observe(printed(0.58, ink, { state: mixed, pitch: 48, roll: 0, size: 120 }))
    assert.ok(scan.faces.U)
    for (const [yaw, pitch] of [
      [90, 0],
      [180, 0],
      [270, 0],
      [0, -90],
    ])
      observe(detectedFrame(renderFree(mixed, { yaw, pitch, size: 120 })))
    assert.equal(scan.result?.state, mixed)
    assert.deepEqual(scan.result.colors[0], DEFAULT[0])
  }
})

test('noisy small and tilted logos lock from both grids or a single fitted front with independent U strips', () => {
  for (const [size, pitch, roll] of [
    [64, 35, 23],
    [88, 48, 73],
    [120, 35, 0],
  ]) {
    for (const ink of [blue, dark]) {
      const frame = printed(0.54, ink, { size, pitch, roll, noise: 3 })
      const lock = acquire(frame, SOLVED, DEFAULT)
      assert.equal(lock?.camera.count, 2)
      frame.faces = frame.faces.filter((f) => classify(f.rgb[4]) === 2)
      assert.equal(frame.faces.length, 1)
      const single = acquire(frame, SOLVED, DEFAULT)
      assert.equal(single?.camera.count, 1)
      assert.equal(single.pose, lock.pose)
    }
  }
})

test('printed center at rest, quarter and half turn has independent support without erasing pixel errors', () => {
  const lock = acquire(printed(0, blue, { state: mixed }), mixed, DEFAULT)
  assert.equal(lock.pose, FACES)
  const path = paths.find((p) => p.name === 'U' && p.sign === 1)
  for (const degrees of [0, 90, 180]) {
    const frame = printed(0.61, blue, { state: mixed, degrees })
    const probes = degrees ? path.steps[degrees / 15 - 1] : rest
    const result = measure(lock.camera, sampler(frame, classify), symbols(mixed))(probes, true)
    assert.equal(result.centers, 2)
    assert.equal(result.conflicts, 0)
    assert.ok(result.error > 0)
    assert.ok(clear(result))
  }
})

test('a printed white center permits a confirmed U turn only after seeing motion', () => {
  const lock = acquire(printed(0.58, blue, { state: mixed }), mixed, DEFAULT)
  const tracker = new FreeTracker(mixed, lock.pose, DEFAULT, lock.camera)
  let event
  for (let i = 1; i <= 14 && !event; i++) {
    const degrees = Math.min(90, 15 * i)
    event = tracker.read(printed(0.58, blue, { state: mixed, degrees }), 34 * i)
    if (degrees < 90) assert.ok(!event)
  }
  assert.deepEqual(event, { type: 'move', move: 'U' })
})

test('a split perimeter, a finger crossing a side, darkness and clipped glare cannot stand in for a center', () => {
  const { camera } = acquire(printed(0, blue), SOLVED, DEFAULT)
  for (const [width, ink, offset] of [
    [0.7, blue, 0],
    [0.55, [180, 122, 87], 0.24],
    [0.83, dark, 0],
    [0.8, [255, 255, 255], 0],
  ]) {
    const frame = printed(width, ink, { offset })
    const scan = new Scanner()
    for (let t = 0; t < 170; t += 33) scan.read(frame.faces, t)
    assert.ok(!scan.faces.U && !scan.faces.B)
    assert.equal(sampler(frame, classify).center(camera, 0), false)
    assert.equal(acquire(frame, SOLVED, DEFAULT), null)
  }
})

test('an independently flagged center remains hidden even if perimeter pixels agree', () => {
  for (const flag of ['observed', 'glare']) {
    const frame = printed(0.61, blue)
    const { camera } = acquire(frame, SOLVED, DEFAULT)
    frame.faces.find((f) => classify(f.rgb[4]) === 0)[flag][4] = flag === 'glare'
    const read = sampler(frame, classify)
    assert.equal(read.center(camera, 0), false)
    assert.equal(measure(camera, read, symbols(SOLVED))(rest, true).centers, 1)
    assert.equal(acquire(frame, SOLVED, DEFAULT), null)
  }
})

function present(scan, face, options, start = 0) {
  for (let t = 0; t < 8 && !scan.result; t++) {
    const data = printedView(mixed, face, t, options)
    const { faces } = detectedFrame(data)
    scan.read(faces, start + 33 * t, data)
  }
}

test('one clipped probe among blue strokes requires a continuous rim and a matching interior', () => {
  const scan = new Scanner()
  const { faces } = detectedFrame(printedView(mixed, 0, 0))
  assert.equal(faces.length, 1)
  assert.equal(faces[0].clipped, 1)
  assert.equal(faces[0].glint, true)
  assert.equal(faces[0].observed[4], true)
  present(scan, 0, {})
  assert.ok(scan.faces.U)
  assert.equal(scan.stats.glints, 8)
  assert.equal(scan.stats.clippedCenters, 8)
  assert.equal(scan.stats.rejectedCenters, 0)
  assert.equal(scan.stats.waiting, 3)
})

test('changing print and reflections preserve all 54 labels, even with ink on colored centers', () => {
  for (const shape of ['plain', 'bars', 'cross', 'ring']) {
    const scan = new Scanner()
    for (let i = 0; i < 6; i++) {
      present(
        scan,
        i,
        {
          shape,
          ink: i === 5 ? [147, 24, 36] : blue,
          roll: 15 + 37 * i,
          size: 70 + 10 * i,
          scale: 0.97,
          offset: 0.013,
        },
        i * 300,
      )
    }
    assert.equal(scan.result?.state, mixed, shape + ': ' + scan.message)
    assert.deepEqual(
      scan.result.colors.map((c) => classify(c)),
      [0, 1, 2, 3, 4, 5],
    )
  }
})

test('a broad reflection, washed-out color or finger across the rim leaves the scan open', () => {
  for (const [hidden, effect] of [
    [0, { reflection: 'band' }],
    [0, { finger: true }],
    [2, { reflection: 'wash' }],
  ]) {
    const scan = new Scanner()
    for (let i = 0; i < 6; i++) if (i !== hidden) present(scan, i, { shape: 'plain' }, i * 300)
    assert.equal(Object.keys(scan.faces).length, 5)
    present(scan, hidden, effect, 1800)
    assert.equal(scan.result, null)
    assert.ok(scan.stats.rejectedCenters >= 4)
    if (effect.reflection) assert.ok(scan.stats.glare >= 4)
    else assert.ok(scan.stats.unobserved >= 4)
    assert.equal(scan.faces[FACES[hidden]], undefined)
    present(scan, hidden, { shape: 'ring', roll: 68 }, 2100)
    assert.equal(scan.result?.state, mixed)
  }
})
