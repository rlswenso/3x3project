import { SOLVED, turn } from '../../src/cube.js'
import { renderFree } from './free-fixture.js'

export const mixed = "R U D' F2 B L".split(' ').reduce(turn, SOLVED)
export const width = 640,
  height = 360

// Synthetic controls only. The warm ellipses represent visible patches on
// opposite hands. Positions are relative to the desk in cube-edge lengths.
export function scene(
  size,
  now,
  {
    state = mixed,
    x = 0,
    y = 0,
    dx = 1.95,
    dy = 0.67,
    left = dy,
    right = dy,
    tone = [177, 110, 81],
    noise = 0,
    background,
    yaw = 31,
    pitch = 22,
    visible = true,
    prop = false,
  } = {},
) {
  // Beyond 45 degrees the session's pose has the face at the back on top.
  const tilt = (pitch * Math.PI) / 180
  const slope = pitch > 45 ? -Math.cos(tilt) : Math.sin(tilt)
  const anchor = { x: 320, y: 215, size, slope }
  const data = renderFree(state, {
    size,
    x: anchor.x + x * size,
    y: anchor.y + y * size,
    yaw,
    pitch,
    noise,
    background,
    seed: now + 1,
  })
  if (!visible) data.fill(0)
  if (prop) {
    data.fill(0)
    for (let row = anchor.y - 52; row <= anchor.y + 58; row++)
      for (let col = anchor.x - 58; col <= anchor.x + 58; col++)
        data.set([28, 170, 85, 255], 4 * (row * width + col))
  }
  for (const [sign, v] of [
    [-1, left],
    [1, right],
  ]) {
    if (v == null) continue
    const cx = anchor.x + size * (x + sign * dx)
    const cy = anchor.y + size * v
    const rx = size * 0.52,
      ry = size * 0.41
    for (let j = Math.max(0, Math.floor(cy - ry)); j < Math.min(height, cy + ry); j++)
      for (let i = Math.max(0, Math.floor(cx - rx)); i < Math.min(width, cx + rx); i++)
        if (((i - cx) / rx) ** 2 + ((j - cy) / ry) ** 2 <= 1) data.set(tone, 4 * (j * width + i))
  }
  return { data, anchor }
}

// Synthetic MediaPipe-style ordering, independent of the warm ellipses.
// Only normalized geometry enters the timer. Real palm tracking needs a
// separate camera test and can fail even with two reported skeletons.
export function landmarks({ dx = 1.95, dy = 0.67, left = dy, right = dy, x = 0, size = 88 } = {}) {
  return [-1, 1].map((sign, i) => {
    const at = (u, v) => ({
      x: (320 + size * (x + sign * (dx + u))) / width,
      y: (215 + size * ((i ? right : left) + v)) / height,
      z: 0,
    })
    const points = [at(0, -0.45), at(-0.14, -0.2), at(-0.27, -0.14), at(-0.39, -0.08), at(-0.53, 0)]
    for (const u of [-0.26, -0.09, 0.09, 0.26]) for (const v of [0, 0.16, 0.34, 0.53]) points.push(at(u, v))
    return points
  })
}
