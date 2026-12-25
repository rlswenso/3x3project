// A scan assumes fixed layers. Register current sticker measurements in
// cubie coordinates. Retain a recent rigid camera estimate and paired
// sticker measurements. Never use a prediction as a color vote.
import { FACES } from '../cube.js'
import { normals, stickers, add } from '../geometry.js'
import { angularDistance, locate, pixel, register, singlePlane, surfaceFacing } from '../tracking/pose.js'
import { distance, feature } from '../vision/colors.js'
import { sample, boundedSticker } from '../vision/patches.js'
import { rotations } from './assembly.js'

const squared = ([x, y], [u, v]) => (x - u) ** 2 + (y - v) ** 2

function measured({ face, turn }) {
  const samples = face.rgb.map((rgb, i) => (face.observed[i] && !face.glare[i] ? rgb : null))
  return rotations(samples)[turn]
}

// Translation by a sticker can make a grid spanning a fold fit the old
// pose, even with a matching center. Compare in the paired orientation.
// Require the center and three other agreements, as for separate visits.
function agrees(anchor, reading) {
  const previous = anchor.get(reading.face.id)
  if (!previous) return false
  const current = measured(reading)
  let shared = 0
  for (let i = 0; i < 9; i++) {
    if (!previous[i] || !current[i]) continue
    if (distance(feature(previous[i]), feature(current[i])) >= 14) return false
    shared++
  }
  return shared >= 4
}

// Revisit an adjoining face even when it produced too few components to
// propose its own lattice. Each vote requires a distinct measured component
// near the projection, consistent pixels and the correct physical center.
function adjacent(pose, id, detections, data, classify) {
  if (surfaceFacing(pose, normals[id]) < 0.32) return null
  const { center, right, down } = stickers[9 * id + 4]
  const project = (u, v) => pixel(pose, add(add(center, right, u), down, v))
  // Only fill in an absent grid. A measured center, including one flagged
  // as covered, has priority over a second interpretation of the same pixels.
  const origin = project(0, 0)
  if (detections.some((face) => squared(face.points[4], origin) < (0.25 * pose.s) ** 2)) return null
  const points = [],
    observed = [],
    rgb = [],
    glare = []
  const used = new Set()
  for (let k = 0; k < 9; k++) {
    const point = project((k % 3) - 1, Math.floor(k / 3) - 1)
    const hit = detections.blobs.find((b) => squared(point, b) < (0.105 * pose.s) ** 2)
    points.push(point)
    const patch = hit && !used.has(hit) && sample(data, pose.w, pose.h, project, k)
    if (hit) used.add(hit)
    const valid =
      !!patch &&
      !patch.glare &&
      patch.consistent >= 16 &&
      boundedSticker(data, pose.w, pose.h, project, k, patch.rgb)
    if (k === 4 && (!valid || classify(patch.rgb) !== id)) return null
    observed.push(valid)
    glare.push(!!patch?.glare)
    rgb.push(valid ? patch.rgb : [0, 0, 0])
  }
  if (observed.filter(Boolean).length < 6) return null
  return { id, points, observed, rgb, glare, partial: observed.includes(false), projected: true }
}

export class ScanModel {
  reset() {
    this.pose = this.anchor = this.view = null
    this.last = this.pairedAt = null
    this.excluded = new Set()
  }
  constructor() {
    this.reset()
  }

  get rejected() {
    return this.excluded.size
  }

  observe(faces, classify, now, data) {
    this.excluded.clear()
    const { width, height } = faces
    // Pre-measured face readings have no camera intrinsics.
    if (!width || !height) return faces
    if (
      this.pose &&
      (this.pose.w !== width ||
        this.pose.h !== height ||
        now <= this.last ||
        now - this.last > 150 ||
        now - this.pairedAt > 400)
    )
      this.reset()
    this.view = null
    const known = faces
      .filter((f) => f.observed[4] && !f.glare[4])
      .map((f) => ({ ...f, id: classify(f.rgb[4]) }))
      .filter((f) => f.id >= 0)
    const unique = known.filter((f) => !known.some((other) => other !== f && other.id === f.id))
    for (const face of known) this.excluded.add(face.points)
    const pose = locate(unique, classify, width, height, this.pose, true)
    let conflict
    if (pose) {
      const registered = unique.map((f) => register(pose, f)).filter(Boolean)
      const paired = registered.length >= 2 && pose.count === 2
      // A single remaining plane can only continue the same body for a
      // short interval. An isolated grid may be shifted by a complete row.
      const continues =
        pose.count === 1 &&
        this.pose &&
        registered.length === 1 &&
        angularDistance(this.pose, pose) < 22 &&
        Math.abs(pose.s / this.pose.s - 1) < 0.17 &&
        Math.hypot(pose.x - this.pose.x, pose.y - this.pose.y) < pose.s * 0.82
      if (continues && !agrees(this.anchor, registered[0])) conflict = registered[0].face
      else if (paired || continues) {
        this.pose = pose
        this.last = now
        this.view = { ...this.pose, provisional: !paired }
        if (paired) {
          this.pairedAt = now
          this.anchor = new Map(registered.map((r) => [r.face.id, measured(r)]))
        }
        const readings = registered.map(({ face, turn }) => ({ ...face, turn }))
        for (const face of readings) this.excluded.delete(face.points)
        if (data && faces.blobs?.length && paired && readings.length < 3 && pose.error < 0.075) {
          for (const id of normals.keys()) {
            if (readings.some((r) => r.id === id)) continue
            const extra = adjacent(this.pose, id, faces, data, classify)
            if (extra) {
              readings.push({ ...extra, turn: 0 })
              break
            }
          }
        }
        return readings.map((r) => ({
          ...r,
          neighbors: (paired ? readings.map((other) => other.id) : [...this.anchor.keys()])
            .filter((id) => id !== r.id)
            .map((id) => FACES[id]),
        }))
      }
    }

    // A single, nearly square-on face can stand alone. A foreshortened
    // grid can instead span a folded edge. Repeating the same ambiguous
    // pixels for longer supplies no additional depth information.
    const standalone = unique.filter((f) => {
      if (f === conflict) return false
      const plane = singlePlane(f, f.id, width, height)
      return plane && surfaceFacing(plane, normals[f.id]) >= 0.8
    })
    for (const face of standalone) this.excluded.delete(face.points)
    return standalone
  }
}
