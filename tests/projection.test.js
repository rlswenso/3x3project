import test from 'node:test'
import assert from 'node:assert/strict'
import { normals, stickers } from '../src/geometry.js'
import { dot, pixel, surfaceFacing } from '../src/tracking/pose.js'
import { orbitView, projectLive } from '../src/view/projection.js'

const camera = {
  w: 640,
  h: 360,
  f: 576,
  s: 38,
  x: 320,
  y: 180,
  r: [1, 0, 0],
  d: [0, -1, 0],
  z: [0, 0, 1],
}

test('live view follows horizontal and vertical movement and apparent size', () => {
  const view = projectLive(camera)
  assert.deepEqual(
    view.faces.map((f) => f.index),
    [2],
  )
  assert.deepEqual(view.faces[0].point(1.5, 1.5), [0, 0])
  const next = projectLive({ ...camera, x: 392, y: 152, s: 49 })
  assert.ok(next.cx > view.cx && next.cy < view.cy && next.scale > view.scale)
})

test('arbitrary roll, tilt and offset preserve canonical sticker projection and visible faces', () => {
  const p = orbitView({ ...camera, x: 390, y: 115 }, -57, 30)
  const { r, d } = p
  p.r = d
  p.d = r.map((v) => -v)
  const { faces } = projectLive(p)
  assert.equal(faces.length, 3)
  for (const face of faces) {
    assert.ok(surfaceFacing(p, normals[face.index]) > 0)
    for (let i = 0; i < 9; i++) {
      const [u, v] = face.point((i % 3) + 0.5, Math.floor(i / 3) + 0.5)
      const [x, y] = pixel(p, stickers[9 * face.index + i].center)
      assert.ok(Math.hypot(x - p.x - p.s * u, y - p.y - p.s * v) < 1e-8)
    }
  }
})

test('projected corners stay on the canvas even at the frame edges and close distances', () => {
  for (const s of [12, 42, 87, 148])
    for (const x of [0, 640])
      for (const y of [0, 360]) {
        const p = orbitView({ ...camera, s, x, y }, x / 4 - 35, y / 4 - 35)
        const { faces, scale, cx, cy } = projectLive(p)
        assert.ok(faces.length)
        for (const face of faces)
          for (const u of [-0.04, 3.04])
            for (const v of [-0.04, 3.04]) {
              const [a, b] = face.point(u, v)
              assert.ok(cx + scale * a > 0 && cx + scale * a < 420)
              assert.ok(cy + scale * b > 0 && cy + scale * b < 340)
            }
      }
})

test('inspection orbits independently and can expose the back without changing the live camera', () => {
  const before = structuredClone(camera)
  const back = orbitView(camera, 180, 0)
  assert.deepEqual(
    projectLive(back).faces.map((f) => f.index),
    [5],
  )
  assert.deepEqual(camera, before)
  let p = camera
  for (let i = 0; i < 100; i++) p = orbitView(p, 12, -14)
  assert.ok(Math.abs(dot(p.r, p.d)) < 1e-10)
  assert.ok(Math.abs(dot(p.z, p.z) - 1) < 1e-10)
})

test('distant 60px faces stay readable without flattening changes in depth', () => {
  const distant = projectLive({ ...camera, s: 20 })
  const face = distant.faces[0]
  const width = distant.scale * (face.point(3, 0)[0] - face.point(0, 0)[0])
  assert.ok(width >= 125 && width < 150)
  assert.ok(projectLive({ ...camera, s: 15 }).scale < distant.scale)
  assert.ok(projectLive({ ...camera, s: 32 }).scale > distant.scale)
})
