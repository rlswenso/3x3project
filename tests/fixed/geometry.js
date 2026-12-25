import { normals, stickers, add, cross } from '../../src/geometry.js'

// Virtual pinhole camera looking down the U/R/F diagonal. Dimensions are
// multiples of one cubie. The image and the physical guide are unmirrored.
export const WIDTH = 5.4
const D = 18
export const GRID = 42
export const ARC = 12 // template angles per quarter turn
export const SIZE = 180
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function screen([x, y, z]) {
  const perspective = D / (D - (x + y + z) / Math.sqrt(3))
  return [
    0.5 + ((x - z) * perspective) / (Math.sqrt(2) * WIDTH),
    0.5 + ((x - 2 * y + z) * perspective) / (Math.sqrt(6) * WIDTH),
    perspective,
  ]
}

function corners({ center, right, down }, r) {
  return [
    [-r, -r],
    [r, -r],
    [r, r],
    [-r, r],
  ].map(([u, v]) => add(add(center, right, u), down, v))
}

export const guide = stickers.slice(0, 27).map((sticker) => ({
  center: screen(sticker.center),
  outline: corners(sticker, 0.5).map(screen),
}))

// Templates store *only* sticker indices and sample locations. Each hypothesis
// moves one slab about the origin. Wide and middle slabs can veto recognition.
const actions = [
  ...[...'URFDLB'].map((name, i) => ({ name, axis: normals[i], rotates: (t) => t > 0.5 })),
  ...[...'xyz'].map((name, i) => ({ name, axis: normals[[1, 0, 2][i]], rotates: () => true })),
  ...[...'MES'].map((name, i) => ({
    name,
    axis: normals[[4, 3, 2][i]],
    rotates: (t) => Math.abs(t) < 0.5,
    veto: true,
  })),
  ...[...'URFDLB'].map((n, i) => ({
    name: n + 'w',
    axis: normals[i],
    rotates: (t) => t > -0.5,
    veto: true,
  })),
]

function triangle(buffer, depth, id, [x, y, z], [a, b, c], [d, e, f]) {
  const det = (a - x) * (e - y) - (b - y) * (d - x)
  if (Math.abs(det) < 1e-8) return
  const x0 = Math.max(0, Math.ceil(Math.min(x, a, d)))
  const y0 = Math.max(0, Math.ceil(Math.min(y, b, e)))
  for (let j = y0; j <= Math.max(y, b, e) && j < GRID; j++) {
    for (let i = x0; i <= Math.max(x, a, d) && i < GRID; i++) {
      const u = ((i - x) * (e - y) - (j - y) * (d - x)) / det
      const v = ((j - y) * (a - x) - (i - x) * (b - y)) / det
      if (u < 0 || v < 0 || u + v > 1) continue
      const k = j * GRID + i,
        p = z + (c - z) * u + (f - z) * v
      if (p > depth[k]) {
        depth[k] = p
        buffer[k] = id
      }
    }
  }
}

function template({ axis, rotates }, angle) {
  const buffer = new Int8Array(GRID * GRID).fill(-1)
  const depth = new Float64Array(buffer.length)
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  const rotate = (v) =>
    add(
      add(
        v.map((x) => x * cos),
        cross(v, axis),
        sin,
      ),
      axis,
      dot(axis, v) * (1 - cos),
    )
  const eye = [1, 1, 1].map((x) => (x * D) / Math.sqrt(3))
  stickers.forEach((s, index) => {
    const transform = rotates(dot(axis, s.center)) ? rotate : (p) => p
    if (dot(transform(s.normal), eye) <= 1.5) return
    // Mask the whole tile first, then label only its interior. Dark seams,
    // bevels and minor blur should contribute no evidence either way.
    for (const r of [0.5, 0.34]) {
      const [a, b, c, d] = corners(s, r).map((p) => {
        const [x, y, z] = screen(transform(p))
        return [x * GRID - 0.5, y * GRID - 0.5, z + (r < 0.5 ? 1e-6 : 0)]
      })
      const id = r === 0.5 ? -1 : index
      triangle(buffer, depth, id, a, b, c)
      triangle(buffer, depth, id, a, c, d)
    }
  })
  const points = [],
    moving = []
  buffer.forEach((id, i) => {
    if (id >= 0) {
      points.push(i, id)
      if (rotates(dot(axis, stickers[id].center))) moving.push(i, id)
    }
  })
  // At a detent every visible sticker can be read in view order.
  const endpoint = guide.map(
    ({ center: [x, y] }) => buffer[Math.floor(y * GRID) * GRID + Math.floor(x * GRID)],
  )
  return { points: Uint16Array.from(points), moving: { points: Uint16Array.from(moving) }, endpoint }
}

let cache
export function templates() {
  if (!cache) {
    const paths = actions.flatMap((action) =>
      [1, -1].map((sign) => ({
        name: action.name,
        veto: !!action.veto,
        sign,
        steps: Array.from({ length: ARC * 2 }, (_, i) =>
          template(action, (sign * (i + 1) * Math.PI) / (2 * ARC)),
        ),
      })),
    )
    cache = { rest: template(actions[0], 0), paths }
  }
  return cache
}
