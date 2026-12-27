// Find the resting cube that a search starts from.
import { acquire } from '../../tracking/acquire.js'
import { measure, rest, sampler, symbols } from '../../tracking/evidence.js'
import { locate, surfaceFacing } from '../../tracking/pose.js'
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
