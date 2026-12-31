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

// The loops over points below run millions of times per second. `| 0` and
// Math.imul spare them the overflow checks. No result depends on that.

// Average seam evidence around one sticker. It is the same for every state.
function rim(p, view, points, at) {
  const { grooves, seams } = view
  if (!seams) return 0
  const { w, h, f, s } = p
  const [r0, r1, r2] = p.r
  const [d0, d1, d2] = p.d
  const [z0, z1, z2] = p.z
  const ox = p.x - w / 2
  const oy = p.y - h / 2
  let sum = 0
  for (let k = 0; k < EDGES; k++, at = (at + 3) | 0) {
    const a = points[at]
    const b = points[(at + 1) | 0]
    const c = points[(at + 2) | 0]
    const m = f / (f - s * (z0 * a + z1 * b + z2 * c))
    const u = (w / 2 + (ox + s * (r0 * a + r1 * b + r2 * c)) * m) | 0
    const v = (h / 2 + (oy + s * (d0 * a + d1 * b + d2 * c)) * m) | 0
    if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) continue
    sum += seams[grooves[(Math.imul(v, w) + u) | 0]]
  }
  return edgeCurve[Math.max(0, Math.min(511, ((sum / EDGES + 2.5) * 511) / 5)) | 0]
}

// Project PROBES points and average the color evidence of the visible ones.
function gather(p, view, points, at, cut, moving, eye, out, slot) {
  const { cells, table } = view
  const { w, h, f, s } = p
  const [r0, r1, r2] = p.r
  const [d0, d1, d2] = p.d
  const [z0, z1, z2] = p.z
  const ox = p.x - w / 2
  const oy = p.y - h / 2
  // Kept in single precision after every step, without an array.
  let s0 = 0
  let s1 = 0
  let s2 = 0
  let s3 = 0
  let s4 = 0
  let s5 = 0
  let seen = 0
  for (let k = 0; k < PROBES; k++, at = (at + 3) | 0) {
    const a = points[at]
    const b = points[(at + 1) | 0]
    const c = points[(at + 2) | 0]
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
    const m = f / (f - s * (z0 * a + z1 * b + z2 * c))
    const u = (w / 2 + (ox + s * (r0 * a + r1 * b + r2 * c)) * m) | 0
    const v = (h / 2 + (oy + s * (d0 * a + d1 * b + d2 * c)) * m) | 0
    seen++
    if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) continue
    const cell = 6 * cells[(Math.imul(v, w) + u) | 0]
    s0 = Math.fround(s0 + table[cell])
    s1 = Math.fround(s1 + table[cell + 1])
    s2 = Math.fround(s2 + table[cell + 2])
    s3 = Math.fround(s3 + table[cell + 3])
    s4 = Math.fround(s4 + table[cell + 4])
    s5 = Math.fround(s5 + table[cell + 5])
  }
  if (seen < 5) {
    for (let i = 0; i < 6; i++) out[slot + i] = 0
    return false
  }
  // A strip half hidden by the other slab carries proportionally less.
  const share = seen === PROBES ? 1 : seen / PROBES
  out[slot] = share * soften(s0 / seen)
  out[slot + 1] = share * soften(s1 / seen)
  out[slot + 2] = share * soften(s2 / seen)
  out[slot + 3] = share * soften(s3 / seen)
  out[slot + 4] = share * soften(s4 / seen)
  out[slot + 5] = share * soften(s5 / seen)
  return true
}

/**
 * Evidence tables for a resting cube and all partly turned layers, seen from
 * every camera of the beam. The cameras lie side by side in each table, so one
 * pass over a state's stickers adds up its score at all of them.
 */
export class Evidence {
  constructor(cameras) {
    this.cameras = cameras
    // Indexed by sticker, color and camera. Zero where a camera sees nothing.
    this.rest = new Float32Array(54 * 6 * cameras)
    this.shown = new Uint8Array(54)
    this.seams = new Float32Array(SLOTS * cameras)
    this.layers = turning.map((t) =>
      t ? { scores: new Float32Array(21 * 6 * cameras), shown: new Uint8Array(21) } : null,
    )
    this.edges = new Float32Array(54)
    this.patch = new Float32Array(6)
    this.total = new Float64Array(cameras)
    this.fixed = Array.from({ length: 6 }, () => new Float64Array(cameras))
    this.known = new Uint8Array(6)
    this.scores = new Float32Array(SLOTS * cameras)
    this.scored = new Uint8Array(SLOTS)
    this.sums = new Float64Array(cameras)
    this.found = new Int32Array(3)
  }

  /** Measure one picture from each of these cameras. */
  measure(cameras, view) {
    this.count = cameras.length
    this.rest.fill(0)
    this.shown.fill(0)
    for (const layer of this.layers) {
      layer?.scores.fill(0)
      layer?.shown.fill(0)
    }
    cameras.forEach((p, k) => this.look(p, k, view))
  }

  look(p, camera, view) {
    const { cameras, patch } = this
    const store = (scores, i) => {
      for (let c = 0; c < 6; c++) scores[(6 * i + c) * cameras + camera] = patch[c]
    }
    const eye = eyeOf(p)
    const [ex, ey, ez] = eye.map((v) => (v * p.s) / p.f)
    const limit = FACING + (1.5 * p.s) / p.f
    const visible = new Uint8Array(54)
    let base = 0
    for (let i = 0; i < 54; i++) {
      const j = 3 * i
      if (!(restNormals[j] * ex + restNormals[j + 1] * ey + restNormals[j + 2] * ez >= limit)) continue
      visible[i] = this.shown[i] = 1
      gather(p, view, rest, i * PROBES * 3, null, false, eye, patch, 0)
      store(this.rest, i)
      this.edges[i] = rim(p, view, edges, i * EDGES * 3)
      base += this.edges[i]
    }
    this.seams[camera] = base
    for (let slot = 1; slot < OUTER; slot++) {
      const t = turning[slot]
      const layer = this.layers[slot]
      let sum = base
      for (const i of t.list) if (visible[i]) sum -= this.edges[i]
      for (let m = 0; m < t.list.length; m++) {
        const j = 3 * m
        if (t.facing[j] * ex + t.facing[j + 1] * ey + t.facing[j + 2] * ez < limit) continue
        if (!gather(p, view, t.points, m * PROBES * 3, t, true, eye, patch, 0)) continue
        layer.shown[m] = 1
        store(layer.scores, m)
        sum += rim(p, view, t.rims, m * EDGES * 3)
      }
      this.seams[slot * cameras + camera] = sum
    }
  }

  /** Choose the state that `score` adds up. */
  read(state) {
    const { rest: table, shown, total, cameras, count } = this
    this.state = state
    this.known.fill(0)
    this.scored.fill(0)
    total.fill(0)
    for (let i = 0; i < 54; i++) {
      if (!shown[i]) continue
      const at = (6 * i + state[i]) * cameras
      for (let k = 0; k < count; k++) total[k] += table[at + k]
    }
    this.finish(0, total)
  }

  // The stickers outside one outer layer. All of its slots share them.
  outside(face) {
    const fixed = this.fixed[face]
    if (this.known[face]) return fixed
    const { rest: table, shown, state, cameras, count } = this
    this.known[face] = 1
    fixed.set(this.total)
    for (const i of members[face]) {
      if (!shown[i]) continue
      const at = (6 * i + state[i]) * cameras
      for (let k = 0; k < count; k++) fixed[k] -= table[at + k]
    }
    return fixed
  }

  finish(slot, sums) {
    const { seams, scores, count } = this
    const at = slot * this.cameras
    for (let k = 0; k < count; k++) scores[at + k] = sums[k] + seams[at + k]
    this.scored[slot] = 1
    return at
  }

  /** Score the state in one slot. Returns where `scores` holds its cameras. */
  score(slot) {
    const { scores, sums, found, cameras, count } = this
    if (this.scored[slot]) return slot * cameras
    if (slot >= OUTER) {
      // The two layers share no stickers, so their changes simply add up.
      const a = this.score(pairs[slot][0])
      const b = this.score(pairs[slot][1])
      const at = slot * cameras
      for (let k = 0; k < count; k++) scores[at + k] = scores[a + k] + scores[b + k] - scores[k]
      this.scored[slot] = 1
      return at
    }
    const { state } = this
    const { list } = turning[slot]
    const { scores: table, shown } = this.layers[slot]
    sums.set(this.outside(slotInfo[slot].face))
    // Three stickers at a time, in order, so that each sum rounds the same way.
    let n = 0
    for (let m = 0; m < list.length; m++)
      if (shown[m]) {
        found[n++] = (6 * m + state[list[m]]) * cameras
        if (n < 3) continue
        n = 0
        const [a, b, c] = found
        for (let k = 0; k < count; k++) sums[k] = sums[k] + table[a + k] + table[b + k] + table[c + k]
      }
    for (let j = 0; j < n; j++) for (let k = 0; k < count; k++) sums[k] += table[found[j] + k]
    return this.finish(slot, sums)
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
  const still = ids.length - turned.reduce((n, t) => n + t.list.length, 0)
  // The same single-precision values, widened once instead of at every use.
  const facing = new Float64Array(patches.length * 3)
  const points = new Float64Array(patches.length * PATCH * 3)
  patches.forEach(([, normal, inner, outer], n) => {
    facing.set(normal.subarray(0, 3), n * 3)
    points.set(inner.subarray(0, PROBES * 3), n * PATCH * 3)
    points.set(outer.subarray(0, EDGES * 3), (n * PATCH + PROBES) * 3)
  })
  return { ids, still, facing, points }
})

// No point of any scene lies farther than this from the center of the cube.
const REACH =
  1.001 *
  Math.sqrt(
    scenes.reduce((most, { points }) => {
      for (let i = 0; i < points.length; i += 3)
        most = Math.max(most, points[i] ** 2 + points[i + 1] ** 2 + points[i + 2] ** 2)
      return most
    }, 0),
  )

/** Room to keep what the unturned stickers score at one camera in one picture. */
export const fitMemo = () => new Float64Array(54 * 7).fill(NaN)

/** Evidence for one state in one slot, used while fitting the camera. */
export function fitScore(p, view, state, slot, memo = null) {
  const { ids, still, facing, points } = scenes[slot]
  const { w, h, f, s } = p
  const [r0, r1, r2] = p.r
  const [d0, d1, d2] = p.d
  const [z0, z1, z2] = p.z
  const cx = w / 2
  const cy = h / 2
  const ox = p.x - cx
  const oy = p.y - cy
  // Bound where any point can land. Without border checks the loops are much
  // faster. An axis is never longer than half of one plus its squared length.
  const size = (s * REACH) / 2
  const nearest = f - size * (1 + z0 * z0 + z1 * z1 + z2 * z2)
  const across = (Math.abs(ox) + size * (1 + r0 * r0 + r1 * r1 + r2 * r2)) * f
  const along = (Math.abs(oy) + size * (1 + d0 * d0 + d1 * d1 + d2 * d2)) * f
  const inside = s > 0 && nearest > 0 && across < (cx - 2) * nearest && along < (cy - 2) * nearest
  if (!inside) return borderScore(p, view, state, slot, memo)
  const { cells, table, grooves, seams } = view
  // A picture can be smaller than the camera's when the size changes in a clip.
  if (cells.length < w * h) return borderScore(p, view, state, slot, memo)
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
    const known = memo && n < still ? 7 * ids[n] : -1
    if (known >= 0 && memo[known + color] === memo[known + color]) {
      total += memo[known + color]
      if (seams) total += memo[known + 6]
      continue
    }
    let at = (n * PATCH * 3) | 0
    let sum = 0
    for (const end = (at + PROBES * 3) | 0; at < end; at = (at + 3) | 0) {
      const a = points[at]
      const b = points[(at + 1) | 0]
      const c = points[(at + 2) | 0]
      const m = f / (f - s * (z0 * a + z1 * b + z2 * c))
      const u = (cx + (ox + s * (r0 * a + r1 * b + r2 * c)) * m) | 0
      const v = (cy + (oy + s * (d0 * a + d1 * b + d2 * c)) * m) | 0
      sum += table[(6 * cells[(Math.imul(v, w) + u) | 0] + color) | 0]
    }
    const inner = soften(sum / PROBES)
    total += inner
    if (known >= 0) memo[known + color] = inner
    if (!seams) continue
    sum = 0
    for (const end = (at + EDGES * 3) | 0; at < end; at = (at + 3) | 0) {
      const a = points[at]
      const b = points[(at + 1) | 0]
      const c = points[(at + 2) | 0]
      const m = f / (f - s * (z0 * a + z1 * b + z2 * c))
      const u = (cx + (ox + s * (r0 * a + r1 * b + r2 * c)) * m) | 0
      const v = (cy + (oy + s * (d0 * a + d1 * b + d2 * c)) * m) | 0
      sum += seams[grooves[(Math.imul(v, w) + u) | 0]]
    }
    const outer = edgeCurve[Math.max(0, Math.min(511, ((sum / EDGES + 2.5) * 511) / 5)) | 0]
    total += outer
    if (known >= 0) memo[known + 6] = outer
  }
  return total
}

// The same for a camera that may show some points beyond the border.
function borderScore(p, view, state, slot, memo = null) {
  const { ids, still, facing, points } = scenes[slot]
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
    const known = memo && n < still ? 7 * ids[n] : -1
    if (known >= 0 && memo[known + color] === memo[known + color]) {
      total += memo[known + color]
      if (seams) total += memo[known + 6]
      continue
    }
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
    const inner = soften(sum / PROBES)
    total += inner
    if (known >= 0) memo[known + color] = inner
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
    const outer = edgeCurve[Math.max(0, Math.min(511, ((sum / EDGES + 2.5) * 511) / 5)) | 0]
    total += outer
    if (known >= 0) memo[known + 6] = outer
  }
  return total
}
