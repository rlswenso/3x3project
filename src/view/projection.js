// The measured basis and the sticker geometry both use the original center
// frame. A discrete, nearest-axis pose must never be applied to this view.
import { normals, stickers } from '../geometry.js'
import { dot } from '../tracking/pose.js'

const radians = Math.PI / 180

// Rotate a frozen inspection view about the screen axes. Live measurements
// can continue behind it, without modifying the tracker or the puzzle state.
export function orbitView(camera, dx, dy) {
  const mix = (a, b, angle) => a.map((v, i) => v * Math.cos(angle) + b[i] * Math.sin(angle))
  const r = mix(camera.r, camera.z, dx * radians)
  const sideways = mix(camera.z, camera.r, -dx * radians)
  const d = mix(camera.d, sideways, dy * radians)
  const z = mix(sideways, camera.d, -dy * radians)
  return { ...camera, r, d, z }
}

// Face projections are expressed relative to the measured cube center in
// units of one cubie at that depth. Zoom and screen offset are applied once
// after fitting the projected silhouette to the panel.
export function projectLive(camera) {
  const { x, y, w, h, f, s, r, d, z } = camera
  if (
    ![x, y, w, h, f, s, ...r, ...d, ...z].every(Number.isFinite) ||
    !(w > 0 && h > 0 && s > 0 && f > 2.7 * s)
  )
    return null
  const ox = (x - w / 2) / f
  const oy = (y - h / 2) / f
  const ratio = s / f
  const rotate = (v) => [dot(r, v), dot(d, v), dot(z, v)]
  const faces = []
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const [index, axis] of normals.entries()) {
    const normal = rotate(axis)
    const [a, b, c] = normal
    // Perspective changes which surfaces are visible off the optical axis.
    const facing = c - ox * a - oy * b - 1.5 * ratio
    if (facing < 1e-5) continue
    const sticker = stickers[index * 9 + 4]
    const across = rotate(sticker.right),
      down = rotate(sticker.down)
    function point(u, v) {
      u -= 1.5
      v -= 1.5
      const depth = 1.5 * c + u * across[2] + v * down[2]
      const perspective = 1 / (1 - ratio * depth)
      return [
        (1.5 * a + u * across[0] + v * down[0] + ox * depth) * perspective,
        (1.5 * b + u * across[1] + v * down[1] + oy * depth) * perspective,
      ]
    }
    faces.push({ index, normal, facing, point })
    // Include the black lip of each tile plane, not just sticker centers.
    for (const u of [-0.04, 3.04])
      for (const v of [-0.04, 3.04]) {
        const [px, py] = point(u, v)
        left = Math.min(left, px)
        top = Math.min(top, py)
        right = Math.max(right, px)
        bottom = Math.max(bottom, py)
      }
  }
  if (!faces.length) return null
  faces.sort((a, b) => a.facing - b.facing)
  // Keep distant stickers legible without losing the change in apparent
  // size. Only the display is magnified. The measured perspective is intact.
  const apparent = (s * 385) / h
  const preferred = Math.max(35 + 0.3 * apparent, 1.18 * apparent)
  const scale = Math.min(preferred, 390 / (right - left), 284 / (bottom - top))
  const cx = Math.max(10 - scale * left, Math.min(410 - scale * right, (420 * x) / w))
  const cy = Math.max(10 - scale * top, Math.min(312 - scale * bottom, 156 + (y / h - 0.5) * 318))
  return { faces, scale, cx, cy, floor: cy + bottom * scale }
}
