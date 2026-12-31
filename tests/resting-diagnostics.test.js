import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, turn } from '../src/cube.js'
import { DEFAULT, classifier } from '../src/vision/colors.js'
import { detect } from '../src/vision/detect.js'
import { locate, pixel } from '../src/tracking/pose.js'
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

// Cover whole stickers after detection, so the grids stay but the pixels go.
function ink(frame, points, size) {
  for (const [x, y] of points)
    for (let v = -size; v <= size; v++)
      for (let u = -size; u <= size; u++)
        frame.data.set([10, 10, 12], 4 * (Math.round(y + v) * frame.width + Math.round(x + u)))
}
// The silhouette path needs an outline and no grids.
function outline(state, options) {
  const frame = detectedFrame(
    degrade(SOLVED, { size: 138, yaw: -27, pitch: 26, x: 320, y: 200, ...options }),
  )
  frame.surface = surfaces(frame, classify, state)
  assert.ok(frame.surface?.anchored)
  frame.faces = []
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

test('one grid whose own center pixels go unread lacks a center, not a neighboring side', () => {
  // The grid still counts its center as observed. Only the pixels disagree.
  const frame = lone(detectedFrame(renderFree(mixed, view)))
  ink(frame, [frame.faces[0].points[4]], 20)
  assert.deepEqual(explain(frame, mixed).tried, [{ path: 'one-grid', reason: 'no-center' }])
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

test('a badly fitted pose is unsuitable geometry, not a conflict, even with the right state', () => {
  const frame = detectedFrame(renderFree(mixed))
  frame.faces = frame.faces.slice(0, 2)
  // The second grid was measured beside its stickers.
  frame.faces[1].points = frame.faces[1].points.map(([x, y]) => [x + 14, y + 14])
  const note = explain(frame, mixed)
  assert.deepEqual(note.tried, [
    { path: 'grids', reason: 'bad-geometry' },
    { path: 'shaded', reason: 'bad-geometry' },
  ])
  assert.equal(note.reason, 'bad-geometry')
})

// Measure the two grids of one picture slightly off their stickers. The
// pixels stay the same, so only the fit error changes.
function misread(frame, move) {
  const faces = frame.faces
    .slice(0, 2)
    .map((face) => ({ ...face, points: face.points.map(([x, y], i) => [x + move(i, face), y]) }))
  faces.blobs = frame.faces.blobs
  const picture = { ...frame, faces }
  return { picture, pose: locate(faces, classify, frame.width, frame.height) }
}

test('two grids with a loose fit are still accepted and still say fit', () => {
  const frame = detectedFrame(renderFree(mixed))
  // Neighboring points move apart, which leaves the pose in place.
  const { picture, pose } = misread(frame, (i) => (i % 2 ? 3 : -3))
  assert.ok(pose.error >= 0.06 && pose.error < 0.07)
  for (const note of [undefined, {}]) {
    assert.deepEqual(acquire(picture, mixed, DEFAULT, null, note)?.camera, pose)
    assert.deepEqual(restingCamera(picture, mixed, DEFAULT, note), pose)
    if (note) assert.deepEqual(note, { tried: [{ path: 'grids', reason: 'fit' }], reason: 'fit' })
  }
})

test('only a conflict turns into unsuitable geometry, and only from an error of 0.06', () => {
  const frame = detectedFrame(renderFree(mixed))
  const beside = (d) => misread(frame, (i, face) => (face === frame.faces[1] ? -d : 0))
  const first = (picture, state) => explain(picture, state).tried[0]

  const below = beside(8)
  assert.ok(below.pose.error > 0.059 && below.pose.error < 0.06)
  assert.deepEqual(first(below.picture, turn(mixed, 'U')), { path: 'grids', reason: 'conflict' })
  const above = beside(8.1)
  assert.ok(above.pose.error >= 0.06 && above.pose.error < 0.061)
  assert.deepEqual(first(above.picture, turn(mixed, 'U')), { path: 'grids', reason: 'bad-geometry' })

  // The same loose fit without a contradicted sticker keeps its own reason.
  assert.deepEqual(first(above.picture, mixed), { path: 'grids', reason: 'unclear' })
  ink(
    frame,
    frame.faces.slice(0, 2).map((face) => face.points[4]),
    20,
  )
  assert.deepEqual(first(above.picture, mixed), { path: 'grids', reason: 'no-center' })
})

test('one grid that no camera view can hold is unsuitable geometry', () => {
  const frame = lone(detectedFrame(renderFree(mixed, view)))
  for (const i of [0, 2, 6, 8]) frame.faces[0].points[i][0] += 20
  assert.deepEqual(explain(frame, mixed).tried, [{ path: 'one-grid', reason: 'bad-geometry' }])
})

test('a contradicted sticker outranks centers that were never read', () => {
  const frame = detectedFrame(renderFree(mixed))
  ink(
    frame,
    frame.faces.slice(0, 2).map((face) => face.points[4]),
    20,
  )
  const right = explain(frame, mixed)
  assert.ok(right.tried.every((t) => t.reason === 'no-center'))
  const wrong = explain(frame, turn(mixed, 'U'))
  assert.ok(wrong.tried.every((t) => t.reason === 'conflict'))
})

test('the shaded check asks for more stickers when three sides are visible', () => {
  const frame = detectedFrame(renderFree(mixed))
  assert.equal(frame.faces.length, 3)
  // Fifteen stickers remain: enough for the first check, too few for this one.
  ink(
    frame,
    frame.faces.flatMap((face) => [0, 2, 6, 8].map((i) => face.points[i])),
    12,
  )
  assert.deepEqual(explain(frame, mixed).tried, [
    { path: 'grids', reason: 'unclear' },
    { path: 'shaded', reason: 'few-stickers' },
  ])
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

test('a silhouette can lack sticker detail or fit too loosely', () => {
  const plain = outline(SOLVED, { shadow: 0, noise: 0 })
  const note = {}
  assert.equal(acquire(plain, SOLVED, DEFAULT, null, note), null)
  assert.deepEqual(note.tried[0], { path: 'silhouette', reason: 'weak-side' })

  const loose = outline(SOLVED, { shadow: 0.1 })
  loose.surface = { ...loose.surface, error: 0.15 }
  assert.equal(acquire(loose, SOLVED, DEFAULT, null, note), null)
  assert.deepEqual(note.tried[0], { path: 'silhouette', reason: 'bad-geometry' })

  // Neither failure outranks a later check that located the cube.
  const frame = lone(detectedFrame(renderFree(mixed, view)))
  frame.surface = loose.surface
  assert.deepEqual(explain(frame, mixed).tried, [
    { path: 'silhouette', reason: 'bad-geometry' },
    { path: 'one-grid', reason: 'fit' },
  ])
})

test('a conflict outranks missing evidence but never hides unsuitable geometry', () => {
  const frame = outline(SOLVED, { shadow: 0.1 })
  const missing = explain(frame, turn(SOLVED, 'F'))
  assert.deepEqual(missing.tried, [
    { path: 'silhouette', reason: 'conflict' },
    { path: 'one-grid', reason: 'no-grid' },
  ])
  assert.equal(missing.reason, 'conflict')

  // Two grids with the same center color cannot belong to one cube.
  const [face] = detectedFrame(renderFree(SOLVED)).faces
  frame.faces = [face, face]
  const misfit = explain(frame, turn(SOLVED, 'F'))
  assert.deepEqual(misfit.tried, [
    { path: 'silhouette', reason: 'conflict' },
    { path: 'one-grid', reason: 'bad-geometry' },
  ])
  assert.equal(misfit.reason, 'bad-geometry')
})

test('a note that cannot be written to is ignored', () => {
  const frame = detectedFrame(renderFree(mixed))
  const blank = detectedFrame(new Uint8ClampedArray(640 * 360 * 4).fill(96))
  const plain = restingCamera(frame, mixed, DEFAULT)
  assert.ok(plain)
  for (const note of [Object.freeze({ tried: Object.freeze([]) }), Object.freeze({}), true, 'x', 1, null]) {
    assert.deepEqual(restingCamera(frame, mixed, DEFAULT, note), plain)
    assert.equal(restingCamera(blank, mixed, DEFAULT, note), null)
    assert.deepEqual(acquire(frame, mixed, DEFAULT, null, note).camera, plain)
  }
})

test('a note with a read-only or computed field is ignored as a whole', () => {
  const frame = detectedFrame(renderFree(mixed))
  const blank = detectedFrame(new Uint8ClampedArray(640 * 360 * 4).fill(96))
  const plain = restingCamera(frame, mixed, DEFAULT)
  const fixed = (key) => Object.defineProperty({}, key, { value: 'old' })
  const computed = (key) => Object.defineProperty({}, key, { get: () => 'old' })
  for (const key of ['tried', 'reason'])
    for (const note of [fixed(key), computed(key), Object.create(fixed(key))]) {
      assert.ok(Object.isExtensible(note))
      const names = Object.getOwnPropertyNames(note)
      assert.deepEqual(restingCamera(frame, mixed, DEFAULT, note), plain)
      assert.equal(restingCamera(blank, mixed, DEFAULT, note), null)
      if (key === 'tried') assert.deepEqual(acquire(frame, mixed, DEFAULT, null, note).camera, plain)
      assert.deepEqual(Object.getOwnPropertyNames(note), names)
      assert.equal(note[key], 'old')
    }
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
