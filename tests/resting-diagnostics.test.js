import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, turn } from '../src/cube.js'
import { DEFAULT, classifier } from '../src/vision/colors.js'
import { detect } from '../src/vision/detect.js'
import { pixel } from '../src/tracking/pose.js'
import { surfaces } from '../src/tracking/surfaces.js'
import { acquire } from '../src/tracking/acquire.js'
import { restingCamera } from '../src/offline/decoder/resting.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'
import { degrade } from './fixtures/degrade.js'
import { solveClip } from './fixtures/solve-clip.js'

const classify = classifier(DEFAULT)
const mixed = 'R B L U F D R2 U2 F'.split(' ').reduce(turn, SOLVED)
const view = { yaw: 30, pitch: 0, size: 100 }

// Every check also proves that asking for a reason leaves the answer alone.
function explain(frame, state, colors = DEFAULT) {
  const plain = restingCamera(frame, state, colors)
  const note = { atMs: 1234, backward: true }
  assert.deepEqual(restingCamera(frame, state, colors, note), plain)
  assert.equal(note.atMs, 1234)
  assert.equal(note.backward, true)
  assert.equal(note.reason === 'fit', !!plain)
  // Names only. No picture, camera, color or sticker can be read back.
  for (const entry of note.tried) assert.deepEqual(Object.keys(entry), ['path', 'reason'])
  assert.deepEqual(Object.keys(note), ['atMs', 'backward', 'tried', 'reason'])
  return note
}
const lone = (frame) => {
  frame.faces = frame.faces.filter((face) => classify(face.rgb[4]) === 2)
  assert.equal(frame.faces.length, 1)
  return frame
}

test('a clear resting cube is explained as a fit from two grids or from one', () => {
  const both = explain(detectedFrame(renderFree(mixed)), mixed)
  assert.deepEqual(both.tried, [{ path: 'grids', reason: 'fit' }])
  const one = explain(lone(detectedFrame(renderFree(mixed, view))), mixed)
  assert.deepEqual(one.tried, [{ path: 'one-grid', reason: 'fit' }])
})

test('a failed first check does not mask the fallback that located the cube', () => {
  const clip = solveClip({
    seed: 602,
    turns: 50,
    wide: false,
    yaw: -27,
    pitch: 54,
    scale: 24.54,
    grip: 1.1,
    noise: 2.32,
  })
  const { width, height, colors, initialState } = clip
  const frame = detectedFrame(clip.render(0), width, height)
  const found = explain(frame, initialState, colors)
  assert.equal(found.reason, 'fit')
  assert.deepEqual(found.tried, [
    { path: 'grids', reason: 'unclear' },
    { path: 'shaded', reason: 'fit' },
  ])
  const wrong = explain(frame, turn(initialState, 'U'), colors)
  assert.equal(wrong.reason, 'conflict')
})

test('missing grids, missing centers and partly read grids are missing measurements', () => {
  const blank = detectedFrame(new Uint8ClampedArray(640 * 360 * 4).fill(96))
  assert.equal(explain(blank, SOLVED).reason, 'no-grid')

  const unread = lone(detectedFrame(renderFree(mixed, view)))
  unread.faces[0].observed[4] = false
  assert.equal(explain(unread, mixed).reason, 'no-center')

  const partial = lone(detectedFrame(renderFree(mixed, view)))
  for (const i of [0, 1, 2]) partial.faces[0].observed[i] = false
  assert.equal(explain(partial, mixed).reason, 'few-stickers')

  const covered = detectedFrame(renderFree(mixed))
  for (const face of covered.faces) for (const i of [0, 1, 2, 3, 5]) face.observed[i] = false
  assert.equal(explain(covered, mixed).reason, 'few-stickers')
})

test('one grid without a supported neighboring side is named as such', () => {
  const single = detectedFrame(degrade(mixed, { size: 80, yaw: 0, pitch: 0, roll: 18 }))
  assert.equal(explain(single, mixed).reason, 'weak-side')

  // The right colors without any groove cannot establish the second side.
  const data = renderFree(SOLVED, { ...view, yaw: 32 })
  const solid = renderFree(SOLVED, { ...view, yaw: 32, seam: 0 })
  for (let i = 0; i < data.length; i += 4) if (solid[i] === DEFAULT[1][0]) data.set(DEFAULT[1], i)
  assert.equal(explain(detectedFrame(data), SOLVED).reason, 'weak-side')
})

test('grids that no single cube can hold are unsuitable geometry', () => {
  const frame = detectedFrame(renderFree(mixed))
  assert.ok(frame.faces.length >= 2)
  frame.faces = frame.faces.slice(0, 2)
  frame.faces[1].rgb[4] = frame.faces[0].rgb[4]
  assert.equal(explain(frame, mixed).reason, 'bad-geometry')
})

test('a wrong state is a conflict for two grids and for one', () => {
  assert.equal(explain(detectedFrame(renderFree(mixed)), turn(mixed, 'U')).reason, 'conflict')
  assert.equal(explain(lone(detectedFrame(renderFree(mixed, view))), turn(mixed, 'R')).reason, 'conflict')
})

test('two quarter turns that explain one grid equally well stay ambiguous', () => {
  // No real cube looks like this. Only the printed neighboring centers
  // differ, and the pixels that would separate them are covered by ink.
  const state = [...'URFDLB'].map((c) => (c === 'F' ? 'F'.repeat(9) : 'BBBB' + c + 'BBBB')).join('')
  const paintCenter = (face, u, v) =>
    face === 1 && Math.max(Math.abs(u), Math.abs(v)) < 0.29 ? DEFAULT[5] : null
  const frame = lone(detectedFrame(renderFree(state, { ...view, size: 130, paintCenter })))
  const note = explain(frame, state)
  assert.deepEqual(note.tried, [{ path: 'one-grid', reason: 'ambiguous' }])
})

test('disagreeing pixels without a contradicted sticker keep an explicit unknown', () => {
  const frame = detectedFrame(renderFree(mixed))
  const camera = restingCamera(frame, mixed, DEFAULT)
  // Spoil two of five sample points on every sticker. Three still match.
  const read = frame.data
  for (const face of frame.faces)
    for (const [x, y] of face.points)
      for (const [dx, dy] of [
        [-0.28, -0.28],
        [0.28, 0.28],
      ])
        for (let v = -3; v <= 3; v++)
          for (let u = -3; u <= 3; u++) {
            const at = 4 * (Math.round(y + dy * camera.s + v) * 640 + Math.round(x + dx * camera.s + u))
            read.set([10, 10, 12], at)
          }
  const note = {}
  const plain = acquire(frame, mixed, DEFAULT)
  assert.equal(acquire(frame, mixed, DEFAULT, null, note), plain)
  assert.equal(plain, null)
  assert.deepEqual(note.tried, [{ path: 'grids', reason: 'unclear' }])
})

test('a silhouette is explained on its own path and a note is fresh for each picture', () => {
  const pose = { size: 138, yaw: -27, pitch: 26, x: 320, y: 200 }
  const frame = detectedFrame(degrade(SOLVED, { ...pose, shadow: 0.1, seed: 1 }))
  frame.faces = []
  frame.surface = surfaces(frame, classify, SOLVED)
  assert.ok(frame.surface?.anchored)
  const note = {}
  const lock = acquire(frame, SOLVED, DEFAULT, null, note)
  assert.ok(lock)
  assert.deepEqual(note.tried, [{ path: 'silhouette', reason: 'fit' }])
  assert.equal(acquire(frame, turn(SOLVED, 'F'), DEFAULT, null, note), null)
  assert.equal(note.tried[0].reason, 'conflict')
  assert.ok(pixel(lock.camera, [0, 0, 1.5]))
})

test('a hand or cover over a resting cube is explained per time and direction', () => {
  const clip = solveClip({ seed: 3201, moves: "R U R' U'", width: 480, height: 270, samples: 1, fps: 30 })
  const { width, height, colors, initialState, times } = clip
  const notes = []
  for (const [i, atMs] of times.entries()) {
    if (atMs >= 0) break
    if (i % 4) continue
    const data = clip.render(i)
    if (i < 8) data.fill(96)
    const note = { atMs, backward: false }
    const picture = { data, width, height, faces: detect(data, width, height) }
    restingCamera(picture, initialState, colors, note)
    notes.push(note)
  }
  assert.deepEqual(
    notes.slice(0, 2).map((n) => n.reason),
    ['no-grid', 'no-grid'],
  )
  assert.equal(notes.at(-1).reason, 'fit')
  assert.ok(notes.every((n, i) => !i || n.atMs > notes[i - 1].atMs))
})
