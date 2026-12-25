// Project the measured sticker lattice into a camera with unknown position,
// orientation and scale. Coordinates are in cubies, pixel y points down.
import { FACES, POSES, regrip } from '../cube.js'
import { normals, stickers, cross, faceCorners } from '../geometry.js'

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export { cross }
const unit = (v) => {
  const n = Math.hypot(...v) || 1
  return v.map((x) => x / n)
}
const sub = (a, b) => a.map((x, i) => x - b[i])
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const edges = [1, 5, 7, 3]
const indexed = Array.from({ length: 9 }, (_, i) => [
  i,
  2 - ((i / 3) | 0) + 3 * (i % 3),
  8 - i,
  ((i / 3) | 0) + 3 * (2 - (i % 3)),
])
const axes = normals.map((_, i) => {
  const s = stickers[9 * i + 4]
  return [s.down.map((v) => -v), s.right, s.down, s.right.map((v) => -v)]
})

function solve(rows) {
  const n = rows.length
  for (let i = 0; i < n; i++) {
    let j = i
    for (let k = i + 1; k < n; k++) if (Math.abs(rows[k][i]) > Math.abs(rows[j][i])) j = k
    if (Math.abs(rows[j][i]) < 1e-7) return null
    ;[rows[j], rows[i]] = [rows[i], rows[j]]
    const scale = rows[i][i]
    for (let k = i; k <= n; k++) rows[i][k] /= scale
    for (let a = 0; a < n; a++)
      if (a !== i) {
        const w = rows[a][i]
        for (let b = i; b <= n; b++) rows[a][b] -= w * rows[i][b]
      }
  }
  return rows.map((row) => row[n])
}

function orthogonalize(p) {
  p.r = unit(p.r)
  p.z = unit(cross(p.d, p.r))
  p.d = cross(p.r, p.z)
  return p
}

export function surfaceFacing(p, n) {
  return dot(p.z, n) - (p.s * 1.5 + (p.x - p.w / 2) * dot(p.r, n) + (p.y - p.h / 2) * dot(p.d, n)) / p.f
}
export function pixel(p, v) {
  const k = p.f / (p.f - p.s * dot(p.z, v))
  return [
    p.w / 2 + k * (p.x - p.w / 2 + p.s * dot(p.r, v)),
    p.h / 2 + k * (p.y - p.h / 2 + p.s * dot(p.d, v)),
  ]
}

function guess(pairs, w, h) {
  const mean = [0, 0, 0, 0, 0]
  for (const [v, u] of pairs) [...v, ...u].forEach((x, i) => (mean[i] += x / pairs.length))
  const diffs = pairs.map(([v, u]) => sub([...v, ...u], mean))
  const rows = mean
    .slice(0, 3)
    .map((_, i) => mean.map((_, j) => diffs.reduce((s, v) => s + v[i] * v[j], 0)))
  const r = solve(rows.map((a) => a.slice(0, 4))),
    d = solve(rows.map((a) => [...a.slice(0, 3), a[4]]))
  if (!r || !d) return null
  const s = (Math.hypot(...r) + Math.hypot(...d)) / 2
  return orthogonalize({ w, h, f: w * 0.9, r, d, s, x: mean[3] - dot(r, mean), y: mean[4] - dot(d, mean) })
}

// Gauss-Newton on image reprojection error. Rotation increments are about
// world axes. Re-orthogonalizing prevents fitting a shear to a layer turn.
export function refine(initial, pairs, iterations = 5, regularize = 0) {
  if (!initial || pairs.length < 5) return null
  // Provenance (face count, contour support, pattern) belongs to a
  // measurement, never to the initial guess carried from a prior frame.
  const { w, h, f, x, y, s, r, d, z } = initial
  const p = { w, h, f, x, y, s, r, d, z }
  for (let iter = 0; iter < iterations; iter++) {
    const rows = Array.from({ length: 6 }, () => new Float64Array(7))
    for (const [v, measured] of pairs) {
      const uv = pixel(p, v)
      const k = p.f / (p.f - p.s * dot(p.z, v))
      for (let i = 0; i < 2; i++) {
        const axis = i ? p.d : p.r
        const b = (uv[i] - (i ? p.h : p.w) / 2) / p.f
        const gradient = axis.map((x, j) => k * (x + b * p.z[j]))
        const jac = [
          i ? 0 : k,
          i ? k : 0,
          dot(v, gradient),
          ...cross(gradient, v).map((x) => x * p.s),
          measured[i] - uv[i],
        ]
        for (let a = 0; a < 6; a++) for (let c = 0; c <= 6; c++) rows[a][c] += jac[a] * jac[c]
      }
    }
    for (let j = 3; j < 6; j++) rows[j][j] += p.s * p.s * regularize
    const step = solve(rows)
    if (!step) return null
    p.x += step[0]
    p.y += step[1]
    p.s += step[2]
    if (!(p.s > 4 && p.s < p.w * 0.45)) return null
    const rot = step.slice(3)
    if (Math.hypot(...rot) > 0.85) return null
    for (const key of ['r', 'd']) p[key] = cross(rot, p[key]).map((a, i) => p[key][i] + a)
    orthogonalize(p)
    if (Math.hypot(...step) < 0.0002) break
  }
  p.error =
    Math.sqrt(pairs.reduce((sum, [v, u]) => sum + distance(pixel(p, v), u) ** 2, 0) / pairs.length) / p.s
  return p
}

function correspondence(face, rotation) {
  const result = []
  face.points.forEach((u, i) => {
    if (face.observed?.[i] === false) return
    const index = face.id * 9 + indexed[i][rotation]
    result.push([stickers[index].center, u, index])
  })
  return result
}

const rotation = (id, adjacent, side) =>
  (axes[id].findIndex((v) => dot(v, normals[adjacent]) === 1) - side + 4) % 4

// Neighboring faces have opposite winding along their shared edge. Use
// the same camera model for external contours as for internal lattices.
// Allow a small inset for rounded corners and the half-resolution mask.
const corners = normals.map((_, id) => faceCorners(id, 1.46))

export function fitContours(a, b, i, j, w, h) {
  if (dot(normals[a.id], normals[b.id]) !== 0) return null
  const pairs = []
  for (const [face, shift] of [
    [a, rotation(a.id, b.id, i)],
    [b, rotation(b.id, a.id, j)],
  ]) {
    face.quad.forEach((xy, k) => pairs.push([corners[face.id][(k + shift) % 4], xy]))
  }
  const p = refine(guess(pairs, w, h), pairs, 4)
  if (
    !p ||
    !(p.error < 0.21) ||
    surfaceFacing(p, normals[a.id]) < 0.1 ||
    surfaceFacing(p, normals[b.id]) < 0.1
  )
    return null
  return { ...p, count: 2, sides: [a.id, b.id], provisional: true }
}

function pair(a, b, w, h, varyFocal) {
  if (dot(normals[a.id], normals[b.id]) !== 0) return null
  let best = Infinity,
    sideA,
    sideB
  for (const [i, u] of edges.entries())
    for (const [j, v] of edges.entries()) {
      // Prefer shared edges whose endpoints coincide with opposite winding.
      const corners = [0, 2, 8, 6]
      const err =
        distance(a.points[u], b.points[v]) +
        distance(a.points[corners[i]], b.points[corners[(j + 1) % 4]]) +
        distance(a.points[corners[(i + 1) % 4]], b.points[corners[j]])
      if (err < best) {
        best = err
        sideA = i
        sideB = j
      }
    }
  const pairs = [
    ...correspondence(a, rotation(a.id, b.id, sideA)),
    ...correspondence(b, rotation(b.id, a.id, sideB)),
  ]
  const initial = guess(pairs, w, h)
  let p = refine(initial, pairs)
  // A cropped or narrow-angle camera can have a longer apparent focal
  // length. A scan has fixed layers, so compare plausible intrinsics on
  // the same 3D correspondences when the default leaves large residuals.
  if (varyFocal && initial && (!p || p.error > 0.065)) {
    for (const factor of [1.55, 3]) {
      const candidate = refine({ ...initial, f: w * factor }, pairs)
      if (candidate && (!p || candidate.error < p.error)) p = candidate
    }
  }
  if (
    !p ||
    !(p.error < 0.19) ||
    surfaceFacing(p, normals[a.id]) < 0.13 ||
    surfaceFacing(p, normals[b.id]) < 0.13
  )
    return null
  return { ...p, count: 2 }
}

// Resolve a detected grid against one rigid 3D cube. Pose.count === 2
// denotes support by at least two sides throughout the recognizer.
export function register(pose, face) {
  if (surfaceFacing(pose, normals[face.id]) < 0.14) return null
  const start = face.id * 9
  const error = (id, point) => distance(pixel(pose, stickers[start + id].center), point) / pose.s
  if (error(4, face.points[4]) > 0.2) return null
  for (let turn = 0; turn < 4; turn++) {
    if (error(indexed[0][turn], face.points[0]) > 0.35) continue
    const pairs = correspondence(face, turn)
    const sum = pairs.reduce((total, [v, xy]) => total + distance(pixel(pose, v), xy) ** 2, 0)
    if (pairs.length >= 5 && sum < pairs.length * (0.16 * pose.s) ** 2) return { face, turn, pairs }
  }
  return null
}

function jointPose(best, faces) {
  // Minimize error across the whole corner. A third grid straddling
  // a seam or turning independently must not pull the rigid estimate.
  const aligned = faces.map((f) => register(best, f))
  if (!aligned.every(Boolean) || new Set(faces.map((f) => f.id)).size !== 3) return best
  const joint = refine(
    best,
    aligned.flatMap((r) => r.pairs),
    3,
  )
  return joint && joint.error < 0.08 && angularDistance(joint, best) < 4 ? { ...joint, count: 2 } : best
}

export function angularDistance(p, q) {
  const cos = (dot(p.r, q.r) + dot(p.d, q.d) + dot(p.z, q.z) - 1) / 2
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
}

// Continue across partial views using the last frame to disambiguate
// rotationally symmetric stickers. A single unanchored face is insufficient.
export function locate(faces, classify, w, h, prev = null, varyFocal = false) {
  const known = faces
    .map((f) => ({ ...f, id: classify(f.rgb[4]) }))
    .filter((f) => f.id >= 0 && f.observed?.[4] !== false)
  let best = null
  for (let i = 0; i < known.length; i++)
    for (let j = i + 1; j < known.length; j++) {
      const p = pair(known[i], known[j], w, h, varyFocal)
      if (p && (!best || p.error < best.error)) best = p
    }
  if (best && known.length === 3) return jointPose(best, known)
  if (best || !prev) return best
  for (const face of known) {
    if (surfaceFacing(prev, normals[face.id]) < -0.12) continue
    const diff = sub(face.points[4], pixel(prev, stickers[face.id * 9 + 4].center))
    const init = { ...prev, x: prev.x + diff[0], y: prev.y + diff[1] }
    for (let r = 0; r < 4; r++) {
      const pairs = correspondence(face, r)
      const alignment = pairs.reduce((sum, [v, u]) => sum + distance(pixel(init, v), u), 0) / pairs.length
      if (alignment > init.s * 0.68) continue
      const p = refine(init, pairs, 6, 0.1)
      if (!p || !(p.error < 0.17) || angularDistance(prev, p) > 38) continue
      if (!best || p.error < best.error) best = { ...p, count: 1, faceId: face.id }
    }
  }
  return best
}

// During a turn the complete 3×3 grids can disappear. Estimate short-term
// camera drift from correspondences among stationary sticker centers.
export function follow(p, blobs = [], layer) {
  const matches = []
  for (let i = 0; i < 54; i++) {
    const s = stickers[i]
    if (surfaceFacing(p, s.normal) < 0.23) continue
    if (layer && i % 9 !== 4 && dot(normals[FACES.indexOf(layer)], s.center) > 0.5) continue
    const u = pixel(p, s.center)
    let best = p.s * 0.51,
      point
    for (const v of blobs) {
      const d = distance(u, v)
      if (d < best) {
        point = v
        best = d
      }
    }
    if (point) matches.push([s.center, point, sub(point, u)])
  }
  if (matches.length < 5) return p
  const median = (i) => matches.map((m) => m[2][i]).sort((a, b) => a - b)[matches.length >> 1]
  const dx = median(0),
    dy = median(1)
  const fixed = matches.filter((m) => distance(m[2], [dx, dy]) < p.s * 0.17)
  if (fixed.length < 5) return p
  const init = { ...p, x: p.x + dx, y: p.y + dy }
  const result = refine(init, fixed, 2, 3)
  const view = result && result.error < 0.1 && angularDistance(p, result) < 8 ? result : init
  return { ...view, count: 1, provisional: true, translationOnly: view === init }
}

const frames = POSES.map((pose) => ({
  pose,
  r: normals[FACES.indexOf(pose[1])],
  d: normals[FACES.indexOf(pose[3])],
  z: normals[FACES.indexOf(pose[2])],
}))
export function closestPose(p, previous) {
  let best = -Infinity,
    pose
  for (const q of frames) {
    const score = dot(p.r, q.r) + dot(p.d, q.d) + dot(p.z, q.z) + (previous === q.pose ? 0.18 : 0)
    if (score > best) {
      best = score
      pose = q.pose
    }
  }
  return pose
}

// Conditional notation aid for a solver seated across from the camera.
// Assume a level horizon and the cube resting on a face. Decline corner,
// overhead and head-on views where front or up would be unclear.
export function oppositeDeskView(p) {
  const axis = (face) => normals[FACES.indexOf(face)]
  return POSES.find((pose) => {
    const top = axis(pose[0])
    const back = axis(pose[5])
    return (
      dot(p.r, axis(pose[1])) < -0.92 &&
      dot(p.d, top) < -0.32 &&
      dot(p.d, back) > 0.32 &&
      surfaceFacing(p, top) > 0.2 &&
      surfaceFacing(p, back) > 0.2
    )
  })
}
export function rotationBetween(from, to) {
  for (const axis of 'xyz')
    for (const end of ['', "'", '2']) if (regrip(from, axis + end) === to) return axis + end
  return null
}

// Visual feedback before the first adjacent pair is available. The two
// grid midlines determine a plane homography. Their foreshortening gives
// the change of depth in each direction. One face leaves a quarter-turn
// ambiguity, so this fit must never arm a trial or establish notation.
export function singlePlane(face, id, w, h) {
  const f = 0.9 * w
  const c = face.points[4]
  const axis = (i, j) => {
    const a = distance(face.points[i], c),
      b = distance(face.points[j], c)
    const g = (a - b) / (a + b)
    return [...c.map((u, k) => (face.points[j][k] - u + g * (face.points[j][k] - (k ? h : w) / 2)) / f), g]
  }
  const horizontal = axis(3, 5),
    vertical = axis(1, 7)
  const depth = 2 / (Math.hypot(...horizontal) + Math.hypot(...vertical))
  const right = unit(horizontal),
    away = unit(cross(right, vertical)),
    down = cross(away, right)
  const tile = stickers[id * 9 + 4]
  const basis = (k) =>
    tile.right.map((u, i) => u * right[k] + tile.down[i] * down[k] - tile.normal[i] * away[k])
  const s = f / (depth + 1.5 * away[2])
  const x = w / 2 + s * (((c[0] - w / 2) * depth) / f + 1.5 * away[0])
  const y = h / 2 + s * (((c[1] - h / 2) * depth) / f + 1.5 * away[1])
  const guess = { w, h, f, s, x, y, r: basis(0), d: basis(1), z: basis(2).map((v) => -v) }
  const p = refine(guess, correspondence({ ...face, id }, 0), 5, 0.05)
  if (!p || !(p.error < 0.12) || surfaceFacing(p, tile.normal) < 0.16) return null
  return { ...p, count: 1, faceId: id, provisional: true }
}

// The detector can start a square grid at any of its four corners. For a
// single-face preview only, keep the equivalent in-plane orientation nearest
// the previous view. The observed center, size and surface normal are fixed.
function nearestPlane(p, previous, face, classify, state) {
  const id = p.faceId
  const options = singlePlaneCandidates(face, id, p.w, p.h, p)
  if (state) {
    // A previously read, asymmetric pattern can disambiguate the screen
    // angle when one side reappears. This has no path into acquisition.
    const local = state.slice(9 * id, 9 * id + 9)
    const pairs = []
    for (const [i, c] of face.rgb.entries()) {
      if (face.observed?.[i] === false || face.glare?.[i]) continue
      const letter = FACES[classify(c)]
      if (letter) pairs.push([face.points[i], letter])
    }
    if (pairs.length >= 6) {
      const matches = options.filter((view) => {
        let seen = 0
        for (let j = 0; j < 9; j++) {
          if (local[j] === '?') continue
          const xy = pixel(view, stickers[9 * id + j].center)
          const match = pairs.find(([uv]) => distance(uv, xy) < view.s * 0.25)
          if (!match) continue
          if (match[1] !== local[j]) return false
          seen++
        }
        return seen >= 6
      })
      if (matches.length === 1) return { ...matches[0], pattern: true }
    }
  }
  if (!previous) return p
  return options.reduce((a, b) => (angularDistance(a, previous) < angularDistance(b, previous) ? a : b))
}

export function previewView({ faces, width, height }, classify, previous = null, expected = null) {
  const fit = locate(faces, classify, width, height, previous)
  if (fit?.count === 2) return { ...fit, provisional: false }
  let best = fit && { ...fit, provisional: true, pattern: false }
  for (const face of faces) {
    if (face.observed && (!face.observed[4] || face.observed.filter(Boolean).length < 6)) continue
    const id = classify(face.rgb[4])
    if (id < 0) continue
    const p = singlePlane(face, id, width, height)
    // The previous fit can converge to the wrong tilt on a distant face.
    // Prefer continuity unless a fresh fit explains the grid better.
    if (!p) continue
    const candidate = nearestPlane(p, previous, face, classify, expected)
    if (!best || candidate.pattern || p.error + 0.002 < best.error) best = candidate
  }
  // An adjacent strip can resemble a shifted third row at low resolution.
  // Do not move the preview to a contradictory estimate of the same plane.
  if (best && !best.pattern && previous?.faceId === best.faceId && angularDistance(previous, best) > 30)
    return null
  return best
}

// An isolated lattice is invariant under four quarter turns. Keep every
// equivalent camera available until the adjacent pixels resolve the frame.
export function singlePlaneCandidates(face, id, w, h, fitted = null) {
  const p = fitted ?? singlePlane(face, id, w, h)
  if (!p) return []
  const normal = normals[id]
  const quarter = (vector) => {
    const length = dot(normal, vector)
    return cross(normal, vector).map((v, i) => v + length * normal[i])
  }
  const choices = [p]
  for (let i = 0; i < 3; i++) {
    const { r, d, z } = choices[i]
    choices.push({ ...p, r: quarter(r), d: quarter(d), z: quarter(z) })
  }
  return choices
}
