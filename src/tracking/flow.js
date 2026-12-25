// Only for the display preview. A measured grid supplies the anchor. While
// that grid is interrupted, observed points spanning two faces can still
// support a 3D estimate. These points never confirm turns or notation.
import { distance, feature } from '../vision/colors.js'
import { stickers } from '../geometry.js'
import { angularDistance, pixel, refine, surfaceFacing } from './pose.js'

const lifetime = 180
const squared = (x, y) => x * x + y * y

// Keep a descriptor, never pixels. Limit work to observed components around
// the cube. The camera detector also reports these when no grid is found.
function points({ faces, data, width, height }, view) {
  const result = []
  for (const [x, y] of faces.blobs ?? []) {
    if (squared(x - view.x, y - view.y) > (3.2 * view.s) ** 2) continue
    const u = Math.round(x),
      v = Math.round(y)
    if (u < 1 || v < 1 || u >= width - 1 || v >= height - 1) continue
    const i = 4 * (u + width * v)
    const rgb = [0, 1, 2].map(
      (k) =>
        (data[i + k] +
          data[i + k - 4] +
          data[i + k + 4] +
          data[i + k - 4 * width] +
          data[i + k + 4 * width]) /
        5,
    )
    const color = feature(rgb)
    if (color.hi >= 50) result.push({ x, y, color })
  }
  return result
}

function anchor(frame, view) {
  const blobs = points(frame, view),
    result = []
  let varied = false
  const centers = stickers
    .filter((sticker, i) => i % 9 === 4 && surfaceFacing(view, sticker.normal) > 0.12)
    .map((sticker) => pixel(view, sticker.center))
  for (const face of frame.faces) {
    // Ignore other grids in the frame, even if they have similar colors.
    const [u, v] = face.points[4]
    if (!centers.some(([x, y]) => squared(x - u, y - v) < (0.32 * view.s) ** 2)) continue
    const start = result.length
    face.points.forEach(([x, y], i) => {
      if (face.observed?.[i] === false || face.glare?.[i]) return
      let best = (0.23 * view.s) ** 2,
        match = -1
      for (let j = 0; j < blobs.length; j++) {
        const d = squared(blobs[j].x - x, blobs[j].y - y)
        if (d < best) {
          match = j
          best = d
        }
      }
      if (match < 0) return
      const [hit] = blobs.splice(match, 1)
      result.push({ x: hit.x - view.x, y: hit.y - view.y, color: hit.color })
    })
    const faceColors = result.slice(start)
    if (
      faceColors.length >= 5 &&
      faceColors.every((p) => faceColors.filter((q) => distance(p.color, q.color) > 20).length >= 2)
    )
      varied = true
  }
  // On a uniform face, a one-sticker shift can leave six out of nine
  // blobs in perfect agreement with the wrong direction. Demand more.
  // Bind a measured, unambiguous landmark to the original 3D sticker.
  // Repeated uniform rows alone cannot distinguish a shift by one cubie.
  if (varied && view.count >= 2) {
    const world = stickers
      .filter((tile) => surfaceFacing(view, tile.normal) > 0.2)
      .map((tile) => ({ tile, xy: pixel(view, tile.center) }))
    for (const point of result) {
      const near = world.filter(
        ({ xy }) => squared(xy[0] - point.x - view.x, xy[1] - point.y - view.y) < (0.16 * view.s) ** 2,
      )
      if (near.length === 1) point.tile = near[0].tile
    }
  }
  const required = Math.max(5, Math.ceil((varied ? 0.35 : 0.75) * result.length))
  return { reference: result, required }
}

// Correspondences always refer back to the last actual grid, never a
// chain of predictions. Limit each point to the two closest color matches.
function candidates(reference, blobs, prev, s) {
  const pairs = []
  for (const p of reference) {
    const x = prev.x + prev.a * p.x - prev.b * p.y,
      y = prev.y + prev.b * p.x + prev.a * p.y
    const near = []
    for (const q of blobs) {
      const d = squared(x - q.x, y - q.y)
      if (d < s * s && distance(p.color, q.color) < 17) near.push({ p, q, d })
    }
    pairs.push(...near.sort((a, b) => a.d - b.d).slice(0, 2))
  }
  return pairs
}

// Similarity parameters [a,-b; b,a] map anchored points into the current
// image. Least squares on centered points also gives a spatial spread test.
function fit(pairs, s) {
  const n = pairs.length
  let x = 0,
    y = 0,
    u = 0,
    v = 0
  for (const { p, q } of pairs) {
    x += p.x / n
    y += p.y / n
    u += q.x / n
    v += q.y / n
  }
  let xx = 0,
    xy = 0,
    yy = 0,
    a = 0,
    b = 0
  for (const { p, q } of pairs) {
    const dx = p.x - x,
      dy = p.y - y
    xx += dx * dx
    yy += dy * dy
    xy += dx * dy
    a += dx * (q.x - u) + dy * (q.y - v)
    b += dx * (q.y - v) - dy * (q.x - u)
  }
  const sum = xx + yy
  // A single row or tightly packed cluster cannot sustain the preview.
  if (n === 2 ? sum < 0.45 * s * s : xx * yy - xy * xy <= 0.045 * s * s * n * sum) return null
  a /= sum
  b /= sum
  return { a, b, x: u - a * x + b * y, y: v - b * x - a * y }
}

function change(t, prev, s) {
  return squared(t.x - prev.x, t.y - prev.y) / s ** 2 + squared(t.a - prev.a, t.b - prev.b)
}

function plausible(t, prev, s) {
  return (
    t &&
    t.a > 0.68 &&
    squared(t.a, t.b) < 1.75 &&
    Math.abs(t.b) < 0.43 &&
    squared(t.a - prev.a, t.b - prev.b) < 0.054 &&
    change(t, prev, s) < 0.55
  )
}

// Try separated pairs, reject outliers, then fit all unique inliers. If
// two distinct alignments have similar support (e.g. a repeated strip of
// the same color), don't choose an arbitrary direction.
function consensus(pairs, prev, s, required) {
  const limit = (0.095 * s + 0.65) ** 2
  let best = null,
    rival = null
  for (let i = 0; i < pairs.length; i++)
    for (let j = 0; j < i; j++) {
      const t = fit([pairs[i], pairs[j]], s)
      if (!plausible(t, prev, s)) continue
      const hits = []
      let score = 0
      for (const pair of pairs) {
        const { p, q } = pair
        const error = squared(t.x + t.a * p.x - t.b * p.y - q.x, t.y + t.b * p.x + t.a * p.y - q.y)
        if (error > limit || hits.some((h) => h.p === p || h.q === q)) continue
        hits.push(pair)
        score += 1 - (0.4 * error) / limit
      }
      if (hits.length < required) continue
      const refined = fit(hits, s)
      if (!plausible(refined, prev, s)) continue
      const candidate = { ...refined, score }
      if (!best || score > best.score) {
        if (best && change(best, candidate, s) > 0.055) rival = best
        best = candidate
      } else if (change(best, candidate, s) > 0.055 && (!rival || rival.score < score)) rival = candidate
    }
  return rival && rival.score > best.score * 0.89 ? null : best
}

// Match each landmark directly from the last real grid, using the last
// display pose only as a starting guess. Outliers lose their vote before
// the final fit. A partial layer cannot steer the view by itself.
function rigid(reference, current, previous) {
  const candidates = []
  for (const { tile, color } of reference) {
    if (!tile || surfaceFacing(previous, tile.normal) < 0.14) continue
    const [x, y] = pixel(previous, tile.center)
    let best = (0.57 * previous.s) ** 2
    let runner = Infinity,
      hit
    for (const q of current) {
      const d = squared(q.x - x, q.y - y)
      if (d >= runner || distance(color, q.color) >= 15) continue
      if (d < best) {
        runner = best
        best = d
        hit = q
      } else runner = d
    }
    if (hit && best < 0.68 * runner) candidates.push({ tile, hit })
  }
  let matches = candidates.filter((a) => !candidates.some((b) => a !== b && a.hit === b.hit))
  const need = Math.max(8, Math.ceil(reference.length * 0.48))
  let fit = previous
  for (const radius of [0.16, 0.09]) {
    if (matches.length < need) return
    const pairs = matches.map(({ tile, hit }) => [tile.center, [hit.x, hit.y]])
    fit = refine(fit, pairs, 3, 0.12)
    if (!fit || angularDistance(previous, fit) > 14 || Math.abs(fit.s / previous.s - 1) > 0.12) return
    matches = matches.filter(({ tile, hit }) => {
      const [x, y] = pixel(fit, tile.center)
      return squared(x - hit.x, y - hit.y) < (radius * fit.s + 0.45) ** 2
    })
  }
  if (matches.length < need || fit.error > 0.085) return
  const sides = new Map()
  for (const { tile } of matches) sides.set(tile.normal, (sides.get(tile.normal) ?? 0) + 1)
  if ([...sides.values()].filter((n) => n >= 3).length < 2) return
  return { ...fit, count: 0, provisional: true, sparse: true, rigid: true }
}

function transform(p, t) {
  const scale = Math.hypot(t.a, t.b)
  return {
    ...p,
    x: t.x,
    y: t.y,
    s: p.s * scale,
    r: p.r.map((v, i) => (t.a * v - t.b * p.d[i]) / scale),
    d: p.d.map((v, i) => (t.b * p.r[i] + t.a * v) / scale),
    count: 0,
    provisional: true,
    sparse: true,
  }
}

export class ScanFlow {
  reset() {
    this.base = this.last = this.display = null
    this.anchor = null
    this.start = this.time = null
    return null
  }

  update(frame, measured, now) {
    if (!Number.isFinite(now)) return this.reset()
    if (
      !this.base ||
      this.base.w !== frame.width ||
      this.base.h !== frame.height ||
      now <= this.time ||
      now - this.time > 110
    )
      this.reset()
    this.time = now
    if (measured?.translationOnly) return measured
    if (measured?.count > 0) {
      // Single-plane refinement may have inherited the preview marker
      // from its starting pose. A sparse prediction itself has count zero.
      if (measured.sparse) measured = { ...measured, sparse: false }
      this.base = measured
      this.anchor = anchor(frame, measured)
      this.start = now
      this.last = { x: measured.x, y: measured.y, a: 1, b: 0 }
      this.display = measured
      return measured
    }
    if (!this.base || now - this.start > lifetime) return this.reset()
    const { reference, required } = this.anchor
    if (reference.length < required) return this.reset()
    const current = points(frame, this.display)
    const body = rigid(reference, current, this.display)
    if (body) {
      this.display = body
      return body
    }
    // Do not jump back to the original tilt after a 3D continuation.
    if (this.display.rigid) return this.reset()
    const pairs = candidates(reference, current, this.last, this.display.s)
    const t = consensus(pairs, this.last, this.base.s, required)
    if (!t) return this.reset()
    this.last = t
    this.display = transform(this.base, t)
    return this.display
  }
}
