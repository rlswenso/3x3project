// Establish a camera basis for a known state before tracking begins.
import { classifier } from '../vision/colors.js'
import { stickers, normals } from '../geometry.js'
import { closestPose, follow, locate, pixel, singlePlaneCandidates, surfaceFacing } from './pose.js'
import { coords, symbols, rest, sampler, measure, clear } from './evidence.js'

// Shallow grooves may survive defocus without producing separate blobs.
// Check for repeated dark valleys between like-colored stickers across
// several rows and in both directions.
function sideGrooves(p, frame, id, mask, labels) {
  const start = 9 * id
  const { center, right, down } = stickers[start + 4]
  let lines = 0
  for (const axis of [1, 3])
    for (const edge of [0, 1]) {
      let supported = 0
      for (let k = 0; k < 3; k++) {
        const i = axis === 1 ? 3 * k + edge : 3 * edge + k
        if (!mask[i] || !mask[i + axis] || labels[start + i] !== labels[start + i + axis]) continue
        function peak(offset) {
          let total = 0
          for (const shift of [-0.24, -0.12, 0, 0.12, 0.24]) {
            const a = edge - 0.5 + offset,
              b = k - 1 + shift
            const [u, v] = axis === 1 ? [a, b] : [b, a]
            const [x, y] = pixel(
              p,
              center.map((n, j) => n + u * right[j] + v * down[j]),
            )
            if (x < 0 || y < 0 || x >= p.w || y >= p.h) return NaN
            const at = 4 * ((x | 0) + p.w * (y | 0))
            total += Math.max(frame.data[at], frame.data[at + 1], frame.data[at + 2])
          }
          return total / 5
        }
        const side = Math.min(peak(-0.31), peak(0.31))
        const dip = Math.min(peak(-0.08), peak(0), peak(0.08))
        if (side - dip > Math.max(7, 0.055 * side)) supported++
      }
      if (supported >= 2) lines++
    }
  return lines >= 3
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
      if (read.hidden(x, y, 0.18 * p.s) || read(x, y) !== labels[index]) continue
      let matches = 0
      for (const point of coords[index]) if (read(...pixel(p, point)) === labels[index]) matches++
      if (matches < 4) continue
      mask[j] = true
      colors.add(labels[index])
      const cell = blobs.find(([u, v]) => Math.hypot(u - x, v - y) < p.s * 0.12)
      if (cell) components.add(cell)
    }
    if (
      mask[4] &&
      mask.filter(Boolean).length >= 6 &&
      (colors.size >= 3 || components.size >= 3 || sideGrooves(p, frame, id, mask, labels))
    )
      return true
  }
  return false
}

function lockFromPlane(frame, classify, fitted, labels, read) {
  const known = frame.faces.filter(
    (face) => face.observed[4] && !face.glare?.[4] && classify(face.rgb[4]) >= 0,
  )
  if (known.length !== 1 || known[0].observed.filter(Boolean).length < 7) return null
  const face = known[0],
    id = classify(face.rgb[4])
  const choices = singlePlaneCandidates(face, id, frame.width, frame.height, fitted)
  if (!choices.length) return null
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
  if (!clear(match)) return null
  if (
    scores.some(
      (other) =>
        other.rotation !== rotation && (clear(other.match) || other.match.error < match.error + 0.055),
    )
  )
    return null
  if (!adjacentEvidence(p, read, labels, frame)) return null
  return { camera: { ...p, provisional: false }, pose: closestPose(p), seen: match.seen }
}

// Rounded sticker corners often leave four small dark junctions even
// when defocus erases the long seam lines. Look only inside the face.
function junctions(frame, p, id) {
  const { center, right, down } = stickers[id * 9 + 4]
  const brightness = (u, v) => {
    const [x, y] = pixel(
      p,
      center.map((n, i) => n + right[i] * u + down[i] * v),
    )
    if (x < 0 || y < 0 || x >= p.w || y >= p.h) return NaN
    const at = 4 * ((x | 0) + p.w * (y | 0))
    return Math.max(frame.data[at], frame.data[at + 1], frame.data[at + 2])
  }
  let hits = 0
  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5]) {
      let min = Infinity,
        side = Infinity
      for (const u of [-0.26, 0.26])
        for (const v of [-0.26, 0.26]) side = Math.min(side, brightness(x + u, y + v))
      for (let i = -2; i <= 2; i++)
        for (let j = -2; j <= 2; j++) min = Math.min(min, brightness(x + 0.07 * i, y + 0.07 * j))
      if (side - min > Math.max(8, 0.09 * side)) hits++
    }
  return hits >= 2
}

// A colored silhouette can guide the view. A fresh lock also requires
// physical sticker detail on BOTH faces and independent pixel agreement.
export function lockFromContours(frame, labels, read, match) {
  const p = frame.surface
  if (!p?.anchored || p.error > 0.135) return null
  match ??= measure(p, read, labels)(rest, true)
  if (!clear(match)) return null
  let confirmed = 0
  for (const id of p.sides) {
    if (surfaceFacing(p, normals[id]) < 0.16) continue
    if (junctions(frame, p, id) || sideGrooves(p, frame, id, Array(9).fill(true), labels)) confirmed++
  }
  return confirmed >= 2 ? { camera: p, pose: closestPose(p), seen: match.seen } : null
}

export function acquire(frame, state, colors, previous = null) {
  const classify = classifier(colors)
  const p = locate(frame.faces, classify, frame.width, frame.height, previous)
  if (!p && !frame.faces.length && !frame.surface?.anchored) return null
  const read = sampler(frame, classify),
    labels = symbols(state)
  if (p?.count !== 2)
    return lockFromContours(frame, labels, read) ?? lockFromPlane(frame, classify, p, labels, read)
  const match = measure(p, read, labels)(rest, true)
  if (!clear(match)) return lockFromContours(frame, labels, read)
  return { camera: p, pose: closestPose(p), seen: match.seen }
}
