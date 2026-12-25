// Project multiple surface samples per sticker into the live image.
// This module scores hypotheses only. It never commits an event.
import { FACES } from '../cube.js'
import { stickers, normals, cross } from '../geometry.js'
import { dot, pixel } from './pose.js'

const names = [...FACES, ...'MES', ...[...FACES].map((f) => f + 'w'), ...'xyz']
const axes = [0, 1, 2, 3, 4, 5, 4, 3, 2, 0, 1, 2, 3, 4, 5, 1, 0, 2]
const coords = stickers.map((s) =>
  [
    [0, 0],
    [-0.28, -0.28],
    [-0.28, 0.28],
    [0.28, 0.28],
    [0.28, -0.28],
  ].map(([a, b]) => s.center.map((u, i) => u + a * s.right[i] + b * s.down[i])),
)

// World-space probes are precomputed once. Reproject them through the current
// camera for each frame. A wide, middle or whole-cube trajectory can veto a
// move but can never directly produce a layer event.
function generate(id, angle) {
  const axis = normals[axes[id]]
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  const rotate = (v) => {
    const c = cross(v, axis),
      z = dot(v, axis)
    return v.map((n, i) => cos * n + sin * c[i] + (1 - cos) * axis[i] * z)
  }
  const probes = new Float32Array(54 * 19)
  for (let i = 0; i < 54; i++) {
    const s = stickers[i],
      z = dot(axis, s.center)
    const moving = id < 6 ? z > 0.5 : id < 9 ? Math.abs(z) < 0.5 : id < 15 ? z > -0.5 : true
    const transform = moving ? rotate : (v) => v
    let j = i * 19
    probes[j++] = +moving
    probes.set(transform(s.normal), j)
    j += 3
    for (const v of coords[i]) {
      probes.set(transform(v), j)
      j += 3
    }
  }
  if (id < 6 && angle) {
    // Squared cross-section of the adjacent slab, in its local frame.
    const k = axis.findIndex((v) => v !== 0),
      a = (k + 1) % 3,
      b = (k + 2) % 3
    probes.cut = { k, a, b, sign: axis[k], cos, sin: sin * axis[k] }
  }
  return probes
}
const rest = generate(0, 0)
const paths = names.flatMap((name, id) =>
  [1, -1].map((sign) => ({
    name,
    sign,
    veto: id >= 6,
    steps: Array.from({ length: 12 }, (_, i) => generate(id, (sign * (i + 1) * Math.PI) / 12)),
    // At 30 fps a fast twist may yield just two useful views per arc.
    // Refine the moving samples to 5° to resolve narrow far strips. Never
    // broaden the detents themselves or count adjacent refinements twice.
    offsets: Array.from({ length: 12 }, (_, i) =>
      (i + 1) % 6 === 0
        ? []
        : [-1, 1].map((delta) => generate(id, (sign * ((i + 1) * 3 + delta) * Math.PI) / 36)),
    ),
  })),
)
const symbols = (s) => [...s].map((c) => FACES.indexOf(c))
const restThreshold = 0.105

// A printed logo can hide the middle of a center tile. Only retry at
// rest and require measured color on the rim, including all four corners.
const rims = normals.map((_, id) => {
  const { center, right, down } = stickers[9 * id + 4]
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ].map(([a, b]) => center.map((v, i) => v + 0.355 * (right[i] * a + down[i] * b)))
})

function visibleRim(p, read, id) {
  let matches = 0
  for (const [i, point] of rims[id].entries()) {
    if (read(...pixel(p, point)) === id) matches++
    else if (i < 4) return false
  }
  return matches >= 7
}

function sampler({ data, width, height, faces }, classify) {
  // Classification table is local to this frame. Colors are quantized only
  // for reuse of the color decision, never persisted as a video or bitmap.
  const cache = new Int8Array(32768).fill(-2)
  const read = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return -1
    const at = 4 * ((x | 0) + width * (y | 0)),
      r = data[at],
      g = data[at + 1],
      b = data[at + 2]
    if (Math.min(r, g, b) >= 249 && Math.max(r, g, b) >= 253) return -1
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    if (cache[key] === -2) cache[key] = classify([r, g, b])
    return cache[key]
  }
  // A finger can match a palette color. Where the independently measured
  // grid marks a cell as covered, never count its pixels as a confirmed
  // sticker, a center, or a contradictory reading at a possible endpoint.
  const hidden = []
  for (const face of faces)
    for (const [i, point] of face.points.entries())
      if (!face.observed[i] || face.glare?.[i]) hidden.push(point)
  read.hidden = (x, y, radius) => hidden.some(([u, v]) => (x - u) ** 2 + (y - v) ** 2 < radius ** 2)
  return read
}

function measure(p, read, state) {
  const { w, h, x, y, f, s, r, d, z } = p
  const ox = x - w / 2,
    oy = y - h / 2
  const [ex, ey, ez] = z.map((v, i) => v - (ox * r[i] + oy * d[i]) / f)
  const eye = [(ex * f) / s, (ey * f) / s, (ez * f) / s]
  return function (probes, detail = false) {
    const cut = probes.cut
    let samples = 0,
      wrong = 0,
      moving = 0,
      miss = 0,
      seen = 0,
      centers = 0,
      conflicts = 0
    for (let i = 0, j = 0; i < 54; i++, j += 19) {
      if (probes[j + 1] * ex + probes[j + 2] * ey + probes[j + 3] * ez < 0.14 + (1.5 * s) / f) continue
      let obscured = false,
        correct = 0,
        known = 0,
        visible = 0
      for (let k = j + 4; k < j + 19; k += 3) {
        // A far strip may sit behind the two stationary layers. Intersect
        // the sightline with the shared cut plane, discarding hidden probes.
        if (cut) {
          const side = probes[j]
          const coord = probes[k + cut.k]
          const t = (cut.sign * 0.5 - coord) / (eye[cut.k] - coord)
          if (t > 0 && t < 1) {
            const u = (1 - t) * probes[k + cut.a] + t * eye[cut.a]
            const v = (1 - t) * probes[k + cut.b] + t * eye[cut.b]
            const a = side ? u : u * cut.cos - v * cut.sin
            const b = side ? v : v * cut.cos + u * cut.sin
            if (Math.abs(a) < 1.5 && Math.abs(b) < 1.5) continue
          }
        }
        visible++
        const a = probes[k],
          b = probes[k + 1],
          c = probes[k + 2]
        const m = f / (f - s * (z[0] * a + z[1] * b + z[2] * c))
        const u = w / 2 + (ox + s * (r[0] * a + r[1] * b + r[2] * c)) * m
        const v = h / 2 + (oy + s * (d[0] * a + d[1] * b + d[2] * c)) * m
        if (detail && k === j + 4) obscured = read.hidden(u, v, 0.18 * s)
        const color = read(u, v)
        if (color === state[i]) correct++
        if (color >= 0) known++
      }
      samples += visible
      wrong += visible - correct
      if (probes[j]) {
        moving += visible
        miss += visible - correct
      }
      if (detail && !obscured) {
        if (correct >= 3) {
          seen++
          if (i % 9 === 4) centers++
        } else if (
          probes === rest &&
          state[i] >= 0 &&
          i % 9 === 4 &&
          (known < 4 || correct > 0) &&
          visibleRim(p, read, state[i])
        ) {
          centers++
          seen++
        } else if (known >= 4 && correct < 2) conflicts++
      }
    }
    return {
      error: samples ? wrong / samples : 1,
      slab: moving ? miss / moving : 1,
      moving,
      seen,
      centers,
      conflicts,
    }
  }
}

function clear(result) {
  return result.centers >= 2 && result.seen >= 13 && !result.conflicts && result.error < restThreshold
}

export { coords, paths, symbols, rest, restThreshold, sampler, measure, clear }
