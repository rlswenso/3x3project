import { Reconstructor } from '../src/offline/reconstruct.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn, indistinguishableTurn } from '../src/cube.js'
import { Solve } from '../src/offline/session.js'
import { deskEvidence } from '../src/offline/desk-match.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { pixel } from '../src/tracking/pose.js'
import { coords, symbols } from '../src/tracking/evidence.js'
import { renderFree } from './fixtures/free-fixture.js'

const colors = DEFAULT.map((c, i) => (i === 3 ? [246, 250, 0] : i === 4 ? [250, 109, 0] : c))
const classify = classifier(colors)
const bright = [255, 255, 255],
  amber = [252, 183, 0],
  yellow = [252, 250, 125]
const state = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const initial = { state, pose: FACES, colors, source: 'scan' }
const image = renderFree(state, { size: 105, x: 320, y: 180, pitch: 31, yaw: 0 })
const reference = new Solve(initial, () => {})
reference.deskAnchor(image, 640, 360, 0)
const camera = reference.camera
const frame = (data) => ({ data, width: 640, height: 360, faces: [] })

function wash(data) {
  // The three whites, two oranges and two yellows on the front face
  // receive stronger light. Leave the top and center references alone.
  for (let i = 18; i < 27; i++) {
    const rgb = { U: bright, L: amber, D: yellow }[state[i]]
    if (!rgb) continue
    const [u, v] = pixel(camera, coords[i][0])
    for (let y = Math.floor(v) - 19; y <= v + 19; y++)
      for (let x = Math.floor(u) - 19; x <= u + 19; x++) {
        const offset = (y * 640 + x) * 4
        if (DEFAULT[FACES.indexOf(state[i])].every((c, j) => data[offset + j] === c)) data.set(rgb, offset)
      }
  }
  return data
}

function paint(data, i, rgb) {
  for (const point of coords[i]) {
    const [x, y] = pixel(camera, point).map(Math.floor)
    data.set(rgb, 4 * (640 * y + x))
  }
}

test('overexposed desk face remains eligible through repeated fresh frames, conflicts stop the match', () => {
  const data = wash(image.slice())
  const s = new Solve(initial, () => {})
  assert.equal(classify(amber), -1)
  assert.ok(s.deskAnchor(data, 640, 360, 0))
  assert.ok(s.deskAnchor(data, 640, 360, 35))
  assert.equal(s.exposureChecks, 2)
  assert.equal(s.rechecks, 1)
  assert.equal(s.initial.state, state)
  assert.deepEqual(s.initial.colors, colors)
  assert.equal(
    s.deskAnchor(
      renderFree(turn(state, 'R'), { size: 105, x: 320, y: 180, pitch: 31, yaw: 0 }),
      640,
      360,
      65,
    ),
    undefined,
  )
})

test('a clipped center, excessive washout, obstruction, bad geometry or contradictory sticker vetoes a desk match', () => {
  const good = wash(image.slice())
  const check = (data, p = camera) => deskEvidence(frame(data), p, classify, symbols(state), colors)
  assert.ok(check(good))
  const blank = good.slice()
  const [u, v] = pixel(camera, coords[22][0]).map(Math.round)
  for (let y = v - 17; y <= v + 17; y++)
    for (let x = u - 17; x <= u + 17; x++) blank.set(bright, 4 * (640 * y + x))
  assert.equal(check(blank), false)
  for (const [i, rgb] of [
    [26, DEFAULT[1]],
    [24, [110, 90, 80]],
    [24, amber],
  ]) {
    const data = good.slice()
    paint(data, i, rgb)
    assert.equal(check(data), false)
  }
  for (const key of [{ count: 1 }, { error: 0.09 }, { contour: true }, { provisional: true }, { x: 2 }])
    assert.equal(check(good, { ...camera, ...key }), false)
  const data = good.slice()
  for (const i of [21, 23, 24, 25, 26]) paint(data, i, bright)
  assert.equal(check(data), false)
})

test('a bright strip that could hide a different outer turn is never support for the known state', () => {
  const data = image.slice()
  const visible = []
  for (const i of [...Array(27).keys()]) {
    if (i >= 9 && i < 18) continue
    if (i < 3) paint(data, i, bright)
    else visible.push(i)
  }
  assert.ok(indistinguishableTurn(state, visible))
  assert.equal(deskEvidence(frame(data), camera, classify, symbols(state), colors), false)
})

test('only repeated exposed desk measurements before lift can support a visible pickup', () => {
  const lit = wash(image.slice())
  const dark = new Uint8ClampedArray(lit.length)
  function run(lead, first = lit) {
    const engine = new Reconstructor({ initialState: state, colors, startMs: 200, endMs: 340 })
    for (const [t, data] of lead) engine.push(data, 640, 360, t)
    engine.push(first, 640, 360, 210)
    for (const t of [260, 310, 340]) engine.push(dark, 640, 360, t)
    return engine.finish()
  }
  const repeated = [
    [132, lit],
    [165, lit],
  ]
  const result = run(repeated)
  assert.equal(result.stats.exposureStart, true)
  assert.equal(result.stats.initialVerified, true)
  assert.deepEqual(
    result.log.events.map((e) => e.type),
    ['pose', 'gap', 'finish'],
  )
  // The same bright lead-in cannot verify a completely hidden pickup.
  const hidden = run(repeated, dark)
  assert.equal(hidden.stats.initialVerified, false)
  assert.equal(hidden.stats.moves, 0)
  assert.equal(hidden.log.events[0].source, 'unknown')
  assert.equal(hidden.log.events[1].type, 'gap')
  assert.equal(hidden.log.events[1].atMs, 0)
  for (const lead of [
    [[165, lit]],
    [
      [148, lit],
      [165, lit],
    ],
    [
      [0, lit],
      [50, lit],
    ],
    [
      [120, lit],
      [135, dark],
      [165, lit],
    ],
    [],
  ]) {
    const attempt = run(lead)
    assert.equal(attempt.stats.initialVerified, false)
    assert.equal(attempt.stats.moves, 0)
  }
})
