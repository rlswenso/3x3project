import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, regrip, turn } from '../src/cube.js'
import { DEFAULT, classifier } from '../src/vision/colors.js'
import { detectedFrame } from './fixtures/frame.js'
import { acquire } from '../src/tracking/tracker.js'
import { degrade } from './fixtures/degrade.js'
import { renderFree } from './fixtures/free-fixture.js'

const mixed = 'R B L U F D R2 U2 F'.split(' ').reduce(turn, SOLVED)
const classify = classifier(DEFAULT)

test('one fitted front and measured adjacent strips resolve all four roll choices', () => {
  for (const state of [SOLVED, mixed]) {
    let pose = FACES
    for (const roll of [0, 90, 180, 270]) {
      const f = detectedFrame(renderFree(state, { yaw: 30, pitch: 0, roll, size: 100 }))
      // Withhold all other fitted grids and all component centers. Only
      // the independently rendered pixels can establish the second face.
      f.faces = f.faces.filter((face) => classify(face.rgb[4]) === 2)
      assert.equal(f.faces.length, 1)
      const lock = acquire(f, state, DEFAULT)
      assert.equal(lock?.pose, pose)
      assert.equal(lock.camera.count, 1)
      assert.equal(lock.seen, 18)
      pose = regrip(pose, 'z')
    }
  }
})

test('real detector on small blurred stickerless cubes keeps one grid and sufficient neighboring pixels', () => {
  for (const [size, yaw, pitch, roll] of [
    [60, 30, 0, 0],
    [70, 30, 22, 18],
    [80, 30, 0, 18],
    [100, -23, 0, 18],
  ]) {
    const f = detectedFrame(degrade(mixed, { size, yaw, pitch, roll }))
    assert.equal(f.faces.length, 1)
    const lock = acquire(f, mixed, DEFAULT)
    assert.equal(lock?.pose, FACES)
    assert.ok(lock.seen >= 17)
    assert.equal(acquire(f, mixed, DEFAULT, lock.camera)?.pose, FACES)
    assert.equal(acquire(f, turn(mixed, 'B'), DEFAULT), null)
    f.faces[0].observed[4] = false
    assert.equal(acquire(f, mixed, DEFAULT, lock.camera), null)
  }
})

test('a lone face or a featureless patch of the correct adjacent color cannot anchor tracking', () => {
  for (const state of [SOLVED, mixed]) {
    const single = detectedFrame(degrade(state, { size: 80, yaw: 0, pitch: 0, roll: 18 }))
    assert.equal(single.faces.length, 1)
    assert.equal(acquire(single, state, DEFAULT), null)
  }
  const view = { size: 100, yaw: 32, pitch: 0 }
  const data = renderFree(SOLVED, view)
  const solid = renderFree(SOLVED, { ...view, seam: 0 })
  // Remove all grooves on R, leaving a red patch exactly where a red
  // face would be. All the projected sticker colors alone still agree.
  for (let i = 0; i < data.length; i += 4) if (solid[i] === DEFAULT[1][0]) data.set(DEFAULT[1], i)
  const flat = detectedFrame(data)
  assert.equal(flat.faces.length, 1)
  assert.equal(acquire(flat, SOLVED, DEFAULT), null)
})
