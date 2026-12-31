// Establish a camera basis for a known state before tracking begins.
import { classifier } from '../vision/colors.js'
import { stickers, normals } from '../geometry.js'
import { closestPose, follow, refine, locate, pixel, singlePlaneCandidates, surfaceFacing } from './pose.js'
import { coords, symbols, rest, sampler, measure, clear } from './evidence.js'
import { hasStructure } from './seams.js'

// Optional diagnostics. A caller can pass a note, and each path that had
// something to judge adds its name and the reason it stopped. A note only
// listens. Names alone are kept, never pixels, cameras or stickers.
export function tell(note, path, reason) {
  note?.tried?.push({ path, reason })
  return null
}

// A note that cannot take every field is ignored, so writing never throws. An
// extensible object can still have or inherit a read-only or computed field.
export function writable(note, ...fields) {
  if (!Object.isExtensible(note)) return null
  for (const field of fields) {
    let owner = note
    while (owner && !Object.hasOwn(owner, field)) owner = Object.getPrototypeOf(owner)
    if (owner && !Object.getOwnPropertyDescriptor(owner, field).writable) return null
  }
  return note
}

// Why a match is not clear. A sticker that was read and disagrees outranks
// stickers that were never read. Otherwise too many pixels disagree without
// contradicting any one sticker, and the cause stays unknown.
export function doubt({ centers, conflicts, seen }, needed = 13) {
  if (conflicts) return 'conflict'
  if (centers < 2) return 'no-center'
  return seen < needed ? 'few-stickers' : 'unclear'
}

// A background or a hand can have exactly the color of the expected
// adjacent center. Require resolved stickers on that side as well. A
// uniform side needs independently detected components or grooves.
function adjacentEvidence(p, read, labels, frame) {
  const blobs = frame.faces.blobs ?? []
  for (let id = 0; id < 6; id++) {
    if (id === p.faceId || surfaceFacing(p, normals[id]) < 0.14) continue
    const colors = new Set(),
      components = new Set()
    const mask = Array(9).fill(false)
    for (let j = 0; j < 9; j++) {
      const index = 9 * id + j
      const [x, y] = pixel(p, stickers[index].center)
      if (read.hidden(x, y, 0.18 * p.s)) continue
      let matches = 0
      for (const point of coords[index]) if (read(...pixel(p, point)) === labels[index]) matches++
      if (matches < 4 || read(x, y) !== labels[index]) {
        if (j !== 4 || labels[index] !== id || !read.center(p, id)) continue
      }
      mask[j] = true
      colors.add(labels[index])
      const cell = blobs.find(([u, v]) => Math.hypot(u - x, v - y) < p.s * 0.12)
      if (cell) components.add(cell)
    }
    if (
      mask[4] &&
      mask.filter(Boolean).length >= 6 &&
      (colors.size >= 3 || components.size >= 3 || hasStructure(frame, p, id, mask, labels))
    )
      return true
  }
  return false
}

function lockFromPlane(frame, classify, fitted, labels, read, note) {
  const stop = (reason) => tell(note, 'one-grid', reason)
  const known = frame.faces.filter(
    (face) => face.observed[4] && !face.glare?.[4] && classify(face.rgb[4]) >= 0,
  )
  if (known.length !== 1)
    return stop(known.length ? 'bad-geometry' : frame.faces.length ? 'no-center' : 'no-grid')
  if (known[0].observed.filter(Boolean).length < 7) return stop('few-stickers')
  const face = known[0],
    id = classify(face.rgb[4])
  const choices = singlePlaneCandidates(face, id, frame.width, frame.height, fitted)
  if (!choices.length) return stop('bad-geometry')
  // Keep all four alternatives on identical geometry. Refine only against
  // measured points, independently of the colors in the supplied state.
  const blobs = frame.faces.blobs ?? []
  const refined = follow(choices[0], blobs)
  if (refined !== choices[0])
    choices.push(...singlePlaneCandidates(face, id, frame.width, frame.height, refined))
  const scores = choices
    .map((p, i) => ({
      p,
      rotation: i % 4,
      match: measure(p, read, labels)(rest, true),
    }))
    .sort((a, b) => a.match.error - b.match.error)
  const { p, match, rotation } = scores[0]
  if (!clear(match)) {
    // Once the grid's own center is confirmed, the one missing is next to it.
    const reason = doubt(match)
    return stop(reason === 'no-center' && match.ownCenter ? 'weak-side' : reason)
  }
  if (
    scores.some(
      (other) =>
        other.rotation !== rotation && (clear(other.match) || other.match.error < match.error + 0.055),
    )
  )
    return stop('ambiguous')
  if (!adjacentEvidence(p, read, labels, frame)) return stop('weak-side')
  stop('fit')
  return { camera: { ...p, provisional: false }, pose: closestPose(p), seen: match.seen }
}

// A colored silhouette can guide the view. A fresh lock also requires
// physical sticker detail on BOTH faces and independent pixel agreement.
export function lockFromContours(frame, labels, read, match, note) {
  const stop = (reason) => tell(note, 'silhouette', reason)
  const p = frame.surface
  if (!p?.anchored) return null
  if (p.error > 0.135) return stop('bad-geometry')
  match ??= measure(p, read, labels)(rest, true)
  if (!clear(match)) return stop(doubt(match))
  let confirmed = 0
  for (const id of p.sides) {
    if (surfaceFacing(p, normals[id]) < 0.16) continue
    if (hasStructure(frame, p, id)) confirmed++
  }
  if (confirmed < 2) return stop('weak-side')
  stop('fit')
  return { camera: p, pose: closestPose(p), seen: match.seen }
}

export function acquire(frame, state, colors, previous = null, note) {
  note = writable(note, 'tried')
  if (note) note.tried = []
  const classify = classifier(colors)
  const p = locate(frame.faces, classify, frame.width, frame.height, previous)
  if (!p && !frame.faces.length && !frame.surface?.anchored) return tell(note, 'grids', 'no-grid')
  const read = sampler(frame, classify),
    labels = symbols(state)
  if (p?.count !== 2)
    return (
      lockFromContours(frame, labels, read, undefined, note) ??
      lockFromPlane(frame, classify, p, labels, read, note)
    )
  const match = measure(p, read, labels)(rest, true)
  const reason = clear(match) ? 'fit' : doubt(match)
  // A misplaced pose can read the wrong stickers, so its conflicts are weak
  // evidence. Only the label changes here. The pose is accepted as before.
  tell(note, 'grids', reason === 'conflict' && !(p.error < 0.06) ? 'bad-geometry' : reason)
  if (!clear(match)) return lockFromContours(frame, labels, read, undefined, note)
  return { camera: p, pose: closestPose(p), seen: match.seen }
}

// Fit a small set of pickup hypotheses to fresh sticker centroids. A
// centroid can support only one correspondence, even on a narrow side.
export function pickupCandidates(frame, seeds, predicted, read, state) {
  const labels = symbols(state)
  const candidates = []
  for (const seed of seeds)
    for (const reach of [0.2, 0.35]) {
      const matches = new Map()
      for (const st of stickers) {
        if (surfaceFacing(seed, st.normal) < 0.16) continue
        const [x, y] = pixel(seed, st.center)
        let best = seed.s * reach,
          blob
        for (const point of frame.faces.blobs) {
          const distance = Math.hypot(point[0] - x, point[1] - y)
          if (distance < best) {
            blob = point
            best = distance
          }
        }
        if (blob && (!matches.has(blob) || matches.get(blob).distance > best))
          matches.set(blob, { distance: best, pair: [st.center, blob] })
      }
      const pairs = [...matches.values()].map((m) => m.pair)
      if (pairs.length >= 10) candidates.push(refine(seed, pairs))
    }
  candidates.push(predicted, follow(predicted, frame.faces.blobs))
  return [...new Set(candidates)].filter((p) => {
    if (!p) return false
    const m = measure(p, read, labels)(rest, true)
    const structured = normals.filter(
      (n, id) => surfaceFacing(p, n) >= 0.16 && hasStructure(frame, p, id),
    ).length
    return structured >= 2 && m.centers >= 2 && m.seen >= 13
  })
}
