// A coarse silhouette pass for a fixed oblique view over a neutral mat.
// This deliberately does not decode sticker identities or infer moves.
// Warm, moderately saturated patches are only hand *candidates*. A nearby
// pair, its motion and the position of the cube are checked by DeskTimer.
function segment(r, g, b) {
  const high = Math.max(r, g, b)
  const low = Math.min(r, g, b)
  if (high < 36) return 0
  if (r > g * 1.025 && r > b * 1.11 && g > b * 0.91 && g > r * 0.43 && b > r * 0.29) return 1
  if (high > 55 && low < high * 0.54) return 2
  if (high > 125 && low > high * 0.77) return 3
  return 0
}

// The little-finger knuckle can be just past a side boundary. Require
// the model's estimate to agree with the line of the two adjacent
// visible knuckles. Never use an off-image point as contact evidence.
function clippedPinky(points, width, height, size) {
  const middle = points[9],
    ring = points[13],
    pinky = points[17]
  const margin = 0.15 * size
  if (pinky.y < 0 || pinky.y > 1 || Math.max(-pinky.x, pinky.x - 1) * width > margin) return false
  return (
    Math.hypot((pinky.x - 2 * ring.x + middle.x) * width, (pinky.y - 2 * ring.y + middle.y) * height) <=
    margin
  )
}

// Always use the same four knuckles for motion so a wrist entering the
// frame cannot fake a lift.
function palm(points, width, height, size) {
  if (!Array.isArray(points) || points.length !== 21) return
  const visible = []
  let x = 0,
    y = 0
  for (const [index, p] of points.entries()) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p.y)) return
    const inside = p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
    if (index >= 5 && index % 4 === 1) {
      if (!inside && (index !== 17 || !clippedPinky(points, width, height, size))) return
      x += p.x * width
      y += p.y * height
    }
    if (inside) visible.push([p.x * width, p.y * height])
  }
  if (visible.length < 15) return
  const extent =
    Math.hypot((points[5].x - points[17].x) * width, (points[5].y - points[17].y) * height) / size
  if (extent < 0.2 || extent > 3) return
  return {
    bottom: Math.max(...visible.map(([, v]) => v)),
    x: x / 4,
    y: y / 4,
    area: extent * extent,
    points: visible,
  }
}

// Sample on a coarse grid. A two-sample hop bridges the seams on a cube.
// The empty border keeps all neighbors in bounds, including at frame edges.
// No masks or pixels survive the callback.
export function deskRegions(data, width, height, size, landmarks) {
  const step = Math.max(3, Math.round(size / 17))
  const w = Math.floor(width / step) + 4
  const h = Math.floor(height / step) + 4
  const mask = new Uint8Array(w * h)
  const queue = new Int32Array(mask.length)
  const offset = step >> 1
  for (let y = 2; y < h - 2; y++) {
    let at = 4 * (((y - 2) * step + offset) * width + offset)
    for (let x = 2; x < w - 2; x++, at += 4 * step) {
      const value = segment(data[at], data[at + 1], data[at + 2])
      if (value !== 1 || landmarks === undefined) mask[y * w + x] = value
    }
  }

  const hands = [],
    cubes = []
  const steps = [-1, 1, -w, w, -2, 2, -2 * w, 2 * w]
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const hand = mask[i] === 1
    let chromatic = Number(mask[i] === 2)
    let left = w,
      right = 0,
      top = h,
      bottom = 0,
      x = 0,
      y = 0
    let count = 1
    queue[0] = i
    mask[i] = 0
    for (let j = 0; j < count; j++) {
      const p = queue[j]
      const v = (p / w) | 0
      const u = p - w * v
      x += u
      y += v
      left = Math.min(left, u)
      right = Math.max(right, u)
      top = Math.min(top, v)
      bottom = Math.max(bottom, v)
      for (const d of steps) {
        const q = p + d
        if (!mask[q] || (mask[q] === 1) !== hand) continue
        if (mask[q] === 2) chromatic++
        mask[q] = 0
        queue[count++] = q
      }
    }
    const area = (count * step * step) / (size * size)
    if (area < 0.14 || area > (hand ? 8 : 3.2)) continue
    const dx = ((right - left + 1) * step) / size
    const dy = ((bottom - top + 1) * step) / size
    if (Math.min(dx, dy) < 0.3 || count < (right - left + 1) * (bottom - top + 1) * 0.2) continue
    if (hand) {
      if (Math.max(dx, dy) > 5) continue
    } else {
      if (chromatic * step * step < size * size * 0.09 || Math.max(dx, dy) > 2.4) continue
      // During pickup the cube may rise through the upper edge. Its
      // bottom can still be measured. Never use this for a desk pose.
      if (left === 2 || right === w - 3 || bottom === h - 3) continue
    }
    const position = (v) => (v - 2) * step + offset
    const box = {
      x: position(hand ? x / count : (left + right) / 2),
      y: position(hand ? y / count : (top + bottom) / 2),
      left: position(left),
      right: position(right),
      top: position(top),
      bottom: position(bottom),
      area,
      clippedTop: top === 2,
    }
    if (hand) hands.push(box)
    else cubes.push(box)
  }
  // An empty result is explicit evidence of a missing pair. Never replace
  // a failed landmark observation with background color patches.
  if (Array.isArray(landmarks) && landmarks.length <= 2) {
    for (const points of landmarks) {
      const hand = palm(points, width, height, size)
      if (hand) hands.push(hand)
    }
  }
  return { hands, cubes }
}
