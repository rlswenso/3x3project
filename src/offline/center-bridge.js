import { indistinguishableTurn } from '../cube.js'
import { normals, stickers } from '../geometry.js'
import { coords, symbols } from '../tracking/evidence.js'
import { angularDistance, follow, pixel, register, surfaceFacing } from '../tracking/pose.js'
import { pickupCandidates } from '../tracking/acquire.js'
import { predict } from './decoder/camera.js'
import { suggestsMotion } from './trajectory.js'

// A few raw probes can fall outside a color cluster while the wider
// sticker samples still agree. At pickup, require both measured lattices
// to coincide with the original verified projection, including the edges.
export function stationaryPair(camera, faces, classify, state) {
  if (faces.length !== 2) return false
  const labels = symbols(state)
  const seen = []
  const ids = new Set()
  for (const face of faces) {
    const id = classify(face.rgb[4])
    if (id < 0 || ids.has(id) || !face.observed[4] || face.glare?.[4]) return false
    ids.add(id)
    const aligned = register(camera, { ...face, id })
    if (aligned?.pairs.length !== 9) return false
    const before = seen.length
    for (const [i, [v, [x, y], index]] of aligned.pairs.entries()) {
      const [u, w] = pixel(camera, v)
      if (Math.hypot(u - x, w - y) > camera.s * 0.1 || face.glare?.[i]) return false
      const color = classify(face.rgb[i])
      if (color < 0) continue
      if (labels[index] !== color) return false
      seen.push(index)
    }
    if (seen.length - before < 8) return false
  }
  return !indistinguishableTurn(labels, seen)
}

// A finger or print can turn one center into a convincing *wrong* color.
// Continue the rigid fit without that center only if the neighboring
// stickers have both matching color and independent geometric support.
function supported(camera, read, blobs, labels, stationary = false) {
  let visible = 0
  let sides = 0
  let centers = 0
  const matched = []
  for (const [side, normal] of normals.entries()) {
    if (surfaceFacing(camera, normal) < 0.14) continue
    visible++
    let hits = 0
    for (let index = side * 9; index < side * 9 + 9; index++) {
      const [x, y] = pixel(camera, stickers[index].center)
      if (read.hidden(x, y, 0.18 * camera.s)) continue
      const votes = coords[index].filter((p) => read(...pixel(camera, p)) === labels[index]).length
      if (index % 9 === 4) {
        if (votes >= 4 || read.center(camera, side)) centers++
        continue
      }
      if (votes < (stationary ? 4 : 3)) return false
      if (!blobs.some(([u, v]) => Math.hypot(u - x, v - y) < camera.s * 0.1)) continue
      hits++
      matched.push(index)
    }
    if (hits >= (stationary ? 5 : 6)) sides++
  }
  return (
    sides >= 2 &&
    centers === visible - 1 &&
    matched.length >= (stationary ? 13 : 14) &&
    !indistinguishableTurn(labels, matched)
  )
}

export function bridgeCenter({ fit, read, blobs }, previous, state, atStart = false) {
  if (blobs.length < 14) return null
  const labels = symbols(state)
  // A partial second grid can hide one center in the very first image
  // after lift. At the unchanged desk projection demand 13 independently
  // detected non-centers, stronger color votes and no competing motion.
  // The ordinary short bridge must still close before any move.
  if (atStart && supported(previous, read, blobs, labels, true) && !suggestsMotion(previous, read, labels))
    return previous
  for (const camera of [fit, follow(previous, blobs)]) {
    if (!camera || camera === previous || angularDistance(camera, previous) > 12) continue
    if (supported(camera, read, blobs, labels)) return camera
  }
  return null
}

// A grip across an edge can erase the second full grid. A finger can
// also read as a sticker color in a projected cell. Only discount a bad
// cell with no measured sticker at its center. Require the remaining
// observations to disambiguate all outer turns on every frame.
function gripError(camera, read, blobs, labels) {
  const reliable = []
  let sides = 0
  let measured = 0
  let seen = 0
  let misses = 0
  let totalMisses = 0
  let visible = 0
  for (const [side, normal] of normals.entries()) {
    if (surfaceFacing(camera, normal) < 0.14) continue
    visible++
    let confirmedCenter = false
    let hits = 0
    for (let index = side * 9; index < side * 9 + 9; index++) {
      const [x, y] = pixel(camera, stickers[index].center)
      const center = index % 9 === 4
      const votes = coords[index].filter((p) => read(...pixel(camera, p)) === labels[index]).length
      totalMisses += 5 - votes
      if (read.hidden(x, y, camera.s * 0.18)) {
        if (center) return Infinity
        continue
      }
      const near = blobs.some(([u, v]) => Math.hypot(u - x, v - y) < camera.s * 0.12)
      if (votes < 3 && !(center && read.center(camera, side))) {
        if (near || center) return Infinity
        continue
      }
      if (near) hits++
      // Without a centroid require agreement at every probe before
      // allowing this cell to exclude a hidden alternative.
      if (near || votes === 5) {
        if (center) confirmedCenter = true
        else reliable.push(index)
      }
      seen++
      misses += 5 - votes
    }
    measured += hits
    if (hits >= 3 && confirmedCenter) sides++
  }
  const error = totalMisses / (45 * visible)
  if (
    sides < 2 ||
    measured < 10 ||
    seen < 13 ||
    misses >= 0.1 * 5 * seen ||
    error > 0.22 ||
    indistinguishableTurn(labels, reliable)
  )
    return Infinity
  return error
}

export function gripPose({ fit, read, blobs }, previous, state, choices) {
  if (blobs.length < 10) return null
  const labels = symbols(state)
  let best = null
  let minimum = Infinity
  for (const camera of choices ?? [fit, follow(previous, blobs)]) {
    if (
      !camera ||
      camera === previous ||
      camera.error > 0.12 ||
      angularDistance(camera, previous) > 12 ||
      Math.hypot(camera.x - previous.x, camera.y - previous.y) > 0.65 * previous.s ||
      Math.abs(camera.s / previous.s - 1) > 0.13
    )
      continue
    const error = gripError(camera, read, blobs, labels)
    if (error < minimum && (!choices || !suggestsMotion(camera, read, labels))) {
      minimum = error
      best = camera
    }
  }
  return best && (choices || !suggestsMotion(best, read, labels)) ? best : null
}

// Prefer a translation and scale change. Try angular velocity only when
// the simpler fit fails. Both require independent evidence on this frame.
export function pickupPose(frame, observation, previous, current, dt, state) {
  if (!previous || !(dt > 0 && dt <= 80 && previous.dt > 0 && previous.dt <= 80)) return null
  const ratio = dt / previous.dt
  if (ratio > 2 || observation.blobs.length < 10) return null
  const { w, h, f, x, y, s, r, d, z } = current
  const base = { w, h, f, x, y, s, r, d, z }
  const shifted = { ...base, count: 1, provisional: true }
  for (const key of ['x', 'y', 's']) shifted[key] += (current[key] - previous.camera[key]) * ratio
  const check = (seeds, proposal) => {
    const choices = pickupCandidates(frame, seeds, proposal, observation.read, state)
    return gripPose(observation, current, state, choices)
  }
  const simple = check([shifted, current], shifted)
  if (simple) return simple
  const rotated = { ...predict(base, previous.camera, ratio), s: shifted.s, count: 1, provisional: true }
  return check([rotated], rotated)
}
