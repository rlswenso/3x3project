// Synthetic video only. The fixture receives the ground truth, the scan path
// only gets independently detected grids and monotonically increasing times.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SOLVED, turn } from '../src/cube.js'
import { DEFAULT, classifier } from '../src/vision/colors.js'
import { detect } from '../src/vision/detect.js'
import { Scanner } from '../src/scan/scanner.js'
import { acquire } from '../src/tracking/tracker.js'
import { renderFree } from './fixtures/free-fixture.js'

const scrambles = [
  "R F' D L U R2 F B' D",
  "B D2 L R' B2 D2 R U2 F2 D' R2 U B R' L2 U'",
  "U R2 D' R F D' U2 B2 L U2 D R' B2",
  'F2 R2 U2 R2 D2 L2 U2 D2 B2',
  "D' B2 U' F R B U F2 D2 L2",
]
const states = scrambles.map((moves) => moves.split(' ').reduce(turn, SOLVED))
const width = 640
const height = 360

// Simultaneous translation, rotation around all three axes and a change of
// apparent size. Each endpoint presents a different corner for a short time.
function sweep(t) {
  return {
    yaw: 38 + 180 * t,
    pitch: 34 * Math.cos(t * Math.PI),
    roll: -23 + 98 * t,
    x: 320 + 142 * Math.sin(t * Math.PI * 2),
    y: 180 + 40 * Math.cos(t * Math.PI * 3),
    size: 112 + 34 * Math.sin(t * Math.PI * 2),
  }
}

test('scrambled cube scans during a free camera sweep, in both directions, then acquires for tracking', (t) => {
  const timings = []
  for (const state of states) {
    for (const reverse of [false, true]) {
      const scanner = new Scanner()
      let fit,
        ready = 0
      for (let i = 0; i < 42; i++) {
        const progress = Math.min(i / 36, 1)
        const view = sweep(reverse ? 1 - progress : progress)
        const data = renderFree(state, { ...view, noise: 3, seed: i + 1 })
        const start = performance.now()
        const faces = detect(data, width, height)
        const result = scanner.read(faces, 33 * i, data)
        timings.push(performance.now() - start)
        if (!result) continue
        assert.equal(result.state, state, 'Accepted scan differs from the physical fixture')
        assert.deepEqual(Object.keys(scanner.faces).sort(), [...'BDFLRU'])
        fit = acquire({ data, width, height, faces }, result.state, result.colors, fit?.camera)
        ready = fit ? ready + 1 : 0
        if (ready === 4) break
      }
      assert.equal(ready, 4, 'Could not get 90 ms of tracking lock after scan. ' + scanner.message)
    }
  }
  // Informational only, sensitive to parallel test load. Do not compare this
  // timing to the browser frame-to-model gate.
  timings.sort((a, b) => a - b)
  const p95 = timings[Math.ceil(0.95 * timings.length) - 1]
  t.diagnostic(
    'Node synthetic detection and scan only, ' + timings.length + ' calls, p95 ' + p95.toFixed(2) + ' ms',
  )
})

test('a moving scrambled cube cannot finish with only the near corner or under cover', () => {
  const state = states[1]
  const scanner = new Scanner()
  for (let i = 0; i < 24; i++) {
    const view = sweep(i / 130)
    const data = renderFree(state, { ...view, noise: 5, seed: i + 1 })
    // Withhold the far corner. Cover the near corner midway through the
    // recording, then show the same three faces from a different position.
    if (i >= 8 && i < 16) {
      for (let row = 0; row < height; row++) {
        data.fill(0, (row * width + 160) * 4, (row * width + 600) * 4)
      }
    }
    assert.equal(scanner.read(detect(data, width, height), 33 * i, data), null)
  }
  assert.deepEqual(Object.keys(scanner.faces).sort(), [...'FRU'])
  for (let i = 0; i < 8; i++) {
    const data = renderFree(state, { ...sweep(1 - i / 220), noise: 5, seed: i + 31 })
    scanner.read(detect(data, width, height), 33 * (24 + i), data)
  }
  assert.equal(scanner.result?.state, state)
})

test('center calibration survives different colors, narrow seams, and a moving off-center view', () => {
  const state = states[2]
  const palette = [
    [217, 211, 198],
    [202, 40, 32],
    [16, 137, 49],
    [229, 207, 52],
    [221, 108, 59],
    [25, 63, 173],
  ]
  const scanner = new Scanner()
  for (let i = 0; i < 42 && !scanner.result; i++) {
    const view = sweep(Math.min(i / 36, 1))
    const data = renderFree(state, { ...view, palette, noise: 4, seed: i + 1, seam: 0.025 })
    scanner.read(detect(data, width, height), 33 * i, data)
  }
  assert.equal(scanner.result?.state, state)
  for (const [i, center] of scanner.result.colors.entries()) {
    assert.ok(center.every((channel, j) => Math.abs(channel - palette[i][j]) <= 4))
  }
})

test('a clipped white highlight blocks the center until clean colored pixels return', () => {
  const scanner = new Scanner()
  const state = states[0]
  const image = renderFree(state, { size: 120, yaw: 0, pitch: 0 })
  const shine = image.slice()
  for (let y = 164; y < 196; y++) shine.fill(255, 4 * (y * width + 304), 4 * (y * width + 336))
  for (let i = 0; i < 5; i++) scanner.read(detect(shine, width, height), i * 35, shine)
  assert.deepEqual(scanner.faces, {})
  assert.match(scanner.feedback, /glare/i)
  for (let i = 5; i < 10; i++) scanner.read(detect(image, width, height), i * 35, image)
  assert.deepEqual(Object.keys(scanner.faces), ['F'])
  assert.equal(scanner.feedback, '')
})

test('a warmer view needs corroboration from other white stickers and separation from yellow', () => {
  // Vary all three camera channel gains between faces. The first face
  // has one white sticker, the second has two, the third has the center.
  const views = [
    [-90, 0],
    [0, 0],
    [0, 90],
    [90, 0],
    [180, 0],
    [0, -90],
  ]
  const center = [230, 230, 218]
  const warm = [230, 218, 184]
  const supporting = [230, 224, 201]
  for (const [first, second, accept] of [
    [warm, supporting, true],
    [warm, center, false],
    [[230, 229, 196], supporting, false],
  ]) {
    const scanner = new Scanner()
    for (const [visit, [yaw, pitch]] of views.entries()) {
      const gains = [first, second][visit] ?? center
      const palette = DEFAULT.map((rgb) => rgb.map((v, j) => Math.round((v * gains[j]) / 245)))
      for (let i = 0; i < 6; i++) {
        const data = renderFree(states[0], {
          yaw: yaw + i,
          pitch: pitch - i,
          x: 250 + 15 * visit + i,
          y: 180 + i,
          roll: i * 2,
          noise: 3,
          seed: 1 + visit * 6 + i,
          size: 115,
          palette,
        })
        scanner.read(detect(data, width, height), visit * 450 + i * 40, data)
      }
    }
    assert.equal(Object.keys(scanner.faces).length, 6)
    if (accept) {
      assert.equal(scanner.result?.state, states[0])
      assert.deepEqual(scanner.result.colors[0], center)
      assert.equal(classifier(scanner.result.colors)(first), -1)
    } else {
      assert.equal(scanner.result, null)
      assert.equal(scanner.faces.L, 'LDDBLD?FR')
    }
  }
})
