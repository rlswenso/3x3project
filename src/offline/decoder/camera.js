// Fit position, scale and orientation by maximizing the sticker evidence
// itself. There is no grid detection, so a hand over half the cube reduces
// the score without removing the measurement.
import { angularDistance } from '../../tracking/pose.js'
import { fitScore } from './project.js'

export function tilt(p, axis, degrees) {
  const a = (degrees * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const { r, d, z } = p
  const mix = (u, v, k, l) => [k * u[0] + l * v[0], k * u[1] + l * v[1], k * u[2] + l * v[2]]
  if (axis === 0) return { ...p, d: mix(d, z, c, s), z: mix(z, d, c, -s) }
  if (axis === 1) return { ...p, r: mix(r, z, c, s), z: mix(z, r, c, -s) }
  return { ...p, r: mix(r, d, c, s), d: mix(d, r, c, -s) }
}

/** Turn the whole cube about one of its own axes. */
export function spin(p, axis, degrees) {
  const a = (degrees * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const j = (axis + 1) % 3
  const k = (axis + 2) % 3
  const turned = (v) => {
    const out = [...v]
    out[j] = c * v[j] - s * v[k]
    out[k] = s * v[j] + c * v[k]
    return out
  }
  return { ...p, r: turned(p.r), d: turned(p.d), z: turned(p.z) }
}

function nudge(p, k, amount) {
  if (k < 3) return tilt(p, k, amount * 5)
  if (k === 3) return { ...p, x: p.x + amount * p.s * 0.22 }
  if (k === 4) return { ...p, y: p.y + amount * p.s * 0.22 }
  return { ...p, s: p.s * (1 + amount * 0.035) }
}

export function apart(p, q) {
  return {
    angle: angularDistance(p, q),
    shift: Math.hypot(p.x - q.x, p.y - q.y) / q.s,
    zoom: Math.abs(Math.log(p.s / q.s)),
  }
}

// Continue the last motion. Orientation is extrapolated as a rotation of the
// camera axes, then orthonormalized through the small-angle construction.
export function predict(p, before, amount = 1) {
  if (!before) return p
  const next = { ...p, x: p.x + amount * (p.x - before.x), y: p.y + amount * (p.y - before.y) }
  for (const key of ['r', 'd']) next[key] = p[key].map((v, i) => v + amount * (v - before[key][i]))
  const n = Math.hypot(...next.r)
  next.r = next.r.map((v) => v / n)
  const dot = next.r.reduce((sum, v, i) => sum + v * next.d[i], 0)
  next.d = next.d.map((v, i) => v - dot * next.r[i])
  const m = Math.hypot(...next.d)
  next.d = next.d.map((v) => v / m)
  const [a, b, c] = next.r
  const [x, y, z] = next.d
  // Image right × image down points away from the viewer, and z toward it.
  next.z = [y * c - z * b, z * a - x * c, x * b - y * a].map((v) => v)
  if (next.z.reduce((sum, v, i) => sum + v * p.z[i], 0) < 0) next.z = next.z.map((v) => -v)
  return next
}

/** Coordinate search with shrinking steps. Returns the camera and its score. */
export function align(
  start,
  view,
  state,
  slot,
  { rounds = 4, first = 1, pull = 0.012, floor = -Infinity } = {},
) {
  const cost = (p) => {
    const e = apart(p, start)
    return pull * (e.angle ** 2 / 9 + (e.shift / 0.12) ** 2 + (e.zoom / 0.02) ** 2)
  }
  let best = start
  let value = fitScore(start, view, state, slot)
  let step = first
  // Axes tried in a row without a gain from this camera at this step.
  let idle = 0
  for (let round = 0; round < rounds; round++) {
    let moved = false
    // Once all six failed, the same twelve trials would only fail again.
    for (let k = 0; k < 6 && idle < 6; k++) {
      idle++
      for (const direction of [step, -step]) {
        const candidate = nudge(best, k, direction)
        const fit = fitScore(candidate, view, state, slot)
        // The cost only lowers the score, so a trial that fails without it is done.
        if (!(fit > value + 1e-6)) continue
        const score = fit - cost(candidate)
        if (score > value + 1e-6) {
          value = score
          best = candidate
          moved = true
          idle = 0
          break
        }
      }
    }
    if (round && value < floor) break
    if (!moved || round % 2) {
      step /= 2
      idle = 0
    }
  }
  return { camera: best, score: value }
}
