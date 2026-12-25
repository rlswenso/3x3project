// Geometry and color checks around one missing camera callback. Timing
// eligibility belongs to the camera. This module only compares evidence.
import { FACES, indistinguishableTurn } from '../cube.js'
import { stickers, normals } from '../geometry.js'
import { angularDistance, closestPose, dot, locate, pixel, register, surfaceFacing } from './pose.js'
import { clear, coords, measure, rest, sampler } from './evidence.js'
import { lockFromContours } from './acquire.js'
import { surfaces } from './surfaces.js'

export const MAX_QUIET_AGE = 85

// Angular motion of a solid-color layer is clearest in the sticker centers.
// Compare offsets relative to each frame's independent rigid fit, in cubies.
function gridOffset(blobs, x, y, scale) {
  let limit = (scale * 0.095) ** 2,
    offset = null
  for (const [u, v] of blobs) {
    const d = (x - u) ** 2 + (y - v) ** 2
    if (d >= limit) continue
    offset = [(u - x) / scale, (v - y) / scale]
    limit = d
  }
  return offset
}

function colorVotes(p, sample, state, index) {
  let votes = 0
  for (const point of coords[index]) if (sample(...pixel(p, point)) === state[index]) votes++
  return votes
}

// A faint seam can join a center and one edge neighbor into a single
// region. Pixel-bounded cells can establish their colors, never offsets.
function boundedPair(faces, p, id, missing, sample, state) {
  if (faces.length !== 3 || missing.length !== 2 || !missing.some((i) => [1, 3, 5, 7].includes(i % 9)))
    return false
  for (const face of faces) {
    if (!face.bounded?.[4] || !face.observed.every(Boolean) || face.glare?.some(Boolean)) continue
    const fit = register(p, { ...face, id })
    if (!fit) continue
    if (
      missing.every((i) => {
        const k = fit.pairs.findIndex((pair) => pair[2] === i)
        return (
          face.bounded[k] && sample(...face.points[k]) === state[i] && colorVotes(p, sample, state, i) >= 4
        )
      })
    )
      return true
  }
  return false
}

// An isolated skipped callback needs an independent two-face fit on both
// sides. A missing sticker is tolerable only if each strip is still seen and
// no possible outer turn could hide in the omitted cells.
function gridEvidence(frame, p, prev, reading, sample, state, prior, now) {
  if (p.count !== 2 || p.contour || p.provisional) return { reason: 'No independent pair of face grids' }
  if (p.w !== prev.w || p.h !== prev.h) return { reason: 'Camera dimensions changed' }
  if (angularDistance(p, prev) > 3) return { reason: 'Cube rotated more than 3 degrees' }
  if (Math.abs(p.s - prev.s) > prev.s * 0.04) return { reason: 'Cube scale changed more than 4%' }
  if (Math.hypot(p.x - prev.x, p.y - prev.y) > prev.s * 0.16)
    return { reason: 'Cube moved more than 0.16 cubies' }
  if (reading.conflicts) return { reason: 'Visible sticker colors changed' }
  if (!clear(reading)) return { reason: 'Not enough matching facelets' }

  const offsets = new Map()
  const full = []
  let needsPair = false
  let merged = null
  const blobs = frame.faces.blobs ?? []
  let visible = 0
  for (const [id, normal] of normals.entries()) {
    if (surfaceFacing(p, normal) < 0.14) continue
    visible++
    const missing = []
    for (let i = id * 9; i < id * 9 + 9; i++) {
      const [x, y] = pixel(p, stickers[i].center)
      const hidden = sample.hidden(x, y, p.s * 0.18)
      const offset = gridOffset(blobs, x, y, p.s)
      const color = sample(x, y)
      const center = i % 9 === 4
      if (!hidden && !center && color >= 0 && color !== state[i])
        return { reason: 'Sticker color changed on ' + FACES[id] }
      if (hidden || !offset || (!center && color < 0)) {
        if (center && hidden) return { reason: 'Center obscured or off grid on ' + FACES[id] }
        missing.push(i)
        if (missing.length > 2)
          return { reason: 'More than two stickers obscured or off grid on ' + FACES[id] }
        continue
      }
      const previous = prior?.offsets?.get(i)
      if (previous && Math.hypot(offset[0] - previous[0], offset[1] - previous[1]) > 0.055)
        return { reason: 'Sticker shifted relative to the grid on ' + FACES[id] }
      offsets.set(i, offset)
    }
    if (!missing.length) full.push(id)
    if (missing.length === 2) needsPair = true
    if (missing.includes(id * 9 + 4)) {
      if (merged !== null || !boundedPair(frame.faces, p, id, missing, sample, state))
        return { reason: 'Center obscured or off grid on ' + FACES[id] }
      merged = id
      full.push(id)
    }
  }
  if (visible < 2 || reading.centers !== visible) return { reason: 'A visible center is unverified' }
  // Two omitted cells on a third face are safe only when the other two
  // complete grids are independently supported. Never relax a two-face view.
  if (needsPair && (visible !== 3 || full.length < 2))
    return { reason: 'Two missing stickers need two other complete faces' }
  const total = 9 * visible
  const unseen = total - reading.seen
  // The ordinary score counts every lost probe as wrong. Allow only the
  // explicit omissions above and retain the original tolerance elsewhere.
  if (unseen > total - offsets.size - (merged == null ? 0 : 2) || reading.error > 0.045 + unseen / total)
    return { reason: 'Stationary sticker match too weak' }
  if (unseen) {
    // The aggregate count cannot tell us which sticker was lost. Recheck
    // every retained non-center so a weak strip cannot act as a witness.
    for (const i of offsets.keys()) {
      if (i % 9 === 4) continue
      if (colorVotes(p, sample, state, i) < 3)
        return { reason: 'Incomplete color evidence on ' + FACES[Math.floor(i / 9)] }
    }
  }
  const consecutive = prior?.offsets && now > prior.at && now - prior.at <= MAX_QUIET_AGE
  return { offsets, full, needsPair, merged, at: now, count: consecutive ? prior.count + 1 : 1 }
}

// Glossy, uniform faces can have clear corners but merged sticker blobs.
// Require independent structure on adjacent faces AND a three-sided grip
// with a measurable outline around every outer strip. Store geometry only.
function cornerEvidence(frame, sample, state) {
  const p = frame.surface
  if (!p?.anchored || p.count !== 3 || p.rim?.length !== 12 || p.error > 0.06 || p.s < 19) return
  if (p.rim.some((edge) => edge.filter(Boolean).length < 5)) return
  const reading = measure(p, sample, state)(rest, true)
  if (reading.error > 0.025 || reading.seen < 24 || reading.centers !== 3) return
  if (!lockFromContours(frame, state, sample, reading)) return
  const seen = new Set()
  for (const id of p.sides) {
    for (let i = id * 9; i < id * 9 + 9; i++) {
      if (state[i] !== id || colorVotes(p, sample, state, i) < 4) return
      const [x, y] = pixel(p, stickers[i].center)
      if (sample.hidden(x, y, 0.18 * p.s)) continue
      if (sample(x, y) !== id) return
      seen.add(i)
    }
  }
  return { p, seen }
}

function sameCorner(before, after, state) {
  if (!before || !after) return false
  const { p } = before
  if (p.w !== after.p.w || p.h !== after.p.h || angularDistance(p, after.p) > 1.5) return false
  const common = [...before.seen].filter((i) => after.seen.has(i))
  if (common.length < 24 || indistinguishableTurn(state, common)) return false
  // Each adjacent pair of rays measures one third of one edge. A turning
  // strip must not be hidden by averaging over the entire silhouette.
  let total = 0
  for (const [k, edge] of p.rim.entries()) {
    for (let i = 0; i < 6; i += 2) {
      let sum = 0,
        n = 0
      for (let j = i; j < i + 2; j++) {
        const a = edge[j],
          b = after.p.rim[k][j]
        if (!a || !b) continue
        if (a[0] !== b[0]) return false
        sum += Math.hypot(a[1][0] - b[1][0], a[1][1] - b[1][1])
        n++
      }
      if (!n || sum / n > 0.075 * p.s + 0.5) return false
      total += sum / n
    }
  }
  return total / 36 < 0.032 * p.s
}

export function stationaryEvidence(frame, p, prev, reading, sample, state, prior, now) {
  const grid = gridEvidence(frame, p, prev, reading, sample, state, prior, now)
  const corner = cornerEvidence(frame, sample, state)
  if (corner && !reading.conflicts && closestPose(corner.p) === closestPose(p)) {
    const fresh = prior?.corner && now > prior.at && now - prior.at <= MAX_QUIET_AGE
    grid.corner = corner
    grid.at = now
    grid.repeated = fresh && sameCorner(prior.corner, corner, state)
  }
  return grid
}

function hiddenTurn(canonical, before, after) {
  const common = [...before.offsets.keys()].filter((i) => after.offsets.has(i))
  if (before.merged !== null || after.merged !== null) {
    for (const [id, face] of [...FACES].entries()) {
      const moving = common.filter((i) => i % 9 !== 4 && dot(stickers[i].center, normals[id]) > 0.5)
      if (moving.length < 3) return face
    }
  }
  return indistinguishableTurn(canonical, common)
}

export function continuityIssue(tracker, frame) {
  if (tracker.motion) return 'Turn already in progress'
  if (tracker.regrip) return 'Regrip already in progress'
  if (tracker.lost || tracker.missing != null)
    return 'Prior view was uncertain · ' + (tracker.lost?.reason ?? tracker.uncertainty)
  if (tracker.quiet?.repeated) {
    // The skip check runs before the normal per-frame surface pass. Build
    // a fresh fit without a previous pose, and reuse it in the tracker.
    frame.surface ??= surfaces(frame, tracker.classify, tracker.canonical, null)
    const current = cornerEvidence(frame, sampler(frame, tracker.classify), tracker.state)
    if (
      current &&
      closestPose(current.p, tracker.pose) === tracker.pose &&
      sameCorner(tracker.quiet.corner, current, tracker.state)
    )
      return null
    if (!tracker.quiet.offsets) return 'Corner outlines or sticker evidence changed across the skip'
  }
  if (tracker.quiet?.reason) return 'Prior view · ' + tracker.quiet.reason
  if (!tracker.quiet || tracker.quiet.count < 2) return 'Fewer than two prior stationary views'
  const fit = locate(frame.faces, tracker.classify, frame.width, frame.height)
  if (!fit) return 'No independent pair of face grids after the skip'
  if (closestPose(fit, tracker.pose) !== tracker.pose) return 'Viewing orientation changed'
  const sample = sampler(frame, tracker.classify)
  const reading = measure(fit, sample, tracker.state)(rest, true)
  const after = gridEvidence(frame, fit, tracker.camera, reading, sample, tracker.state, tracker.quiet)
  if (after.reason) return after.reason
  if (
    (tracker.quiet.needsPair || after.needsPair) &&
    tracker.quiet.full.filter((id) => after.full.includes(id)).length < 2
  )
    return 'Two complete faces were not shared across the skip'
  if (tracker.quiet.merged !== null && after.merged !== null && tracker.quiet.merged !== after.merged)
    return 'Merged stickers changed faces across the skip'
  const possible = hiddenTurn(tracker.canonical, tracker.quiet, after)
  return possible ? 'Shared visible stickers cannot rule out ' + possible : null
}
