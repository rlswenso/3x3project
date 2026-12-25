// Broad uniform regions on stickerless cubes can survive when the seams
// between stickers disappear. Keep these contours separate from the
// scanner's per-sticker observations.
import { normals, faceCorners } from '../geometry.js'
import { sampler, measure, rest, symbols } from './evidence.js'
import { fitContours, pixel, surfaceFacing, refine, angularDistance } from './pose.js'
import { FACES } from '../cube.js'

const area = ([x, y], [u, v], [a, b]) => (u - x) * (b - y) - (v - y) * (a - x)
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

// A convex hull needs only the two extremes of each row.
function chain(points) {
  const side = []
  for (const p of points) {
    while (side.length > 1 && area(side.at(-2), side.at(-1), p) <= 0) side.pop()
    side.push(p)
  }
  return side
}

function polygon(left, right, top, bottom) {
  const lo = [],
    hi = []
  for (let y = top; y <= bottom; y++) {
    if (right[y] <= left[y]) continue
    const v = y * 2 - 3
    lo.push([left[y] * 2 - 3, v])
    hi.push([right[y] * 2 - 3, v])
  }
  const hull = [...chain(hi), ...chain(lo.reverse())]
  while (hull.length > 4) {
    let k = 0,
      least = Infinity
    for (let i = 0; i < hull.length; i++) {
      const cut = area(hull.at(i - 1), hull[i], hull[(i + 1) % hull.length])
      if (cut < least) {
        least = cut
        k = i
      }
    }
    hull.splice(k, 1)
  }
  return hull
}

// First reject mid-saturation background colors. Warm reflections on
// hands in particular can connect a finger to orange plastic. The actual
// face label still comes from the calibrated center classifier.
function candidate(r, g, b) {
  const high = Math.max(r, g, b)
  const low = Math.min(r, g, b)
  if (high < 44) return false
  if (low >= high * 0.71) return high >= 85
  if (r <= g * 1.4) return low <= high * 0.48
  const red = g < b && r > 108
  return low <= high * (red ? 0.39 : 0.29)
}

// Pixel and component buffers live only for the current frame. Leave a
// two-sample margin for crossing seams and discard thin isolated runs.
function regions({ data, width, height }, classify, allowed) {
  const w = (width >> 1) + 4,
    h = (height >> 1) + 4
  const mask = new Uint8Array(w * h)
  const cache = new Int8Array(32768).fill(-2)
  for (let y = 2; y < h - 2; y++) {
    let i = 4 * ((2 * y - 3) * width + 1)
    for (let x = 2; x < w - 2; x++, i += 8) {
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2]
      if (!candidate(r, g, b)) continue
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
      if (cache[key] === -2) cache[key] = classify([r, g, b])
      const id = cache[key]
      if (allowed[id]) mask[y * w + x] = id + 1
    }
  }
  const queue = new Int32Array(mask.length)
  const steps = [1, -1, w, -w, 2, -2, 2 * w, -2 * w]
  const left = new Int32Array(h),
    right = new Int32Array(h)
  const found = []
  for (let start = 0; start < mask.length; start++) {
    const color = mask[start]
    if (!color) continue
    queue[0] = start
    mask[start] = 0
    let end = 1
    for (let j = 0; j < end; j++) {
      const at = queue[j]
      for (let k = 0; k < 8; k++) {
        const near = at + steps[k]
        if (mask[near] === color) {
          queue[end++] = near
          mask[near] = 0
        }
      }
    }
    if (end < 45 || end > mask.length * 0.38) continue
    let top = h,
      bottom = 0
    left.fill(w)
    right.fill(0)
    for (let j = 0; j < end; j++) {
      const y = (queue[j] / w) | 0,
        x = queue[j] - y * w
      left[y] = Math.min(x, left[y])
      right[y] = Math.max(x, right[y])
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    if (bottom - top < 3) continue
    const quad = polygon(left, right, top, bottom)
    if (quad.length !== 4) continue
    const [a, b, c, d] = quad
    const size = (area(a, b, c) + area(a, c, d)) / 2
    if (size < 160 || end * 4 < 0.6 * size || end * 4 > 1.62 * size) continue
    found.push({ id: color - 1, quad, size })
  }
  return found.sort((a, b) => b.size - a.size).slice(0, 12)
}

function findPair(frame, classify, solid) {
  const parts = regions(frame, classify, solid)
  let best = null,
    score = 0
  for (let m = 0; m < parts.length; m++) {
    const a = parts[m]
    if (a.size < 540) break
    for (let n = m + 1; n < parts.length; n++) {
      const b = parts[n]
      if ((a.id - b.id) % 3 === 0 || b.size < a.size * 0.1) continue
      for (let i = 0; i < 4; i++) {
        const start = a.quad[i],
          end = a.quad[(i + 1) % 4]
        const limit = distance(start, end) * 0.28
        for (let j = 0; j < 4; j++) {
          if (distance(end, b.quad[j]) > limit || distance(start, b.quad[(j + 1) % 4]) > limit) continue
          const p = fitContours(a, b, i, j, frame.width, frame.height)
          if (!p || p.s < 10) continue
          const quality = (a.size + b.size) / (0.1 + p.error)
          if (quality > score) {
            best = p
            score = quality
          }
        }
      }
    }
  }
  return best
}

// Search normal to each projected edge. A hand or a highlight usually
// affects just a few samples. Never follow the previous fit without new
// boundary measurements and fresh interior color support.
const outlines = normals.map((_, id) => {
  const corners = faceCorners(id)
  return corners.map((a, i) => {
    const b = corners[(i + 1) % 4]
    return {
      a,
      b,
      points: [0.1, 0.23, 0.42, 0.58, 0.77, 0.9].map((t) => a.map((v, j) => v + t * (b[j] - v))),
    }
  })
})

function align(p, read, solid) {
  const pairs = [],
    rim = [],
    sides = []
  const limit = Math.min(14, Math.ceil(p.s * 0.42))
  for (let id = 0; id < 6; id++) {
    if (!solid[id] || surfaceFacing(p, normals[id]) < 0.13) continue
    let edges = 0
    for (const { a, b, points } of outlines[id]) {
      const [x, y] = pixel(p, a),
        [u, v] = pixel(p, b)
      const len = Math.hypot(u - x, v - y)
      if (len < 7) continue
      const dx = (v - y) / len,
        dy = (x - u) / len
      const hits = [],
        edge = []
      for (const world of points) {
        const [sx, sy] = pixel(p, world)
        const at = (d) => read(sx + dx * d, sy + dy * d)
        let offset
        for (let i = 0; i <= limit; i++) {
          const d = i % 2 ? -(i + 1) : i
          if (at(d - 1) === id && at(d + 1) !== id && at(d - 3) === id && at(d + 3) !== id) {
            offset = d + (at(d) === id ? 0.5 : -0.5)
            break
          }
        }
        const hit = offset == null ? null : [world, [sx + dx * offset, sy + dy * offset]]
        edge.push(hit)
        if (hit) hits.push(hit)
      }
      rim.push(edge)
      if (hits.length >= 3) {
        pairs.push(...hits)
        edges++
      }
    }
    if (edges >= 2) sides.push(id)
  }
  if (!sides.length || pairs.length < 13) return null
  const fit = refine(p, pairs, 2, sides.length > 1 ? 0.25 : 1)
  if (!fit || !(fit.error < 0.21) || angularDistance(p, fit) > 13) return null
  return { ...fit, sides, count: sides.length, provisional: true, rim }
}

export function surfaces(frame, classify, state, previous) {
  const solid = [...FACES].map((face, i) => state.slice(9 * i, 9 * i + 9) === face.repeat(9))
  if (solid.filter(Boolean).length < 2) return null
  const pair = findPair(frame, classify, solid)
  let p = pair ?? previous
  if (!p || p.w !== frame.width || p.h !== frame.height) return null
  const read = sampler(frame, classify)
  for (let i = 0; i < (pair ? 2 : 4); i++) {
    const next = align(p, read, solid)
    if (!next) break
    p = next
  }
  if (p === previous) return null
  const support = measure(p, read, symbols(state))(rest, true)
  if (support.seen < 7 || support.error > 0.36 || support.conflicts > 3) return null
  const anchored = pair && p.sides.length >= 2 && support.centers >= 2
  return { ...p, contour: true, provisional: !anchored, anchored: !!anchored }
}
