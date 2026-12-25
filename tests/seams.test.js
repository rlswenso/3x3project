import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, FACES, project, turn } from '../src/cube.js'
import { DEFAULT, classifier } from '../src/vision/colors.js'
import { acquire } from '../src/tracking/acquire.js'
import { hasStructure } from '../src/tracking/seams.js'
import { pixel } from '../src/tracking/pose.js'
import { surfaces } from '../src/tracking/surfaces.js'
import { detectedFrame } from './fixtures/frame.js'
import { degrade } from './fixtures/degrade.js'
import { renderFree } from './fixtures/free-fixture.js'

const pose = 'LUFRDB'
const cube = project(SOLVED, pose)
const view = { size: 138, yaw: -27, pitch: 26, x: 320, y: 200 }
const classify = classifier(DEFAULT)

function contours(data) {
  const frame = { data, width: 640, height: 360, faces: [] }
  frame.surface = surfaces(frame, classify, SOLVED)
  assert.ok(frame.surface?.anchored)
  return frame
}

test('faint grooves under defocus and noise still anchor a solved cube without fitted grids', () => {
  for (const yaw of [-27, -5]) {
    for (let seed = 1; seed <= 5; seed++) {
      const data = degrade(cube, { ...view, yaw, shadow: 0.1, seed })
      const frame = detectedFrame(data)
      frame.surface = surfaces(frame, classify, SOLVED)
      const lock = acquire(frame, SOLVED, DEFAULT)
      assert.equal(lock?.pose, pose)
      assert.ok(lock.camera.contour)
      assert.equal(acquire(frame, turn(SOLVED, 'F'), DEFAULT), null)
    }
  }
})

test('a flat dim silhouette with independent pixel noise cannot supply groove evidence', () => {
  const palette = DEFAULT.map((color) => color.map((channel) => channel * 0.65))
  for (let seed = 1; seed <= 20; seed++) {
    const frame = contours(renderFree(cube, { ...view, palette, seam: 0, noise: 23, seed }))
    assert.equal(acquire(frame, SOLVED, DEFAULT), null)
  }
})

test('a bright face needs three independent shallow junctions when long seams are unresolved', () => {
  const frame = contours(renderFree(cube, { ...view, seam: 0 }))
  const p = frame.surface
  const orange = FACES.indexOf('L')
  for (const [i, [u, v]] of [
    [-0.5, -0.5],
    [0.5, -0.5],
    [-0.5, 0.5],
  ].entries()) {
    const [x, y] = pixel(p, [-1.5, u, v])
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const at = 4 * ((Math.floor(y) + dy) * frame.width + Math.floor(x) + dx)
        frame.data[at] -= 20
      }
    assert.equal(hasStructure(frame, p, orange), i === 2)
  }
  assert.equal(acquire(frame, SOLVED, DEFAULT), null)
})

test('real grooves on just one of three matching colored surfaces are insufficient', () => {
  const data = degrade(cube, { ...view, shadow: 0.12 })
  const flat = degrade(cube, { ...view, shadow: 0 })
  // Keep only green seam detail. Noise, lighting and outlines match.
  for (let i = 0; i < data.length; i += 4) if (flat[i + 1] < flat[i]) data.set(flat.subarray(i, i + 3), i)
  const frame = contours(data)
  const p = frame.surface
  const details = p.sides.filter((id) => hasStructure(frame, p, id))
  assert.deepEqual(details, [FACES.indexOf('F')])
  assert.equal(acquire(frame, SOLVED, DEFAULT), null)
})
