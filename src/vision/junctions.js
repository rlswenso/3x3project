import { fit } from './lattice.js'
import { sample } from './patches.js'

// On a stickerless face the seam can be too shallow to separate components.
// Rounded corners can still leave four dark junctions. Find local minima
// surrounded by the same bright plastic, and center each by its contrast.
export function junctions(data, width, height, peak) {
  for (let i = 0; i < peak.length; i++) peak[i] = Math.max(data[4 * i], data[4 * i + 1], data[4 * i + 2])
  const ring = [-4, 4, -4 * width, 4 * width, -3 * width - 3, -3 * width + 3, 3 * width - 3, 3 * width + 3]
  const candidates = []
  for (let y = 5; y < height - 5; y++) {
    const end = (y + 1) * width - 5
    for (let i = y * width + 5; i < end; i++) {
      const center = peak[i]
      if (
        center > 225 ||
        center >= peak[i - 1] ||
        center > peak[i + 1] ||
        center >= peak[i - width] ||
        center > peak[i + width]
      )
        continue
      const lo = center + 6 + center * 0.04
      if (Math.max(peak[i - 4], peak[i + 4], peak[i - 4 * width], peak[i + 4 * width]) < lo) continue
      let support = 0,
        r = 0,
        g = 0,
        b = 0
      for (const k of ring) {
        if (peak[i + k] < lo) continue
        support++
        const j = 4 * (i + k)
        r += data[j]
        g += data[j + 1]
        b += data[j + 2]
      }
      if (support < 5) continue
      r /= support
      g /= support
      b /= support
      const hi = Math.max(r, g, b),
        low = Math.min(r, g, b)
      if (hi < 60 || hi - center < 7 + hi * 0.06) continue
      const neutral = low > hi * 0.44
      if (neutral && !(low > hi * 0.75 && hi >= 115 && center < hi * 0.67 && support >= 7)) continue
      let agreeing = 0
      for (const k of ring) {
        const j = 4 * (i + k)
        if (
          Math.max(Math.abs(data[j] - r), Math.abs(data[j + 1] - g), Math.abs(data[j + 2] - b)) <
          12 + 0.18 * hi
        )
          agreeing++
      }
      if (agreeing < (neutral ? 7 : 5)) continue
      let dx = 0,
        dy = 0,
        mass = 0
      for (let a = -2; a <= 2; a++)
        for (let d = -2; d <= 2; d++) {
          const w = Math.max(0, hi - peak[i + a + d * width])
          dx += w * a
          dy += w * d
          mass += w
        }
      const x = i - y * width
      const p = { x: x + 0.5 + dx / mass, y: y + 0.5 + dy / mass, r, g, b, hi, score: hi - center }
      const other = candidates.find((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < 20)
      if (!other) candidates.push(p)
      else if (other.score < p.score) Object.assign(other, p)
      if (candidates.length > 150) return []
    }
  }
  return candidates
}

// A clockwise parallelogram of four measured junctions suggests the two
// axes and cubie spacing. Cap proposals on textured backgrounds.
export function junctionGroups(pins) {
  const groups = []
  for (const p of pins) {
    const near = []
    for (const q of pins) {
      const x = q.x - p.x,
        y = q.y - p.y,
        d = x * x + y * y
      if (
        y < 0 ||
        d < 36 ||
        d > 3600 ||
        Math.max(Math.abs(p.r - q.r), Math.abs(p.g - q.g), Math.abs(p.b - q.b)) > 25 + 0.19 * p.hi
      )
        continue
      near.push({ q, x, y, d })
    }
    if (near.length > 15) near.sort((a, b) => b.q.score - a.q.score).length = 15
    for (const a of near)
      for (const b of near) {
        if (a.x * b.y - a.y * b.x < 55 || a.d > 16 * b.d || b.d > 16 * a.d) continue
        if ((a.x * b.x + a.y * b.y) ** 2 > 0.48 * a.d * b.d) continue
        const x = p.x + a.x + b.x,
          y = p.y + a.y + b.y
        const c = pins.find(
          (q) => q.y >= p.y && (x - q.x) ** 2 + (y - q.y) ** 2 < 4 + 0.045 * Math.min(a.d, b.d),
        )
        if (
          !c ||
          c === a.q ||
          c === b.q ||
          Math.max(Math.abs(p.r - c.r), Math.abs(p.g - c.g), Math.abs(p.b - c.b)) > 25 + 0.19 * p.hi
        )
          continue
        const points = [p, a.q, c, b.q]
        const cx = points.reduce((x, p) => x + p.x, 0) / 4,
          cy = points.reduce((y, p) => y + p.y, 0) / 4
        const ux = a.x + 0.5 * (c.x - x),
          uy = a.y + 0.5 * (c.y - y)
        const vx = b.x + 0.5 * (c.x - x),
          vy = b.y + 0.5 * (c.y - y)
        const rgb = ['r', 'g', 'b'].map((k) => points.reduce((s, p) => s + p[k], 0) / 4)
        groups.push({ points, rgb, cx, cy, ux, uy, vx, vy })
        if (groups.length >= 40) return groups
      }
  }
  return groups
}

// A featureless square with four marks has no joining seams. Average
// along the predicted grooves, looking for either shadows or highlights
// relative to the plastic on both sides, even on a lighting gradient.
function joined(data, width, project) {
  let seams = 0
  for (const vertical of [true, false])
    for (const side of [-0.5, 0.5]) {
      const brightness = (offset) => {
        let sum = 0
        for (const k of [-0.21, -0.105, 0, 0.105, 0.21]) {
          const [x, y] = vertical ? project(side + offset, k) : project(k, side + offset)
          const i = 4 * ((x | 0) + width * (y | 0))
          sum += data[i] + data[i + 1] + data[i + 2]
        }
        return sum / 5
      }
      const a = brightness(-0.24),
        b = brightness(0.24)
      const stripe = [-0.1, -0.05, 0, 0.05, 0.1].map(brightness)
      const contrast = Math.max(Math.min(a, b) - Math.min(...stripe), Math.max(...stripe) - Math.max(a, b))
      if (contrast > 6 + 0.006 * (a + b)) seams++
    }
  return seams >= 2
}

// Measure all four outer edges separately. A floating group of four dots
// is insufficient. The measured perimeter must predict the same junctions
// and each of the nine physical patches must independently match its color.
export function junctionFace(quad, data, width, height) {
  const { cx, cy, ux, uy, vx, vy, points: pins, rgb: color } = quad
  const tolerance = 28 + 0.14 * Math.max(...color)
  function boundary(vertical, sign) {
    function contrast(row, offset) {
      const u = vertical ? offset : row,
        v = vertical ? row : offset
      const x = cx + u * ux + v * vx,
        y = cy + u * uy + v * vy
      if (x < 0 || x >= width || y < 0 || y >= height) return -1
      const j = 4 * ((y | 0) * width + (x | 0))
      return Math.max(
        Math.abs(data[j] - color[0]),
        Math.abs(data[j + 1] - color[1]),
        Math.abs(data[j + 2] - color[2]),
      )
    }
    const profiles = []
    for (const row of [-1.13, -0.9, -0.18, 0.18, 0.9, 1.13]) {
      let hits = 0
      for (let t = 1.05; t < 1.98; t += 0.055) {
        const diff = contrast(row, sign * t)
        if (diff < 0) break
        if (diff <= tolerance) hits = 0
        else if (++hits >= 2) {
          if (t >= 1.28) profiles.push([row, sign * (t - 0.07)])
          break
        }
      }
    }
    if (profiles.length < 4) return null
    let n = profiles.length,
      x = 0,
      y = 0,
      xx = 0,
      xy = 0
    for (const [u, v] of profiles) {
      x += u
      y += v
      xx += u * u
      xy += u * v
    }
    const slope = (n * xy - x * y) / (n * xx - x * x)
    const intercept = (y - slope * x) / n
    if (
      Math.abs(slope) > 0.22 ||
      Math.abs(intercept) < 1.29 ||
      Math.abs(intercept) > 1.75 ||
      profiles.filter(([u, v]) => Math.abs(v - intercept - slope * u) < 0.14).length < 4
    )
      return null
    // A narrow groove may look like an outer edge, yet continue into
    // plastic of the same color a fraction of a sticker farther out.
    const outside = profiles.filter(([row, edge]) => contrast(row, edge + sign * 0.24) > tolerance * 0.72)
    if (outside.length < 3) return null
    return { slope, intercept }
  }
  const edges = []
  for (const vertical of [false, true]) {
    const negative = boundary(vertical, -1)
    if (!negative) return
    const positive = boundary(vertical, 1)
    if (!positive) return
    edges.push([negative, positive])
  }
  const area = ux * vy - uy * vx
  const box = []
  for (const h of edges[0])
    for (const v of edges[1]) {
      const a = (v.intercept + v.slope * h.intercept) / (1 - v.slope * h.slope)
      const b = h.intercept + h.slope * a
      box.push({ x: cx + a * ux + b * vx, y: cy + a * uy + b * vy, area })
    }
  // Reuse the regularized homography fit with the four measured corners
  // spanning the full face width instead of the outer sticker centers.
  const matrix = fit([0, -1, 1, -1, -1, -1, 2, -1, 3], box)
  if (!matrix) return
  const project = (u, v) => matrix(u / 1.5, v / 1.5)
  const corners = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].map(([u, v]) => project(u * 3 - 1.5, v * 3 - 1.5))
  for (let j = 0; j < 4; j++) {
    const [x, y] = project(j === 0 || j === 3 ? -0.5 : 0.5, j < 2 ? -0.5 : 0.5)
    const dx = x - pins[j].x,
      dy = y - pins[j].y
    if ((dx * vy - dy * vx) ** 2 + (dy * ux - dx * uy) ** 2 > 0.045 * area * area) return
  }
  if (!joined(data, width, project)) return
  const points = [],
    rgb = [],
    observed = [],
    glare = []
  let center
  for (let j = 0; j < 9; j++) {
    const patch = sample(data, width, height, project, j)
    if (j === 4) center = patch
    if (patch.consistent < 17 || patch.rgb.some((n, i) => Math.abs(n - color[i]) > tolerance)) return
    observed.push(!patch.glare)
    rgb.push(patch.rgb)
    glare.push(patch.glare)
    points.push(project((j % 3) - 1, Math.floor(j / 3) - 1))
  }
  return {
    points,
    observed,
    rgb,
    glare,
    corners,
    partial: glare.some(Boolean),
    clipped: center.clipped,
    glint: center.glint,
  }
}
