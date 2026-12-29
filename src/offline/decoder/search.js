// Beam search over legal cube states for a whole recording. Each hypothesis
// carries a state, an optional partly turned layer and a camera. It never has
// to declare itself lost. Weak frames simply leave the ranking unchanged.
import { FACES, turn } from '../../cube.js'
import { align, apart, predict, spin } from './camera.js'
import { angularDistance } from '../../tracking/pose.js'
import { BINS, Evidence, SLOTS, STEP, fitMemo, fitScore, quarter, slotInfo, slotOf } from './project.js'
import { layers } from './turns.js'

export const defaults = {
  states: 2500,
  width: 90,
  cameras: 48,
  start: -5.2,
  repeat: -1.6,
  undo: -9,
  stall: -0.5,
  settle: 90,
  rounds: 8,
  keep: 4,
  regrips: 6,
  cut: 25,
  abort: 80,
  slice: -6,
  alike: 4,
  spins: [7, 14],
  slack: 0.12,
  area: 2,
  follow: 20000,
  stiff: 2500,
  prune: 40,
  glide: true,
}

const ALPHABET = Uint8Array.from({ length: 128 }, (_, i) =>
  Math.max(0, FACES.indexOf(String.fromCharCode(i))),
)
const encode = (state) => Uint8Array.from(state, (c) => ALPHABET[c.charCodeAt(0)])

// Axis sequences reaching the 23 other orientations of a cube.
const GRIPS = []
{
  const known = new Set()
  const unit = { r: [1, 0, 0], d: [0, 1, 0], z: [0, 0, 1] }
  const key = (p) =>
    [p.r, p.d]
      .flat()
      .map(Math.round)
      .map((v) => v + 0)
      .join()
  let edge = [{ p: unit, path: [] }]
  known.add(key(unit))
  while (edge.length) {
    const next = []
    for (const { p, path } of edge)
      for (let axis = 0; axis < 3; axis++) {
        const q = spin(p, axis, 90)
        if (known.has(key(q))) continue
        known.add(key(q))
        GRIPS.push([...path, axis])
        next.push({ p: q, path: [...path, axis] })
      }
    edge = next
  }
}

// During a slice turn the outer layers can look still while the core spins, up
// to 40 degrees between two pictures. The camera follows the core.
const AXES = [1, 0, 2]
const glide = (camera, face, prime, bins) => spin(camera, AXES[face - 6], (prime ? 1 : -1) * bins * STEP)
const FIRST_SLICE = slotOf(6, 0, 1)
const SLICES = [6, 7, 8].flatMap((face) => [0, 1].map((prime) => ({ face, prime })))

class Pool {
  constructor() {
    this.free = []
  }
  take(id) {
    const row = this.free.pop() ?? {
      value: new Float32Array(SLOTS),
      node: new Int32Array(SLOTS),
      camera: new Int16Array(SLOTS),
    }
    row.id = id
    row.value.fill(-Infinity)
    row.best = -Infinity
    return row
  }
  give(rows) {
    this.free.push(...rows)
  }
}

export class Search {
  constructor(initialState, camera, atMs, options = {}) {
    this.options = { ...defaults, ...options }
    this.states = []
    this.ids = new Map()
    this.children = []
    // Move history as a tree. Node zero is the scanned start.
    this.nodes = [{ parent: -1, face: -1, prime: 0, from: atMs, to: atMs, depth: 0, id: 0 }]
    this.pool = new Pool()
    this.evidence = new Evidence(this.options.cameras)
    this.cameras = [{ camera, parent: -1, before: null }]
    this.frames = []
    this.size = camera.s
    this.at = atMs
    const row = this.pool.take(this.intern(initialState))
    row.value[0] = 0
    row.node[0] = 0
    row.camera[0] = 0
    row.best = 0
    this.rows = [row]
  }

  intern(text) {
    let id = this.ids.get(text)
    if (id === undefined) {
      id = this.states.length
      this.ids.set(text, id)
      this.states.push({ text, cells: encode(text) })
      this.children.push(new Int32Array(18).fill(-1))
    }
    return id
  }

  child(id, face, prime) {
    const list = this.children[id]
    const k = face * 2 + prime
    if (list[k] < 0) {
      const after = layers(face, prime).reduce(
        (t, l) => turn(t, quarter(l.face, l.q === 3)),
        this.states[id].text,
      )
      list[k] = this.intern(after)
    }
    return list[k]
  }

  // Seeds are the strongest distinct explanations. Each one fits its own
  // camera, so a turning layer cannot drag the camera of a resting rival.
  seeds() {
    const picks = new Map()
    for (const row of this.rows) {
      for (let slot = 0; slot < SLOTS; slot++) {
        const value = row.value[slot]
        if (value < this.top - this.options.width * 0.75) continue
        const info = slotInfo[slot]
        const key = row.camera[slot] * 64 + (slot ? 1 + info.face * 2 + info.prime : 0)
        const known = picks.get(key)
        if (!known || value > known.value)
          picks.set(key, { value, id: row.id, slot, camera: row.camera[slot] })
      }
    }
    return [...picks.values()].sort((a, b) => b.value - a.value)
  }

  // A real cube keeps its size. Without this a cube shrunk onto one good pixel
  // would explain every picture.
  sizeCost(camera) {
    const off = Math.max(0, Math.abs(Math.log(camera.s / this.size)) - this.options.slack)
    return this.options.stiff * off * off
  }

  // Evidence is averaged per sticker, so a smaller cube must also explain less.
  // Otherwise shrinking inside the real one would cost nothing.
  area(camera) {
    return Math.max(0.3, Math.min(1.6, camera.s / this.size)) ** this.options.area
  }

  fit(view, dt, extra) {
    const { cameras: limit, rounds } = this.options
    // The diagnostic runner can isolate the two effects of glide.
    const proposals = this.options.glideProposals ?? this.options.glide
    const found = []
    let peak = -Infinity
    const add = (camera, raw, parent, before) => {
      const score = raw * this.area(camera) - this.sizeCost(camera)
      for (const other of found) {
        const e = apart(camera, other.camera)
        if (e.angle < 1.6 && e.shift < 0.06 && e.zoom < 0.02) {
          if (score > other.score) Object.assign(other, { camera, score, parent, before })
          return
        }
      }
      found.push({ camera, score, parent, before })
    }
    // Try a few angles at the predicted camera before fitting it.
    // Regrips spin the cube about its own axes much faster than it drifts.
    // Seeds that share a camera share these, and most of what they show.
    const plans = []
    const plan = (source) => {
      const starts = [source.camera]
      if (source.before)
        starts.push(predict(source.camera, source.before, 0.8), predict(source.camera, source.before, 1.3))
      for (const angle of this.options.spins)
        for (let axis = 0; axis < 3; axis++)
          for (const base of starts.slice(0, 2))
            starts.push(spin(base, axis, angle), spin(base, axis, -angle))
      return starts.map((start) => ({ start, memo: fitMemo() }))
    }
    for (const seed of this.seeds().slice(0, limit + 3)) {
      const source = this.cameras[seed.camera]
      const cells = this.states[seed.id].cells
      const { face, prime, bin } = slotInfo[seed.slot]
      const ranked = []
      for (const { start, memo } of (plans[seed.camera] ??= plan(source))) {
        const options = [seed.slot]
        if (seed.slot)
          for (let k = 1; k <= 3 && bin + k < BINS; k++) options.push(slotOf(face, prime, bin + k))
        let pick = null
        for (const slot of options) {
          const score = fitScore(start, view, cells, slot, memo)
          if (!pick || score > pick.score) pick = { start, slot, score }
        }
        ranked.push(pick)
      }
      if (proposals && (!seed.slot || face > 5))
        for (const { face: f, prime: p } of seed.slot ? [{ face, prime }] : SLICES)
          for (let n = 1; n <= 4 && bin + n <= BINS; n++) {
            const done = bin + n === BINS
            const slot = done ? 0 : slotOf(f, p, bin + n)
            const shown = done ? this.states[this.child(seed.id, f, p)].cells : cells
            const start = glide(source.camera, f, p, n)
            ranked.push({ start, slot, shown, score: fitScore(start, view, shown, slot) })
          }
      ranked.sort((a, b) => b.score - a.score)
      const lead = (seed.value - this.top) * 0.5
      for (const { start, slot, score, shown = cells } of ranked.slice(0, this.options.keep)) {
        if (score < ranked[0].score - this.options.cut) break
        // Give up early on a fit that is far behind the others.
        const floor = peak - lead - this.options.abort
        const result = align(start, view, shown, slot, { rounds, floor })
        peak = Math.max(peak, result.score + lead)
        add(result.camera, result.score + (seed.value - this.top) * 0.5, seed.camera, source.camera)
      }
    }
    // A missed whole-cube rotation leaves the outline in place but shows other
    // faces, so also test the quarter-turn regrips of the best cameras.
    for (const seed of this.seeds()
      .filter((s) => !s.slot)
      .slice(0, this.options.regrips)) {
      const source = this.cameras[seed.camera]
      const cells = this.states[seed.id].cells
      const turned = GRIPS.map((grip) => {
        const start = grip.reduce((p, axis) => spin(p, axis, 90), source.camera)
        return { start, score: fitScore(start, view, cells, 0) }
      }).sort((a, b) => b.score - a.score)
      for (const { start } of turned.slice(0, 2)) {
        const result = align(start, view, cells, 0, { rounds })
        add(result.camera, result.score + (seed.value - this.top) * 0.5, seed.camera, null)
      }
    }
    for (const camera of extra) {
      for (const seed of this.seeds().slice(0, 2)) {
        const result = align(camera, view, this.states[seed.id].cells, 0, { rounds: 3, first: 0.5 })
        add(result.camera, result.score + (seed.value - this.top) * 0.5, -1, null)
      }
    }
    found.sort((a, b) => b.score - a.score)
    // Rival explanations often need very different cameras. Limit look-alikes so
    // the leader cannot crowd them out.
    const kept = []
    const spare = []
    for (const one of found) {
      const alike = kept.filter((k) => angularDistance(k.camera, one.camera) < 12).length
      ;(alike < this.options.alike ? kept : spare).push(one)
      if (kept.length >= limit) return kept
    }
    return kept.concat(spare.slice(0, limit - kept.length))
  }

  /** Advance to one picture. The view holds its color cells and table. */
  step(view, atMs, extra = []) {
    this.measurePhase?.('fit')
    const dt = Math.max(1, atMs - this.at)
    this.top = Math.max(...this.rows.map((r) => r.best))
    const cameras = this.fit(view, dt, extra)
    this.measurePhase?.('prepare')
    // A cover allows more motion, but doesn't add evidence to the first
    // frame back. Weight it from the last picture, including held ones.
    // Motion still uses the full time since the last search step.
    const observed = Math.max(1, atMs - (this.heldUntil ?? this.at))
    this.heldUntil = null
    const weight = Math.min(1, observed / this.options.settle)

    // Camera motion between consecutive pictures, robust to a sudden regrip.
    const relax = Math.sqrt(Math.min(4, dt / 16.7))
    const travel = this.cameras.map((from) => {
      const origins = [from.camera]
      if (from.before) origins.push(predict(from.camera, from.before, 1))
      return Float64Array.from(cameras, ({ camera }) => {
        let c = Infinity
        for (const origin of origins) {
          const e = apart(camera, origin)
          const cost =
            (e.angle / (5 * relax)) ** 2 + (e.shift / (0.3 * relax)) ** 2 + (e.zoom / (0.05 * relax)) ** 2
          c = Math.min(c, cost)
        }
        return -Math.min(14, 0.5 * c)
      })
    })
    this.evidence.measure(
      cameras.map((c) => c.camera),
      view,
    )

    this.profile?.('expand')
    this.measurePhase?.('expand')
    const next = new Map()
    const { start, slice, repeat, undo, stall, width, states } = this.options
    const reachRow = (id) => {
      let row = next.get(id)
      if (!row) next.set(id, (row = this.pool.take(id)))
      return row
    }
    const push = (row, slot, value, node, camera) => {
      if (value > row.value[slot]) {
        row.value[slot] = value
        row.node[slot] = node
        row.camera[slot] = camera
      }
    }
    // At most a quarter turn in about 45 ms.
    const reach = Math.max(1, Math.min(BINS - 1, Math.ceil(dt / 5)))
    const floor = this.top - width
    const onset = Math.log(Math.min(1, dt / 16.7))
    for (const row of this.rows) {
      // Everything but a finished turn stays in the row of the same state.
      let own = null
      for (let slot = 0; slot < SLOTS; slot++) {
        const value = row.value[slot]
        if (value < floor) continue
        own ??= reachRow(row.id)
        const node = row.node[slot]
        const camera = row.camera[slot]
        if (!slot) {
          push(own, 0, value, node, camera)
          const last = this.nodes[node]
          for (let face = 0; face < 9; face++)
            for (let prime = 0; prime < 2; prime++) {
              let cost = start + onset + (face > 5 ? slice : 0)
              if (last.face === face) cost = last.prime === prime ? repeat : undo
              if (value + cost < floor) continue
              if (this.options.only && !this.options.only(last.depth, face, prime)) continue
              for (let bin = 1; bin <= Math.min(reach, BINS - 1); bin++)
                push(own, slotOf(face, prime, bin), value + cost - (bin > 3 ? 0.4 : 0), node, camera)
            }
          continue
        }
        const { face, prime, bin } = slotInfo[slot]
        push(own, slot, value + stall, node, camera)
        // A layer can spring back a little or return to where it started.
        if (bin > 1) push(own, slot - 1, value - 2.2, node, camera)
        else push(own, 0, value - 2.2, node, camera)
        let finished = -1
        for (let k = 1; k <= reach; k++) {
          const cost = k > 3 ? 0.4 * (k - 3) : 0
          if (bin + k < BINS) push(own, slot + k, value - cost, node, camera)
          else {
            if (finished < 0) finished = this.extend(node, face, prime, atMs)
            push(reachRow(this.child(row.id, face, prime)), 0, value - cost, finished, camera)
            break
          }
        }
      }
    }

    // Add this picture's evidence, choosing the best camera per hypothesis.
    this.profile?.('score', next.size, cameras.length)
    this.measurePhase?.('score', next.size, cameras.length)
    const relaxSlice = this.options.glideTravel ?? this.options.glide
    const count = cameras.length
    const sizes = Float64Array.from(cameras, (c) => this.sizeCost(c.camera))
    const areas = Float64Array.from(cameras, (c) => this.area(c.camera))
    const eased = relaxSlice ? travel.map((list) => list.map((v) => Math.max(v, -3))) : travel
    const { evidence } = this
    const { scores } = evidence
    let top = -Infinity
    const rows = [...next.values()]
    for (const row of rows) {
      const { value: values, camera: chosen } = row
      evidence.read(this.states[row.id].cells)
      let best = -Infinity
      for (let slot = 0; slot < SLOTS; slot++) {
        const before = values[slot]
        if (before === -Infinity) continue
        const at = evidence.score(slot)
        const moved = (slot >= FIRST_SLICE ? eased : travel)[chosen[slot]]
        // Compare with the value as the row stores it, in single precision.
        let held = -Infinity
        for (let k = 0; k < count; k++) {
          const value = before + moved[k] + weight * (scores[at + k] * areas[k] - sizes[k])
          if (value > held) {
            held = Math.fround(value)
            chosen[slot] = k
            if (value > best) best = value
          }
        }
        values[slot] = held
      }
      row.best = best
      if (best > top) top = best
    }
    this.profile?.('prune')
    this.measurePhase?.('prune')
    this.pool.give(this.rows)
    rows.sort((a, b) => b.best - a.best)
    let keep = rows.findIndex((r) => r.best < top - width)
    if (keep < 0) keep = rows.length
    if (keep > states) keep = states
    this.pool.give(rows.slice(keep))
    this.rows = rows.slice(0, keep)
    this.cameras = cameras
    this.top = top
    this.at = atMs
    this.record(atMs, cameras)
    const { camera } = this.frames.at(-1).leaders[0]
    if (this.frames.length % this.options.prune === 0) this.prune()
    this.size *= (cameras[camera].camera.s / this.size) ** Math.min(0.1, dt / this.options.follow)
    this.measurePhase?.('done', this.rows.length)
  }

  // A turn finishing at the same moment from the same history is one event.
  extend(parent, face, prime, atMs) {
    this.fresh ??= new Map()
    if (this.freshAt !== atMs) {
      this.fresh.clear()
      this.freshAt = atMs
    }
    const key = parent * 18 + face * 2 + prime
    let id = this.fresh.get(key)
    if (id === undefined) {
      id = this.nodes.length
      this.nodes.push({
        parent,
        face,
        prime,
        from: this.nodes[parent].to,
        to: atMs,
        depth: this.nodes[parent].depth + 1,
        id,
      })
      this.fresh.set(key, id)
    }
    return id
  }

  // Forget turns and states that no surviving explanation descends from. A long
  // solve would otherwise need gigabytes. This never changes a decision.
  prune() {
    const { nodes, states, children } = this
    const live = new Uint8Array(nodes.length)
    live[0] = 1
    const floor = this.top - this.options.width
    for (const row of this.rows)
      for (let slot = 0; slot < SLOTS; slot++) {
        if (row.value[slot] < floor) row.node[slot] = 0
        for (let n = row.node[slot]; !live[n]; n = nodes[n].parent) live[n] = 1
      }
    const used = new Uint8Array(states.length)
    for (const row of this.rows) used[row.id] = 1
    for (const frame of this.frames) {
      frame.leaders = frame.leaders.filter((l) => live[l.node])
      for (const l of frame.leaders) used[l.id] = 1
    }

    // Parents always come before their children, so one pass renumbers both.
    const index = new Int32Array(nodes.length)
    this.nodes = nodes.filter((node, i) => live[i])
    this.nodes.forEach((node, i) => {
      index[node.id] = i
      node.id = i
      if (i) node.parent = index[node.parent]
    })
    const place = new Int32Array(states.length).fill(-1)
    let count = 0
    for (let i = 0; i < used.length; i++) if (used[i]) place[i] = count++
    this.states = states.filter((state, i) => used[i])
    this.children = children.filter((list, i) => used[i])
    for (const list of this.children)
      for (let k = 0; k < list.length; k++) if (list[k] >= 0) list[k] = place[list[k]]
    this.ids = new Map(this.states.map(({ text }, i) => [text, i]))
    for (const row of this.rows) {
      row.id = place[row.id]
      for (let slot = 0; slot < SLOTS; slot++) row.node[slot] = index[row.node[slot]]
    }
    for (const { leaders } of this.frames)
      for (const l of leaders) {
        l.node = index[l.node]
        l.id = place[l.id]
      }
    this.fresh?.clear()
  }

  // Keep the leading histories of every picture to measure later how far
  // behind any alternative explanation was.
  record(atMs, cameras) {
    const leaders = []
    for (const row of this.rows) {
      let slot = 0
      for (let i = 1; i < SLOTS; i++) if (row.value[i] > row.value[slot]) slot = i
      leaders.push({ value: row.best, node: row.node[slot], slot, id: row.id, camera: row.camera[slot] })
      if (leaders.length >= 60) break
    }
    this.frames.push({ atMs, leaders, cameras: cameras.map(({ camera, parent }) => ({ camera, parent })) })
  }

  path(node) {
    const list = []
    for (let n = node; n > 0; n = this.nodes[n].parent) list.push(n)
    return list.reverse()
  }

  // How a path itself explained each picture. A rival may still rest on an
  // earlier turn of the same path, so its node must also be the current one.
  *along(path, index = 0) {
    const { nodes, frames } = this
    let k = -1
    for (; index < frames.length; index++) {
      const { atMs, leaders, cameras } = frames[index]
      while (k + 1 < path.length && nodes[path[k + 1]].to <= atMs) k++
      const node = k < 0 ? 0 : path[k]
      const leader = leaders.find((l) => l.node === node)
      if (leader) yield { atMs, leader, camera: cameras[leader.camera].camera }
    }
  }
}
