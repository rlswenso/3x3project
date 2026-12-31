// Find the resting cube that a search starts from.
import { acquire } from '../../tracking/acquire.js'
import { measure, rest, sampler, symbols } from '../../tracking/evidence.js'
import { locate, surfaceFacing } from '../../tracking/pose.js'
import { detect } from '../../vision/detect.js'
import { classifier } from '../../vision/colors.js'
import { normals } from '../../geometry.js'

/**
 * The usual check wants nearly every sample point to match, so one shaded
 * white side can fail it although both grids fit exactly. Accept a close fit
 * with one shaded side or a few unread stickers, but never one that contradicts
 * the known state. Any single turn would change one of the sides still read.
 * This only says where the cube rests. It cannot confirm a turn.
 */
export function restingCamera(frame, state, colors) {
  const found = acquire(frame, state, colors)?.camera
  if (found) return found
  const classify = classifier(colors)
  const camera = locate(frame.faces, classify, frame.width, frame.height)
  if (camera?.count !== 2 || !(camera.error < 0.06)) return null
  const sides = normals.filter((n) => surfaceFacing(camera, n) >= 0.14).length
  const { centers, conflicts, seen } = measure(camera, sampler(frame, classify), symbols(state))(rest, true)
  return centers >= 2 && !conflicts && seen >= Math.min(18, 9 * sides - 5) ? camera : null
}

// A cover can leave a blank patch where the cube used to be. Look for
// two fresh adjacent grids in the existing crop. They seed only a camera,
// never a cube state. Fit in full-frame coordinates to preserve perspective.
export function nearbyCamera({ data, width, height }, box, colors) {
  const x = Math.max(0, Math.floor(box[0]))
  const y = Math.max(0, Math.floor(box[1]))
  const w = Math.min(width, Math.ceil(box[2])) - x
  const h = Math.min(height, Math.ceil(box[3])) - y
  if (w < 8 || h < 8) return null
  const pixels = new Uint8ClampedArray(w * h * 4)
  for (let row = 0; row < h; row++) {
    const start = 4 * ((y + row) * width + x)
    pixels.set(data.subarray(start, start + 4 * w), row * 4 * w)
  }
  const faces = detect(pixels, w, h)
  if (faces.length < 2) return null
  for (const face of faces) face.points = face.points.map(([u, v]) => [x + u, y + v])
  const camera = locate(faces, classifier(colors), width, height)
  return camera?.error < 0.06 ? camera : null
}
