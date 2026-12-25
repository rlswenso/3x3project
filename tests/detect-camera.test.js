// Synthetic stress conditions only. Do not use these as hardware scores.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, FACES, turn } from '../src/cube.js'
import { DEFAULT, classifier } from '../src/vision/colors.js'
import { detect } from '../src/vision/detect.js'
import { renderFree } from './fixtures/free-fixture.js'
import { degrade } from './fixtures/degrade.js'

const mixed = 'R B L U F D R2 U2 F'.split(' ').reduce(turn, SOLVED)
const classify = classifier(DEFAULT)
const read = (rgb) => FACES[classify(rgb)] ?? '?'
const rotate = (s) => [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => s[i]).join('')

test('thin grooves under blur and noise preserve the near face and motion candidates', () => {
  for (const state of [SOLVED, mixed])
    for (const options of [
      { yaw: 0, pitch: 0 },
      { yaw: 4, pitch: 7, roll: 14, size: 82 },
      { size: 103, roll: -19 },
      { size: 142, blur: 2 },
      { size: 103, blur: 4 },
    ]) {
      const faces = detect(degrade(state, options), 640, 360)
      const front = faces.find((face) => read(face.rgb[4]) === 'F')
      assert.ok(front, JSON.stringify(options))
      assert.ok(front.observed.filter(Boolean).length >= 8)
      assert.ok(faces.blobs.length >= 8)
      for (const face of faces) {
        const letters = face.rgb.map(read).join('')
        const index = FACES.indexOf(letters[4])
        const expected = state.slice(index * 9, index * 9 + 9)
        assert.ok(
          [expected, rotate(expected), rotate(rotate(expected)), rotate(rotate(rotate(expected)))].some(
            (s) => face.observed.every((visible, i) => !visible || s[i] === letters[i]),
          ),
          letters,
        )
      }
    }
})

test('a broad center logo can be read from its surrounding color and four grooved edges', () => {
  const data = degrade(SOLVED, { yaw: 0, pitch: 0, logo: true, shadow: 0.75, size: 120 })
  const [face] = detect(data, 640, 360)
  assert.equal(face.observed[4], true)
  assert.equal(read(face.rgb[4]), 'F')
})

test('a hand-colored patch and textured background alone cannot produce a grid', () => {
  for (const noise of [3, 7, 12])
    assert.equal(detect(degrade(mixed, { cover: true, noise }), 640, 360).length, 0)
})

test('a clipped reflection is excluded from the color vote and a washed-out sticker is flagged', () => {
  for (const symbol of 'DRLFB') {
    const image = renderFree(symbol.repeat(54), { yaw: 0, pitch: 0, size: 135 })
    function reflection(radius, rgb) {
      for (let y = 161; y < 199; y++)
        for (let x = 320 - radius; x < 320 + radius; x++) image.set(rgb, 4 * (y * 640 + x))
      return detect(image, 640, 360)[0]
    }
    const localized = reflection(8, [255, 255, 255])
    assert.equal(localized.glare[4], false)
    assert.equal(localized.observed[4], true)
    assert.equal(read(localized.rgb[4]), symbol)
    const severe = reflection(18, [255, 255, 255])
    assert.equal(severe.glare[4], true)
    assert.equal(severe.observed[4], false)
    assert.equal(severe.partial, true)
  }
})

test('small, defocused faces retain sticker order across dark borders and thin grooves', () => {
  const front = mixed.slice(18, 27)
  const orders = [front, rotate(front), rotate(rotate(front)), rotate(rotate(rotate(front)))]
  for (const size of [55, 65, 75]) {
    for (const view of [
      { yaw: 0, pitch: 0, roll: 0, seam: 0.075, shadow: 0.95, blur: 3 },
      { yaw: 6, pitch: -11, roll: 150 },
      { yaw: 22, pitch: 5, roll: 20 },
      { yaw: 40, pitch: 20, roll: 45 },
    ]) {
      const image = degrade(mixed, { size, ...view })
      const faces = detect(image, 640, 360)
      const visible = faces.find((f) => f.observed[4] && read(f.rgb[4]) === 'F')
      assert.ok(visible, JSON.stringify({ size, ...view }))
      assert.ok(visible.observed.filter(Boolean).length >= 8)
      const letters = visible.rgb.map(read)
      assert.ok(
        orders.some((order) => visible.observed.every((seen, i) => !seen || order[i] === letters[i])),
      )
    }
  }
})

test('a fingertip crossing a perimeter sticker cannot count as sticker evidence', () => {
  for (const size of [55, 65, 75]) {
    const image = degrade(mixed, { size, yaw: 0, pitch: 0, shadow: 0.95, seam: 0.063 })
    for (let y = 165; y < 195; y++)
      for (let x = 320 + Math.round(size / 6); x < 407; x++) image.set([183, 123, 87], 4 * (y * 640 + x))
    const [face] = detect(image, 640, 360)
    assert.ok(face)
    const covered = face.points.findIndex(([x, y]) => Math.hypot(x - 320 - size / 3, y - 180) < 5)
    assert.ok(covered >= 0)
    assert.equal(face.observed[covered], false)
    assert.equal(face.partial, true)
  }
})

// A solved stickerless cube with rounded corners. The tiny gaps at the
// four junctions survive after glare has nearly filled the seam shadows.
function roundedCube(size, roll, { grooves = true, missing = false } = {}) {
  const data = renderFree(SOLVED, { size, roll, yaw: 35, pitch: 0, seam: 0 })
  const a = (roll * Math.PI) / 180,
    b = (35 * Math.PI) / 180
  const c = Math.cos(a),
    s = Math.sin(a),
    x = Math.sin(b),
    z = Math.cos(b)
  function darken([i, j, k], factor, radius) {
    const scale = 576 / ((576 * 3) / size - x * i - z * k)
    const u = 320 + scale * ((z * i - x * k) * c + s * j)
    const v = 180 + scale * ((z * i - x * k) * s - c * j)
    for (let y = Math.floor(v - radius); y <= v + radius; y++)
      for (let x = Math.floor(u - radius); x <= u + radius; x++) {
        const d = Math.hypot(x + 0.5 - u, y + 0.5 - v)
        const at = 4 * (x + y * 640)
        if (d < radius)
          for (let channel = 0; channel < 3; channel++)
            data[at + channel] *= factor + (1 - factor) * (d / radius) ** 2
      }
  }
  for (const face of [(u, v) => [u, v, 1.5], (u, v) => [1.5, v, -u]]) {
    for (const u of [-0.5, 0.5]) {
      if (grooves)
        for (let k = -35; k <= 35; k++) {
          if (missing && u > 0 && Math.abs(k / 24 - 0.5) < 0.25) continue
          darken(face(u, k / 24), 0.95, 1.2)
          darken(face(k / 24, u), 0.95, 1.2)
        }
      for (const v of [-0.5, 0.5]) if (!missing || u < 0 || v < 0) darken(face(u, v), 0.43, 2.3)
    }
  }
  return data
}

test('faint seams plus four rounded junctions recover adjacent lattices without inventing motion points', () => {
  for (const [size, roll] of [
    [75, 0],
    [75, 19],
    [90, 82],
    [110, 19],
  ]) {
    const data = roundedCube(size, roll)
    const faces = detect(data, 640, 360)
    assert.deepEqual(faces.map((f) => read(f.rgb[4])).sort(), ['F', 'R'])
    assert.ok(faces.blobs.length < 5)
    for (const f of faces) {
      assert.ok(!f.partial)
      assert.equal(f.rgb.map(read).join(''), read(f.rgb[4]).repeat(9))
    }
  }
})

test('four marks without seams, missing junctions or a covered patch cannot supply the lattice', () => {
  for (const options of [{ grooves: false }, { missing: true }]) {
    assert.equal(detect(roundedCube(75, 19, options), 640, 360).length, 0)
  }
  const data = roundedCube(90, 0)
  const first = detect(data, 640, 360)
  const front = first.find((f) => read(f.rgb[4]) === 'F')
  const [u, v] = front.points[4].map(Math.round)
  for (let y = v - 10; y < v + 10; y++)
    for (let x = u - 9; x < u + 9; x++) data.set([180, 132, 102], 4 * (x + 640 * y))
  assert.equal(
    detect(data, 640, 360).some((f) => read(f.rgb[4]) === 'F' && f.observed[4]),
    false,
  )
})

test('the degraded fixture keeps stickers with the same red channel as a seam or background', () => {
  for (const red of [10, 78]) {
    const palette = Array(6).fill([red, 100, 200])
    const data = degrade(SOLVED, { palette, yaw: 0, pitch: 0, noise: 0, blur: 0, shadow: 1 })
    const at = 4 * (180 * 640 + 320)
    assert.deepEqual([...data.slice(at, at + 3)], [Math.round(0.82 * red), 82, 164])
  }
})
