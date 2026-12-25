import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, turn } from '../src/cube.js'
import { Scanner, classifyCenter } from '../src/scan/scanner.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'

const state = "R U D' F2 B L".split(' ').reduce(turn, SOLVED)

// First show F/R together. As the cube translates, cover the outer columns
// with two opaque strips. Either all of F remains, or just its last two
// columns and the first of R. Both apparent centers are green.
function grip(size, i, folded) {
  const x = 320 - Math.min(2, i) * size * 0.11 + i
  const data = renderFree(state, { size, x, y: 180 + i, yaw: 45, pitch: 0, noise: 3, seed: i + 1 })
  if (i) {
    const left = Math.round(x - size * (folded ? 0.5 : 0.8))
    const right = Math.round(x + size * (folded ? 0.25 : 0))
    for (let row = 100; row < 260; row++)
      for (let col = 200; col < 430; col++)
        if (col < left || col >= right) data.set([183, 123, 87], 4 * (row * 640 + col))
  }
  return detectedFrame(data)
}

for (const folded of [false, true]) {
  test('brief single-face continuation ' + (folded ? 'rejects a fold' : 'keeps the original face'), () => {
    for (const size of [56, 90, 110]) {
      const scan = new Scanner()
      for (let i = 0; i < 7; i++) {
        const { faces, data } = grip(size, i, folded)
        scan.read(faces, i * 33, data)
        if (i === 0) {
          assert.equal(scan.model.view?.provisional, false)
          continue
        }
        assert.equal(faces.length, 1)
        assert.equal(faces[0].partial, false)
        assert.equal(classifyCenter(faces[0].rgb[4]), 2)
      }
      assert.deepEqual(scan.faces, folded ? {} : { F: state.slice(18, 27) })
      assert.equal(scan.model.rejected, folded ? 1 : 0)
    }
  })
}
