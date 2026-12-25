import test from 'node:test'
import assert from 'node:assert/strict'
import { ScanFlow } from '../src/tracking/flow.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { SOLVED, turn } from '../src/cube.js'
import { detectedFrame } from './fixtures/frame.js'
import { angularDistance, previewView } from '../src/tracking/pose.js'
import { ViewFilter } from '../src/view/view-filter.js'
import { renderFree } from './fixtures/free-fixture.js'

const scramble = "R F' U L B2 D' R2 U".split(' ').reduce(turn, SOLVED)
const classify = classifier(DEFAULT)
function observation(view = {}, state = scramble, cover = 0, mid = view.x ?? 320) {
  const data = renderFree(state, view)
  if (cover)
    for (let y = 0; y < 360; y++)
      for (let x = mid - cover; x < mid + cover; x++) {
        data.set([190, 130, 100, 255], 4 * (640 * y + x))
      }
  return detectedFrame(data)
}

test('interrupted grids use observed blobs with no stored frame or predicted sticker colors', () => {
  const flow = new ScanFlow()
  const start = observation(),
    base = previewView(start, classify)
  assert.ok(base && !base.provisional)
  assert.equal(flow.update(start, base, 0), base)
  // Recycle the anchor frame before attempting to follow its components.
  start.data.fill(0)
  start.faces.length = 0
  start.faces.blobs.length = 0
  const partial = observation({ x: 330, y: 177, roll: 3 }, scramble, 50)
  assert.equal(previewView(partial, classify, base), null)
  assert.ok(partial.faces.blobs.length >= 10)
  const out = flow.update(partial, null, 33)
  assert.equal(out?.sparse, true)
  assert.equal(out.count, 0)
  assert.equal(out.provisional, true)
  assert.ok(Math.hypot(out.x - 330, out.y - 177) < 1.5)
  assert.ok(Math.abs(angularDistance(base, out) - 3) < 1)
  // Only the downstream renderer smooths this motion.
  const filter = new ViewFilter()
  filter.observe(base, 0)
  filter.observe(out, 33)
  filter.step(40)
  assert.ok(filter.current.x > base.x && filter.current.x < out.x)
  const clear = observation({ x: 332, roll: 5 })
  const measured = previewView(clear, classify)
  assert.equal(flow.update(clear, measured, 66), measured)
})

test('synthetic translation, scale and roll remain anchored over five withheld grid fits', () => {
  for (const [size, state] of [
    [72, SOLVED],
    [120, scramble],
  ]) {
    const flow = new ScanFlow()
    for (let k = 0; k <= 5; k++) {
      const f = observation(
        { x: 320 + k * 7, y: 180 - k * 4, size: size * (1 + k * 0.02), roll: 3 * k, noise: 5, seed: k + 1 },
        state,
      )
      const measured = previewView(f, classify)
      assert.ok(measured)
      const out = flow.update(f, k ? null : measured, k * 34)
      assert.ok(out)
      assert.ok(Math.hypot(out.x - measured.x, out.y - measured.y) < 2.5)
      assert.ok(Math.abs(out.s - measured.s) < 0.6)
      assert.ok(angularDistance(out, measured) < 1)
    }
  }
})

test('sparse 3D tilt follows a partially covered cube for five frames without renewing the anchor', () => {
  const view = (k) => ({
    size: 114,
    yaw: 28 + 3 * k,
    pitch: 22 + 2 * k,
    x: 312 + 3 * k,
    y: 170 - k,
    roll: k,
  })
  const start = observation(view(0))
  const base = previewView(start, classify)
  const flow = new ScanFlow()
  flow.update(start, base, 0)
  function covered(k, radius = 12) {
    const frame = observation(view(k), scramble, radius, 320)
    frame.faces.length = 0 // Withhold grids, retain only detected blobs.
    return frame
  }
  for (let k = 1; k <= 5; k++) {
    const out = flow.update(covered(k), null, k * 33)
    assert.ok(out?.rigid && out.sparse && out.provisional)
    assert.equal(out.count, 0)
    const reference = previewView(observation(view(k)), classify)
    assert.ok(angularDistance(out, reference) < 2)
  }
  assert.equal(flow.update(covered(6), null, 198), null)

  // Losing the two-sided fit must stop the preview before its deadline.
  flow.update(start, base, 200)
  assert.ok(flow.update(covered(1), null, 233)?.rigid)
  assert.equal(flow.update(covered(2, 48), null, 266), null)
  assert.equal(flow.update(covered(3), null, 299), null)
})

test('no guess under complete cover, insufficient points, contradictory color, or camera reset', () => {
  const flow = new ScanFlow(),
    frame = observation(),
    base = previewView(frame, classify)
  const limited = observation()
  limited.faces.blobs = limited.faces.blobs.slice(0, 4)
  const unrelated = observation({ palette: DEFAULT.map(() => [230, 32, 250]) })
  const hidden = observation({}, scramble, 320)
  assert.equal(flow.update(frame, null, 0), null)
  for (const f of [hidden, limited, unrelated, { ...frame, width: 320 }]) {
    flow.update(frame, base, 5)
    assert.equal(flow.update(f, null, 35), null)
    assert.equal(flow.update(frame, null, 65), null)
  }
  flow.update(frame, base, 0)
  flow.reset()
  assert.equal(flow.update(frame, null, 30), null)
})

test('a sparse camera cannot become a new anchor or extend the timeout', () => {
  const flow = new ScanFlow(),
    frame = observation(),
    base = previewView(frame, classify)
  flow.update(frame, base, 0)
  const sparse = flow.update(frame, null, 90)
  assert.ok(sparse?.sparse)
  assert.ok(flow.update(frame, sparse, 180)?.sparse)
  assert.equal(flow.update(frame, sparse, 181), null)
  flow.update(frame, base, 200)
  assert.equal(flow.update(frame, null, 320), null)
  flow.update(frame, base, 400)
  assert.equal(flow.update(frame, null, 390), null)
})

test('contradictory displacements of a single repeated-color grid have no winner', () => {
  const frame = observation({ yaw: 0, pitch: 0, size: 108 }, SOLVED)
  const base = previewView(frame, classify)
  const flow = new ScanFlow()
  flow.update(frame, base, 0)
  // Every sticker appears to split into a pair of equally plausible centers.
  const doubled = observation({ yaw: 0, pitch: 0, size: 108 }, SOLVED)
  doubled.faces.blobs = doubled.faces.blobs.flatMap(([x, y]) => [
    [x - 7, y],
    [x + 7, y],
  ])
  assert.equal(flow.update(doubled, null, 34), null)
})

test('a repeated sticker row cannot turn a fast shift into a backwards displacement', () => {
  const flow = new ScanFlow()
  for (const view of [
    { yaw: 0, pitch: 0 },
    { yaw: 45, pitch: 0 },
    { yaw: 28, pitch: 22 },
  ]) {
    const frame = observation({ ...view, size: 108 }, SOLVED)
    const base = previewView(frame, classify)
    assert.ok(base)
    flow.update(frame, base, 0)
    const shifted = observation({ ...view, size: 108, x: 350 }, SOLVED)
    assert.equal(flow.update(shifted, null, 33), null)
  }
})
