// Physical sticker detail for an already projected face. Color and pose
// agreement are checked separately by the caller.
import { stickers } from '../geometry.js'
import { pixel } from './pose.js'

// A rounded corner can leave a deep notch even when an entire groove
// projects to less than a pixel. For shallower marks compare the dip
// against local variation and require an extra independent junction.
function junctions(at, light) {
  let deep = 0,
    faint = 0
  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5]) {
      let low = Infinity,
        high = 0,
        dip = Infinity
      for (const u of [-0.26, 0.26])
        for (const v of [-0.26, 0.26]) {
          const side = light(at(x + u, y + v))
          low = Math.min(low, side)
          high = Math.max(high, side)
        }
      for (let i = -2; i <= 2; i++)
        for (let j = -2; j <= 2; j++) dip = Math.min(dip, light(at(x + 0.07 * i, y + 0.07 * j)))
      const contrast = low - dip
      const variation = 2 * (high - low)
      if (contrast > Math.max(36, 0.32 * low) || contrast > Math.max(24, 0.12 * low, variation)) deep++
      else if (contrast > Math.max(8, 0.07 * low, variation)) faint++
    }
  return deep >= 2 || deep + faint >= 3
}

const offsets = [-0.06, -0.03, 0, 0.03, 0.06]

// Integrate along a projected groove. Rows must support the same
// lateral offset. Picking a new darkest pixel at each sample would
// manufacture a valley on a smooth surface with ordinary camera noise.
function groove(at, light, axis, edge, mask, labels, start) {
  const profiles = offsets.map(() => ({ sum: 0, squares: 0, rows: 0 }))
  let count = 0,
    left = 0,
    right = 0
  for (let k = 0; k < 3; k++) {
    const i = axis === 1 ? 3 * k + edge : 3 * edge + k
    if (mask && (!mask[i] || !mask[i + axis])) continue
    if (labels && labels[start + i] !== labels[start + i + axis]) continue
    const row = [0, 0, 0, 0, 0]
    let reference = 0,
      last = -1
    for (let j = -9; j <= 9; j++) {
      const v = k - 1 + j * 0.035
      const sample = (d) => (axis === 1 ? at(edge - 0.5 + d, v) : at(v, edge - 0.5 + d))
      const center = sample(0)
      if (center < 0 || center === last) continue
      last = center
      const a = (light(sample(-0.16)) + light(sample(-0.24))) / 2
      const b = (light(sample(0.16)) + light(sample(0.24))) / 2
      const level = (a + b) / 2
      if (!Number.isFinite(level)) continue
      count++
      left += a
      right += b
      reference += level
      for (let h = 0; h < offsets.length; h++) {
        const delta = level - light(h === 2 ? center : sample(offsets[h]))
        row[h] += delta
        profiles[h].sum += delta
        profiles[h].squares += delta * delta
      }
    }
    for (let h = 0; h < row.length; h++) if (row[h] > 0.012 * reference) profiles[h].rows++
  }
  // Require evidence over two separate sticker pairs, a valley below
  // both flanks and more contrast than isolated outliers can supply.
  const base = (left + right) / 2
  const minimum = Math.max(2.2 * count, 0.02 * base, 0.007 * base + Math.abs(left - right) / 2)
  return (
    count >= 12 &&
    profiles.some(({ sum, squares, rows }) => rows >= 2 && sum > minimum && sum * sum > 9 * squares)
  )
}

export function hasStructure(frame, p, id, mask, labels) {
  const start = id * 9
  const { center, right, down } = stickers[start + 4]
  const at = (u, v) => {
    const [x, y] = pixel(
      p,
      center.map((n, i) => n + right[i] * u + down[i] * v),
    )
    if (x < 0 || y < 0 || x >= p.w || y >= p.h) return -1
    return 4 * ((x | 0) + (y | 0) * p.w)
  }
  const { data } = frame
  const peak = (i) => (i < 0 ? NaN : Math.max(data[i], data[i + 1], data[i + 2]))
  if (!mask && junctions(at, peak)) return true
  const light = (i) => {
    if (i < 0) return NaN
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2]
    // Include secondary channels when the strongest channel clips.
    return (2 * Math.max(r, g, b) + r + g + b) / 5
  }
  let lines = 0
  for (const axis of [1, 3])
    for (const edge of [0, 1]) if (groove(at, light, axis, edge, mask, labels, start)) lines++
  return lines >= 3
}
