import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, POSES, SOLVED, project, turn } from '../src/cube.js'
import { stickers } from '../src/geometry.js'
import { layerFaces, fitLayer, layerProgress, planLayer, viewMove } from '../src/view/layer.js'
import { orbitView, projectLive } from '../src/view/projection.js'
import { oppositeDeskView, pixel } from '../src/tracking/pose.js'
import { renderFree } from './fixtures/free-fixture.js'
import { DEFAULT } from '../src/vision/colors.js'

const front = {
  r: [1, 0, 0],
  d: [0, -1, 0],
  z: [0, 0, 1],
  w: 640,
  h: 360,
  x: 320,
  y: 180,
  f: 576,
  s: 42,
}
const turns = [...FACES].flatMap((f) => [f, f + "'", f + '2'])
const labels = Array.from({ length: 54 }, (_, i) => String.fromCharCode(65 + i)).join('')

test('moves need an explicit confirmation, the exact matching endpoints and motion enabled', () => {
  const after = turn(SOLVED, 'B')
  for (const token of [null, 'Rw', 'U', 'x', "B'", 'B2'])
    assert.equal(planLayer(SOLVED, after, token, 10, false), null)
  assert.equal(planLayer(null, after, 'B', 10, false), null)
  assert.equal(planLayer(SOLVED, after, 'B', 10, true), null)
  const motion = planLayer(SOLVED, after, 'B', 10, false)
  assert.equal(layerProgress(motion, 4), 0)
  assert.equal(layerProgress(motion, 10 + motion.duration * 0.5), 0.5)
  assert.equal(layerProgress(motion, 10 + motion.duration), 1)
  assert.equal(layerProgress(motion, 503), 1)
})

test('the same physical layer turns under all 24 orientations', () => {
  for (const move of turns)
    for (const pose of POSES) {
      assert.equal(turn(project(labels, pose), viewMove(move, pose)), project(turn(labels, move), pose))
    }
})

test('projected stickers converge exactly to the cube engine permutation for every turn', () => {
  for (const move of turns)
    for (const progress of [0, 1]) {
      const target = progress ? turn(labels, move) : labels
      const sources = new Set()
      for (const [dx, dy] of [
        [0, 0],
        [90, 0],
        [180, 0],
        [-90, 0],
        [0, -90],
        [0, 90],
        [-53, 23],
      ]) {
        const camera = orbitView({ ...front, x: 386, y: 145 }, dx, dy)
        for (const face of layerFaces(camera, move, progress)) {
          if (face.cap) continue
          for (let u = face.u0; u < face.u1; u++)
            for (let v = face.v0; v < face.v1; v++) {
              const source = face.index * 9 + u + 3 * v
              sources.add(source)
              const sticker = stickers[target.indexOf(labels[source])]
              const [x, y] = pixel(camera, sticker.center)
              const [a, b] = face.point(u + 0.5, v + 0.5)
              assert.ok(Math.hypot(camera.x + a * camera.s - x, camera.y + b * camera.s - y) < 1e-8, move)
            }
        }
      }
      assert.equal(sources.size, 54)
    }
})

test('orthographic face rotation preserves radius, signed direction and stationary centers', () => {
  const { r, d, z } = front
  for (const [token, sign] of [
    ['F', 1],
    ["F'", -1],
  ]) {
    const layers = layerFaces({ r, d, z }, token, 0.5)
    const face = layers.find((f) => !f.cap && f.index === 2)
    const [x, y] = face.point(1.5, 0.5)
    assert.ok(Math.abs(x - sign * Math.SQRT1_2) < 1e-10)
    assert.ok(Math.abs(y + Math.SQRT1_2) < 1e-10)
    assert.deepEqual(face.point(1.5, 1.5), [0, 0])
    assert.equal(layers[0].cap, true)
    assert.equal(layers.at(-1).moving, true)
  }
})

function contains(face, x, y) {
  const { point, u0, u1, v0, v1 } = face
  const corners = [point(u0, v0), point(u1, v0), point(u1, v1), point(u0, v1)]
  return corners.every(([a, b], i) => {
    const [c, d] = corners[(i + 1) % 4]
    return (c - a) * (y - b) > (d - b) * (x - a)
  })
}

test('occlusion agrees with an independent ray-cast view of a half-turned slab', () => {
  const camera = orbitView(front, -34, 25)
  let visible = 0,
    hidden = 0
  for (const layer of FACES) {
    const faces = layerFaces(camera, layer, 0.5)
    const data = renderFree(SOLVED, { yaw: 34, pitch: 25, size: camera.s * 3, action: layer, degrees: 45 })
    for (const [i, face] of faces.entries()) {
      if (face.cap) continue
      for (let u = face.u0; u < face.u1; u++)
        for (let v = face.v0; v < face.v1; v++) {
          const [x, y] = face.point(u + 0.5, v + 0.5)
          if (faces.slice(i + 1).some((f) => contains(f, x, y))) {
            hidden++
            continue
          }
          const p =
            4 * (Math.floor(camera.x + camera.s * x) + camera.w * Math.floor(camera.y + camera.s * y))
          assert.deepEqual([...data.slice(p, p + 3)], DEFAULT[face.index], layer)
          visible++
        }
    }
  }
  assert.ok(visible > 100)
  assert.ok(hidden > 0)
})

test('outward corners stay visible near the edges of the panel', () => {
  for (const x of [0, 640])
    for (const y of [0, 360])
      for (const move of FACES) {
        const camera = orbitView({ ...front, x, y, s: 86 }, -33, 20)
        const faces = layerFaces(camera, move, 0.5)
        const { cx, cy, scale } = fitLayer(projectLive(camera), faces)
        for (const face of faces) {
          for (const u of [face.u0 - 0.04, face.u1 + 0.04])
            for (const v of [face.v0 - 0.04, face.v1 + 0.04]) {
              const [a, b] = face.point(u, v)
              assert.ok(cx + scale * a > 0 && cx + scale * a < 420)
              assert.ok(cy + scale * b > 0 && cy + scale * b < 340)
            }
        }
      }
})

// Simulated canvas and display ticks. No actual browser or camera access.
test('live layer animation yields immediately to a new turn, gap, jump or reduced-motion preference', async (t) => {
  const frames = new Map()
  let now = 0,
    id = 0,
    paints = 0
  const reduced = { matches: false }
  const gradient = () => ({ addColorStop() {} })
  const ctx = new Proxy(
    { createRadialGradient: gradient, createLinearGradient: gradient, clearRect: () => paints++ },
    {
      get: (target, key) => target[key] ?? (() => {}),
    },
  )
  const canvas = {
    dataset: {},
    width: 840,
    height: 680,
    getContext: () => ctx,
    addEventListener() {},
    setAttribute() {},
  }
  const element = () => ({ getContext: () => ctx, replaceChildren() {}, append() {} })
  const globals = {
    document: { querySelector: (key) => (key === '#cube' ? canvas : element()), createElement: element },
    window: { matchMedia: () => reduced },
    requestAnimationFrame(fn) {
      frames.set(++id, fn)
      return id
    },
    cancelAnimationFrame(key) {
      frames.delete(key)
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else delete globalThis[name]
    })
  }
  t.mock.method(performance, 'now', () => now)
  function tick(ms) {
    assert.equal(frames.size, 1)
    now += ms
    const [key, fn] = frames.entries().next().value
    frames.delete(key)
    fn(now)
  }
  const { drawCube, setLiveView, holdLiveView } = await import('../src/view/model.js')
  const R = turn(SOLVED, 'R'),
    RU = turn(R, 'U')
  drawCube(SOLVED)
  assert.equal(paints, 1)
  drawCube(R, FACES, null, 'R')
  assert.equal(canvas.dataset.turning, 'R')
  assert.equal(paints, 1)
  tick(40)
  assert.equal(paints, 2)
  drawCube(RU, FACES, null, 'U')
  assert.equal(canvas.dataset.turning, 'U')
  tick(40)
  holdLiveView()
  assert.equal(paints, 4)
  assert.equal(frames.size, 0)
  assert.equal(canvas.dataset.turning, '')
  setLiveView(front)
  drawCube(R, FACES, null, "U'")
  tick(50)
  assert.equal(canvas.dataset.turning, "U'")
  tick(90)
  assert.equal(canvas.dataset.turning, '')
  assert.equal(frames.size, 0)
  drawCube(RU, FACES, null, 'U')
  drawCube(SOLVED)
  assert.equal(canvas.dataset.turning, '')
  assert.equal(frames.size, 1)
  tick(40)
  assert.equal(frames.size, 0)
  reduced.matches = true
  drawCube(R, FACES, null, 'R')
  assert.equal(canvas.dataset.turning, '')
  assert.equal(frames.size, 0)
  reduced.matches = false
  drawCube(RU, FACES, null, 'U')
  setLiveView(null)
  assert.equal(frames.size, 0)
  assert.equal(canvas.dataset.turning, '')
})

test('live half turns use the observed arc while preserving canonical notation', () => {
  const { r, d, z } = front
  for (const sign of [-1, 1]) {
    const face = layerFaces({ r, d, z }, 'F2', 0.5, sign).find((f) => !f.cap && f.index === 2)
    const [x, y] = face.point(1.5, 0.5)
    assert.ok(Math.abs(x - sign) < 1e-10)
    assert.ok(Math.abs(y) < 1e-10)
  }
})

test('conditional desk notation needs a level, unambiguous pair facing across the table', () => {
  const c = Math.sqrt(3) / 2
  const camera = { ...front, d: [0, -c, -0.5], z: [0, -0.5, c] }
  const pose = oppositeDeskView(camera)
  assert.equal(pose, 'FLUBRD')
  assert.deepEqual(
    ['L', 'F', "L'", "F'", 'D2'].map((move) => viewMove(move, pose)),
    ['R', 'U', "R'", "U'", 'B2'],
  )
  assert.equal(oppositeDeskView(front), undefined)
  assert.equal(oppositeDeskView({ ...camera, r: [Math.SQRT1_2, Math.SQRT1_2, 0] }), undefined)
})
