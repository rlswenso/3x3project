import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, FACES, turn } from '../src/cube.js'
import { Scanner, classifyCenter } from '../src/scan/scanner.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'

const mixed = "R U D' F2 B L".split(' ').reduce(turn, SOLVED)
const scene = (yaw, pitch = 0, state = SOLVED) =>
  detectedFrame(renderFree(state, { yaw, pitch, size: 120 }))
const id = (face) => FACES[classifyCenter(face.rgb[4])]

// Keep the camera intrinsics and independent measurements even when
// withholding one of the detector's fitted lattices.
function grids({ faces, width, height }, keep, blobs = faces.blobs) {
  return Object.assign(
    faces.filter((f) => keep.includes(id(f))),
    { width, height, blobs },
  )
}
function collect(faces, data) {
  const scan = new Scanner()
  for (let i = 0; i < 6; i++) scan.read(faces, 33 * i, data)
  return scan
}

test('repeating a plausible grid spanning the F/R fold cannot establish a scan face', () => {
  const frame = scene(45)
  // Take the third, fourth and fifth columns in screen order. The
  // apparent center is actually the middle-left sticker of R.
  const cells = frame.faces.flatMap((f) => f.points.map((point, i) => ({ point, rgb: f.rgb[i] })))
  const byX = (a, b) => a.point[0] - b.point[0]
  const strip = cells
    .sort(byX)
    .slice(6, 15)
    .sort((a, b) => a.point[1] - b.point[1])
  const rowMajor = [0, 3, 6].flatMap((k) => strip.slice(k, k + 3).sort(byX))
  const seam = {
    points: rowMajor.map((c) => c.point),
    rgb: rowMajor.map((c) => c.rgb),
    observed: Array(9).fill(true),
    glare: Array(9).fill(false),
  }
  assert.equal(seam.rgb.map((c) => FACES[classifyCenter(c)]).join(''), 'FRRFRRFRR')
  const faces = grids(frame, '')
  faces.push(seam)
  const scan = collect(faces, frame.data)
  assert.equal(scan.model.rejected, 1)
  assert.deepEqual(scan.faces, {})
})

test('a frontal face can stand alone while a foreshortened one needs a neighbor', () => {
  for (const yaw of [0, 45]) {
    const frame = scene(yaw)
    const front = grids(frame, 'F')
    assert.equal(front.length, 1)
    const scan = collect(front, frame.data)
    assert.deepEqual(scan.faces, yaw === 0 ? { F: 'FFFFFFFFF' } : {})
  }
})

test('a paired view supports a brief single-plane continuation, then stops supplying votes', () => {
  const frame = scene(45, 0, mixed)
  const scan = new Scanner()
  scan.read(frame.faces, 0, frame.data)
  assert.equal(scan.model.view.provisional, false)
  const front = grids(frame, 'F')
  for (let t = 50; t <= 350; t += 50) scan.read(front, t, frame.data)
  assert.equal(scan.model.view.provisional, true)
  assert.deepEqual(scan.faces, { F: mixed.slice(18, 27) })
  assert.deepEqual(scan.captures.F.links, ['R'])
  scan.read(front, 450, frame.data)
  assert.equal(scan.model.view, null)
  assert.equal(scan.model.rejected, 1)
  assert.equal(scan.streaks.F.last, 350)
})

test('recovering a missing third grid requires a measured center blob and matching pixels', () => {
  const frame = scene(36, 35, mixed)
  const top = frame.faces.find((f) => id(f) === 'U')
  const pair = grids(frame, 'FR')
  assert.equal(pair.length, 2)
  const two = { F: mixed.slice(18, 27), R: mixed.slice(9, 18) }
  assert.deepEqual(collect(pair, frame.data).faces, { ...two, U: mixed.slice(0, 9) })
  assert.deepEqual(collect(pair).faces, two)
  // Geometry and blob locations still agree, but a blue center contradicts U.
  const wrongCenter = mixed.slice(0, 4) + 'B' + mixed.slice(5)
  assert.deepEqual(collect(pair, scene(36, 35, wrongCenter).data).faces, two)
  const [cx, cy] = top.points[4]
  const blobs = pair.blobs.filter(([x, y]) => Math.hypot(x - cx, y - cy) > 6)
  assert.ok(blobs.length < pair.blobs.length)
  const missing = collect(grids(frame, 'FR', blobs), frame.data)
  assert.deepEqual(missing.faces, two)
  assert.equal(missing.partial.U, undefined)
})

test('a projected third plane cannot override a center flagged for occlusion or glare', () => {
  for (const glare of [false, true]) {
    const frame = scene(36, 35, mixed)
    const top = frame.faces.find((f) => id(f) === 'U')
    top.observed[4] = false
    top.partial = true
    top.glare[4] = glare
    const scan = collect(frame.faces, frame.data)
    assert.deepEqual(Object.keys(scan.faces).sort(), ['F', 'R'])
    assert.equal(scan.partial.U, undefined)
  }
})
