import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, FACES, turn } from '../src/cube.js'
import { DEFAULT } from '../src/vision/colors.js'
import { detect } from '../src/vision/detect.js'
import { renderFree } from './fixtures/free-fixture.js'
import { renderFrame } from './fixtures/render-fixture.js'

const scrambled = 'R B L U F D R2 U2 F'.split(' ').reduce(turn, SOLVED)
const rotate = (s) => [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => s[i]).join('')

function nearest(rgb) {
  const errors = DEFAULT.map((color) => Math.hypot(...color.map((v, i) => v - rgb[i])))
  const distance = Math.min(...errors)
  assert.ok(distance < 23)
  return FACES[errors.indexOf(distance)]
}

function check(faces, expected, state = scrambled) {
  const names = []
  for (const { rgb, points, corners, observed, partial } of faces) {
    assert.equal(partial, false)
    assert.equal(points.length, 9)
    assert.equal(corners.length, 4)
    assert.equal(observed.filter(Boolean).length, 9)
    const [[x, y], [a, b], , [c, d]] = points
    assert.ok((a - x) * (d - y) - (b - y) * (c - x) > 0, 'face is not mirrored')
    const read = rgb.map(nearest).join('')
    const id = FACES.indexOf(read[4])
    names.push(read[4])
    const face = state.slice(9 * id, 9 * id + 9)
    assert.ok(
      [face, rotate(face), rotate(rotate(face)), rotate(rotate(rotate(face)))].includes(read),
      'Wrong sticker order on ' + read[4] + ' face: ' + read,
    )
  }
  assert.deepEqual(names.sort(), [...expected].sort())
}

test('detects and reads all three faces anywhere in a synthetic camera frame', () => {
  for (const options of [
    { x: 120, y: 110, size: 65, yaw: 28, pitch: 22, roll: 55 },
    { x: 513, y: 243, size: 100, yaw: 32, pitch: 27, roll: -48 },
    { x: 314, y: 164, size: 182, yaw: 49, pitch: 32, roll: 120 },
    { x: 540, y: 100, size: 88, yaw: -38, pitch: -21, roll: 128 },
    { width: 800, height: 450, x: 208, y: 240, size: 130, yaw: 36, pitch: 33, roll: 23, noise: 8 },
  ]) {
    const frame = renderFree(scrambled, options)
    const faces = detect(frame, options.width ?? 640, options.height ?? 360)
    check(faces, options.yaw < 0 ? 'FLD' : 'URF')
    assert.ok(faces.blobs.length >= 23)
  }
})

test('one face head-on and two faces meeting along an edge retain distinct grids', () => {
  for (const state of [scrambled, SOLVED]) {
    const front = renderFree(state, { yaw: 0, pitch: 0, size: 120, roll: -110 })
    check(detect(front, 640, 360), 'F', state)
    // Both faces have the same projected width. A single best-fit 3×3
    // could incorrectly span the seam between F and R.
    const edge = renderFree(state, { yaw: 45, pitch: 0, size: 75 })
    check(detect(edge, 640, 360), 'FR', state)
  }
})

test('reads the independent diagonal fixture in solved and scrambled states', () => {
  for (const state of [SOLVED, scrambled])
    for (const size of [90, 180, 250]) {
      const image = renderFrame(state, '', 0, size)
      check(detect(image, size, size), 'FRU', state)
    }
})

test('recovers shallow blurred grooves separating identical stickerless pieces', () => {
  const sharp = renderFree(SOLVED, { size: 135, yaw: 0, pitch: 0 })
  // Simulate reflected light filling the grooves, followed by lens blur.
  for (let i = 0; i < sharp.length; i += 4) if (sharp[i] === 10) sharp.set([14, 142, 73], i)
  const blurred = sharp.slice()
  for (let y = 1; y < 359; y++)
    for (let x = 1; x < 639; x++)
      for (let c = 0; c < 3; c++) {
        const i = (640 * y + x) * 4 + c
        blurred[i] = (4 * sharp[i] + sharp[i - 4] + sharp[i + 4] + sharp[i - 2560] + sharp[i + 2560]) / 8
      }
  check(detect(blurred, 640, 360), 'F', SOLVED)
})

test('a small printed center mark does not override the surrounding sticker color', () => {
  const image = renderFree(SOLVED, { yaw: 0, pitch: 0, size: 120 })
  for (let y = 174; y < 186; y++) image.fill(0, 4 * (y * 640 + 313), 4 * (y * 640 + 327))
  check(detect(image, 640, 360), 'F', SOLVED)
})

test('marks an inferred center as unobserved and supplies independent motion candidates', () => {
  const image = renderFree(scrambled, { yaw: 0, pitch: 0, size: 120 })
  for (let y = 160; y < 200; y++) image.fill(0, 4 * (y * 640 + 300), 4 * (y * 640 + 340))
  const [face] = detect(image, 640, 360)
  assert.ok(face.partial)
  assert.equal(face.observed[4], false)
  assert.equal(face.observed.filter(Boolean).length, 8)
  assert.ok(Math.hypot(face.points[4][0] - 320, face.points[4][1] - 180) < 1)
  const moving = detect(renderFree(scrambled, { action: 'R', degrees: 43 }), 640, 360)
  assert.ok(moving.blobs.length >= 12)
  assert.ok(moving.blobs.every((p) => p.length === 2 && p.every(Number.isFinite)))
})

test('ignores blank frames, a seamless solid face, two rows, and larger repeating patterns', () => {
  const image = new Uint8ClampedArray(640 * 360 * 4)
  assert.equal(detect(image, 640, 360).length, 0)
  const plain = renderFree(SOLVED, { yaw: 0, pitch: 0, seam: 0 })
  assert.equal(detect(plain, 640, 360).length, 0)
  for (const [rows, cols] of [
    [2, 3],
    [4, 4],
    [6, 8],
    [15, 15],
  ]) {
    image.fill(0)
    for (let y = 0; y < rows * 12; y++)
      for (let x = 0; x < cols * 12; x++) {
        if (x % 12 < 10 && y % 12 < 10) image.set([152, 150, 148, 255], 4 * ((y + 60) * 640 + x + 80))
      }
    assert.equal(detect(image, 640, 360).length, 0)
  }
})

test('reuses cleared pixel storage across frames, including after an interrupted read', (t) => {
  const width = 181,
    height = 143
  const frame = renderFree(scrambled, { width, height, size: 90, yaw: 0, pitch: 0 })
  const copy = frame.slice()
  const blank = new Uint8ClampedArray(frame.length)
  const interrupted = Array.from(frame)
  Object.defineProperty(interrupted, 4 * (width * 110 + 1), {
    get() {
      throw new Error('Interrupted read')
    },
  })

  // Inspect the actual backing storage without exposing it through the detector API.
  const types = ['Uint8Array', 'Int32Array', 'Uint16Array'].map((name) => t.mock.method(globalThis, name))
  const planes = () =>
    types
      .flatMap((type) => type.mock.calls.map((call) => call.result))
      .filter((a) => a.length === width * height)
  const cleared = () => planes().every((plane) => !plane.some(Boolean))

  const first = detect(frame, width, height)
  check(first, 'F')
  const count = planes().length
  assert.ok(count > 0)
  assert.ok(cleared())
  assert.throws(() => detect(interrupted, width, height), /Interrupted read/)
  assert.ok(cleared())
  const empty = detect(blank, width, height)
  assert.equal(empty.length, 0)
  assert.equal(empty.blobs.length, 0)
  assert.deepEqual(detect(frame, width, height), first)
  assert.equal(planes().length, count)
  assert.ok(cleared())
  assert.deepEqual(frame, copy)
})
