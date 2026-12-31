// Fixed probe positions for the resting cube and every partly turned outer
// layer. Projection turns them into per-sticker, per-color evidence that does
// not depend on the cube state, so thousands of states can share the work.
import { FACES } from '../../cube.js'
import { cross, normals, stickers } from '../../geometry.js'
import { dot } from '../../tracking/pose.js'

const FACING = 0.16
export const STEP = 10
export const BINS = 90 / STEP
// Six outer layers, then three slices that move both outer layers together.
const OUTER = 1 + 6 * 2 * (BINS - 1)
export const SLOTS = 1 + 9 * 2 * (BINS - 1)
const offsets = [
  [0, 0],
  [-0.3, -0.3],
  [0.3, -0.3],
  [-0.3, 0.3],
  [0.3, 0.3],
  [-0.37, 0],
  [0.37, 0],
  [0, -0.37],
  [0, 0.37],
]
export const PROBES = offsets.length

/** Slot zero is a resting cube. Others name a face, a direction and an angle. */
export const slotOf = (face, prime, bin) => 1 + (face * 2 + prime) * (BINS - 1) + bin - 1
export const slotInfo = Array.from({ length: SLOTS }, (_, slot) => {
  if (!slot) return { face: -1, prime: 0, bin: 0 }
  const k = slot - 1
  const turn = Math.floor(k / (BINS - 1))
  return { face: turn >> 1, prime: turn & 1, bin: (k % (BINS - 1)) + 1 }
})
export const quarter = (face, prime) => FACES[face] + (prime ? "'" : '')
// A slice is two ordinary layer slots at the same spatial angle.
const pairs = slotInfo.map(({ face, prime, bin }) =>
  face < 6 ? null : [slotOf(face - 6, prime, bin), slotOf(face - 3, 1 - prime, bin)],
)

// Points along the border of a sticker, shared with its neighbors.
const border = [-0.5, 0.5].flatMap((e) =>
  [-0.28, 0, 0.28].flatMap((t) => [
    [e, t],
    [t, e],
  ]),
)
export const EDGES = border.length
const PATCH = PROBES + EDGES
export function edgeProbes(sticker, reach) {
  return border.map(([a, b]) => {
    const scale = reach / 0.5
    const u = Math.abs(a) === 0.5 ? a * scale : a
    const v = Math.abs(b) === 0.5 ? b * scale : b
    return sticker.center.map((c, j) => c + u * sticker.right[j] + v * sticker.down[j])
  })
}
const edges = new Float32Array(54 * EDGES * 3)
stickers.forEach((s, i) => edgeProbes(s, 0.5).forEach((v, k) => edges.set(v, (i * EDGES + k) * 3)))

const rest = new Float32Array(54 * PROBES * 3)
stickers.forEach((s, i) =>
  offsets.forEach(([a, b], k) =>
    s.center.forEach((v, j) => (rest[(i * PROBES + k) * 3 + j] = v + a * s.right[j] + b * s.down[j])),
  ),
)
/** Interior sample positions of each sticker on a resting cube. */
export const probes = stickers.map((_, i) =>
  offsets.map((_, k) => [...rest.subarray((i * PROBES + k) * 3, (i * PROBES + k) * 3 + 3)]),
)
export const members = normals.map((n) => stickers.flatMap((s, i) => (dot(s.center, n) > 0.5 ? [i] : [])))
const inLayer = normals.map((n) => stickers.map((s) => dot(s.center, n) > 0.5))

export function layerAngle(face, prime, degrees) {
  const axis = normals[face]
  const angle = ((prime ? -1 : 1) * degrees * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const rotate = (v) => {
    const c = cross(v, axis)
    const z = dot(v, axis)
    return v.map((n, i) => cos * n + sin * c[i] + (1 - cos) * axis[i] * z)
  }
  const list = members[face]
  const points = new Float32Array(list.length * PROBES * 3)
  const rims = new Float32Array(list.length * EDGES * 3)
  const facing = new Float32Array(list.length * 3)
  list.forEach((i, m) => {
    facing.set(rotate(stickers[i].normal), m * 3)
    for (let k = 0; k < PROBES; k++) {
      const at = (i * PROBES + k) * 3
      points.set(rotate([rest[at], rest[at + 1], rest[at + 2]]), (m * PROBES + k) * 3)
    }
    for (let k = 0; k < EDGES; k++) {
      const at = (i * EDGES + k) * 3
      rims.set(rotate([edges[at], edges[at + 1], edges[at + 2]]), (m * EDGES + k) * 3)
    }
  })
  const k = axis.findIndex((v) => v)
  return {
    face,
    list,
    points,
    rims,
    facing,
    k,
    a: (k + 1) % 3,
    b: (k + 2) % 3,
    sign: axis[k],
    cos,
    sin: sin * axis[k],
  }
}
const turning = slotInfo.map(({ face, prime, bin }, slot) =>
  slot && face < 6 ? layerAngle(face, prime, bin * STEP) : null,
)
const restNormals = Float32Array.from(stickers.flatMap((s) => s.normal))

export function visibleStickers(p) {
  const scale = p.s / p.f
  const eye = eyeOf(p)
  return stickers.filter((s) => dot(s.normal, eye) * scale >= FACING + 1.5 * scale)
}

function eyeOf(p) {
  const ox = p.x - p.w / 2
  const oy = p.y - p.h / 2
  return p.z.map((v, i) => (v * p.f - ox * p.r[i] - oy * p.d[i]) / p.s)
}

// Soft evidence for one sticker. A covered or misread sticker costs a bounded
// amount however many of its probes disagree.
const COVER = 0.2
const SHARP = 1.3
const curve = new Float32Array(1024)
for (let i = 0; i < 1024; i++) {
  const mean = -4 + (9 * i) / 1023
  curve[i] = Math.log((1 - COVER) * Math.exp(SHARP * mean) + COVER)
}
export const soften = (mean) => curve[Math.max(0, Math.min(1023, ((mean + 4) * 1023) / 9)) | 0]

const HIDDEN_EDGE = 0.3
const edgeCurve = new Float32Array(512)
for (let i = 0; i < 512; i++) {
  const mean = -2.5 + (5 * i) / 511
  edgeCurve[i] = Math.log((1 - HIDDEN_EDGE) * Math.exp(3 * mean) + HIDDEN_EDGE)
}

// Average seam evidence around one sticker. It is the same for every state.
function rim(p, view, points, at) {
  const { grooves, seams } = view
  if (!seams) return 0
  const { w, h, f, s, r, d, z } = p
  const ox = p.x - w / 2
  const oy = p.y - h / 2
  let sum = 0
  for (let k = 0; k < EDGES; k++, at += 3) {
    const a = points[at]
    const b = points[at + 1]
    const c = points[at + 2]
    const m = f / (f - s * (z[0] * a + z[1] * b + z[2] * c))
    const u = (w / 2 + (ox + s * (r[0] * a + r[1] * b + r[2] * c)) * m) | 0
    const v = (h / 2 + (oy + s * (d[0] * a + d[1] * b + d[2] * c)) * m) | 0
    if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) continue
    sum += seams[grooves[v * w + u]]
  }
  return edgeCurve[Math.max(0, Math.min(511, ((sum / EDGES + 2.5) * 511) / 5)) | 0]
}

const sums = new Float32Array(6)
// Project PROBES points and average the color evidence of the visible ones.
function gather(p, view, points, at, cut, moving, eye, out, slot) {
  const { cells, table } = view
  const { w, h, f, s, r, d, z } = p
  const ox = p.x - w / 2
  const oy = p.y - h / 2
  sums.fill(0)
  let seen = 0
  for (let k = 0; k < PROBES; k++, at += 3) {
    const a = points[at]
    const b = points[at + 1]
    const c = points[at + 2]
    if (cut) {
      // Skip points behind the neighboring slab along this line of sight.
      const height = cut.k === 0 ? a : cut.k === 1 ? b : c
      const t = (cut.sign * 0.5 - height) / (eye[cut.k] - height)
      if (t > 0 && t < 1) {
        const pa = cut.a === 0 ? a : cut.a === 1 ? b : c
        const pb = cut.b === 0 ? a : cut.b === 1 ? b : c
        const u = (1 - t) * pa + t * eye[cut.a]
        const v = (1 - t) * pb + t * eye[cut.b]
        const x = moving ? u : u * cut.cos - v * cut.sin
        const y = moving ? v : v * cut.cos + u * cut.sin
        if (Math.abs(x) < 1.5 && Math.abs(y) < 1.5) continue
      }
    }
    const m = f / (f - s * (z[0] * a + z[1] * b + z[2] * c))
    const u = (w / 2 + (ox + s * (r[0] * a + r[1] * b + r[2] * c)) * m) | 0
    const v = (h / 2 + (oy + s * (d[0] * a + d[1] * b + d[2] * c)) * m) | 0
    seen++
    if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) continue
    const cell = 6 * cells[v * w + u]
    for (let i = 0; i < 6; i++) sums[i] += table[cell + i]
  }
  if (seen < 5) {
    for (let i = 0; i < 6; i++) out[slot + i] = 0
    return false
  }
  // A strip half hidden by the other slab carries proportionally less.
  const share = seen === PROBES ? 1 : seen / PROBES
  for (let i = 0; i < 6; i++) out[slot + i] = share * soften(sums[i] / seen)
  return true
}

/** Evidence tables for a resting cube and all partly turned layers. */
export class Evidence {
  constructor() {
    this.rest = new Float32Array(54 * 6)
    this.shown = new Uint8Array(54)
    this.edges = new Float32Array(54)
    this.seams = new Float32Array(SLOTS)
    this.restList = []
    this.layers = turning.map((t) =>
      t ? { scores: new Float32Array(21 * 6), list: new Int16Array(21), n: 0 } : null,
    )
  }

  measure(p, view) {
    const eye = eyeOf(p)
    const [ex, ey, ez] = eye.map((v) => (v * p.s) / p.f)
    const limit = FACING + (1.5 * p.s) / p.f
    this.restList.length = 0
    let base = 0
    for (let i = 0; i < 54; i++) {
      const j = 3 * i
      const visible = restNormals[j] * ex + restNormals[j + 1] * ey + restNormals[j + 2] * ez >= limit
      this.shown[i] = visible ? 1 : 0
      if (!visible) continue
      gather(p, view, rest, i * PROBES * 3, null, false, eye, this.rest, 6 * i)
      this.edges[i] = rim(p, view, edges, i * EDGES * 3)
      base += this.edges[i]
      this.restList.push(i)
    }
    this.seams[0] = base
    for (let slot = 1; slot < OUTER; slot++) {
      const t = turning[slot]
      const layer = this.layers[slot]
      layer.n = 0
      let sum = base
      for (const i of t.list) if (this.shown[i]) sum -= this.edges[i]
      for (let m = 0; m < t.list.length; m++) {
        const j = 3 * m
        if (t.facing[j] * ex + t.facing[j + 1] * ey + t.facing[j + 2] * ez < limit) continue
        if (!gather(p, view, t.points, m * PROBES * 3, t, true, eye, layer.scores, 6 * layer.n)) continue
        layer.list[layer.n++] = t.list[m]
        sum += rim(p, view, t.rims, m * EDGES * 3)
      }
      this.seams[slot] = sum
    }
  }

  // Score one state in every slot the search still needs.
  score(state, wanted, out) {
    let total = 0
    const { rest: table, restList } = this
    for (let j = 0; j < restList.length; j++) {
      const i = restList[j]
      total += table[6 * i + state[i]]
    }
    out[0] = total + this.seams[0]
    for (let face = 0; face < 6; face++) {
      const first = 1 + face * 2 * (BINS - 1)
      const last = first + 2 * (BINS - 1)
      let fixed = NaN
      for (let slot = first; slot < last; slot++) {
        const slice =
          OUTER +
          (face % 3) * 2 * (BINS - 1) +
          (face < 3 ? slot - first : (slot - first + BINS - 1) % (2 * (BINS - 1)))
        if (!(wanted[slot] > -Infinity) && !(wanted[slice] > -Infinity)) continue
        if (Number.isNaN(fixed)) {
          fixed = total
          for (const i of members[face]) if (this.shown[i]) fixed -= table[6 * i + state[i]]
        }
        const { scores, list, n } = this.layers[slot]
        let sum = fixed
        for (let m = 0; m < n; m++) sum += scores[6 * m + state[list[m]]]
        out[slot] = sum + this.seams[slot]
      }
    }
    // The two layers share no stickers, so their changes simply add up.
    for (let slot = OUTER; slot < SLOTS; slot++)
      if (wanted[slot] > -Infinity) out[slot] = out[pairs[slot][0]] + out[pairs[slot][1]] - out[0]
  }
}

// Everything a slot shows, in one flat list: the unturned stickers first and
// then those of the turning layers.
const scenes = slotInfo.map((_, slot) => {
  const turned = (pairs[slot] ?? [slot]).map((k) => turning[k]).filter(Boolean)
  const patches = []
  for (let i = 0; i < 54; i++)
    if (!turned.some((t) => inLayer[t.face][i]))
      patches.push([
        i,
        restNormals.subarray(3 * i),
        rest.subarray(i * PROBES * 3),
        edges.subarray(i * EDGES * 3),
      ])
  for (const t of turned)
    t.list.forEach((i, m) =>
      patches.push([
        i,
        t.facing.subarray(3 * m),
        t.points.subarray(m * PROBES * 3),
        t.rims.subarray(m * EDGES * 3),
      ]),
    )
  const ids = Uint8Array.from(patches, ([i]) => i)
  const facing = new Float32Array(patches.length * 3)
  const points = new Float32Array(patches.length * PATCH * 3)
  patches.forEach(([, normal, inner, outer], n) => {
    facing.set(normal.subarray(0, 3), n * 3)
    points.set(inner.subarray(0, PROBES * 3), n * PATCH * 3)
    points.set(outer.subarray(0, EDGES * 3), (n * PATCH + PROBES) * 3)
  })
  return { ids, facing, points }
})

/** Evidence for one state in one slot, used while fitting the camera. */
export function fitScore(p, view, state, slot) {
  const { ids, facing, points } = scenes[slot]
  const { cells, table, grooves, seams } = view
  const { w, h, f, s } = p
  const [r0, r1, r2] = p.r
  const [d0, d1, d2] = p.d
  const [z0, z1, z2] = p.z
  const cx = w / 2
  const cy = h / 2
  const ox = p.x - cx
  const oy = p.y - cy
  const scale = s / f
  const ex = ((z0 * f - ox * r0 - oy * d0) / s) * scale
  const ey = ((z1 * f - ox * r1 - oy * d1) / s) * scale
  const ez = ((z2 * f - ox * r2 - oy * d2) / s) * scale
  const limit = FACING + 1.5 * scale
  let total = 0
  for (let n = 0; n < ids.length; n++) {
    const j = 3 * n
    if (facing[j] * ex + facing[j + 1] * ey + facing[j + 2] * ez < limit) continue
    const color = state[ids[n]]
    let at = n * PATCH * 3
    let sum = 0
    let k = 0
    for (; k < PROBES; k++, at += 3) {
      const a = points[at]
      const b = points[at + 1]
      const c = points[at + 2]
      const m = f / (f - s * (z0 * a + z1 * b + z2 * c))
      const u = (cx + (ox + s * (r0 * a + r1 * b + r2 * c)) * m) | 0
      const v = (cy + (oy + s * (d0 * a + d1 * b + d2 * c)) * m) | 0
      if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) continue
      sum += table[6 * cells[v * w + u] + color]
    }
    total += soften(sum / PROBES)
    if (!seams) continue
    sum = 0
    for (; k < PATCH; k++, at += 3) {
      const a = points[at]
      const b = points[at + 1]
      const c = points[at + 2]
      const m = f / (f - s * (z0 * a + z1 * b + z2 * c))
      const u = (cx + (ox + s * (r0 * a + r1 * b + r2 * c)) * m) | 0
      const v = (cy + (oy + s * (d0 * a + d1 * b + d2 * c)) * m) | 0
      if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) continue
      sum += seams[grooves[v * w + u]]
    }
    total += edgeCurve[Math.max(0, Math.min(511, ((sum / EDGES + 2.5) * 511) / 5)) | 0]
  }
  return total
}
