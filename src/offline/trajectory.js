// One active search spans at most one outer turn. Keep every signed path and
// every reachable angle until later motion and a measured endpoint separate
// them. A quarter-turn endpoint may still turn out to be part of a half turn.
import { FACES, turn } from '../cube.js'
import { normals, stickers } from '../geometry.js'
import { paths, clear, measure, rest, symbols } from '../tracking/evidence.js'
import { angularDistance, dot, follow, pixel, surfaceFacing } from '../tracking/pose.js'

const outer = paths.filter((path) => !path.veto)
const alternatives = paths.filter((path) => path.veto)
const initial = { cost: 0, step: 0, first: 0, second: 0 }

// Require independent lattice measurements at the detent, including
// non-center stickers on the moving layer. Colors can match too early.
export function aligned(camera, blobs, name, tolerance = 0.065) {
  const axis = normals[FACES.indexOf(name)]
  if (camera.count === 1 && camera.faceId === FACES.indexOf(name)) return false
  let seen = 0
  let hits = 0
  for (const [i, sticker] of stickers.entries()) {
    if (i % 9 === 4 || dot(sticker.center, axis) < 0.5 || surfaceFacing(camera, sticker.normal) < 0.14)
      continue
    seen++
    const [x, y] = pixel(camera, sticker.center)
    if (blobs.some(([u, v]) => (u - x) ** 2 + (v - y) ** 2 < (camera.s * tolerance) ** 2)) hits++
  }
  return hits >= 2 && hits >= 0.4 * seen
}

// While the moving layer is aligned, independently check the rest of
// the body. A single spinning grid cannot establish a new orientation.
export function bodyAligned(camera, blobs, name) {
  const axis = normals[FACES.indexOf(name)]
  const hits = new Set()
  const sides = new Set()
  for (const [i, sticker] of stickers.entries()) {
    if (i % 9 === 4 || dot(sticker.center, axis) > 0.5 || surfaceFacing(camera, sticker.normal) < 0.14)
      continue
    const [x, y] = pixel(camera, sticker.center)
    const point = blobs.find(([u, v]) => Math.hypot(u - x, v - y) < 0.085 * camera.s)
    if (!point || hits.has(point)) continue
    hits.add(point)
    sides.add(Math.floor(i / 9))
    if (hits.size >= 4 && sides.size >= 2) return true
  }
  return false
}

function pathScores(cost, path) {
  let best = null
  const scores = path.steps.map((probes, i) => {
    let value = cost(probes)
    if (value.error && value.error < 0.23) {
      for (const offset of path.offsets[i]) {
        const refined = cost(offset)
        if (refined.error < value.error) value = refined
      }
    }
    value.step = i + 1
    if (!best || value.error < best.error) best = value
    return value
  })
  return { path, scores, best }
}

// A partial grip may explain poor pixels on the rigid body. Before
// discounting them, let an independently supported moving strip veto
// that explanation, including a slice or wide turn.
export function suggestsMotion(camera, read, labels) {
  const score = measure(camera, read, labels)
  const base = score(rest).error
  if (base <= 0.015) return false
  return paths.some((path) =>
    pathScores(score, path).scores.some(
      ({ moving, slab, error }) => moving >= 8 && slab < 0.32 && error + 0.015 < base,
    ),
  )
}

function evaluate(camera, read, labels) {
  const cost = measure(camera, read, labels)
  const options = outer.map((path) => pathScores(cost, path))
  const leader = options.reduce((a, b) => (a.best.error <= b.best.error ? a : b))
  return { camera, options, leader, base: cost(rest, true), cost }
}

// A measured center stays on the axis even if its face spins. When the
// surrounding strips become too narrow for follow(), use its offset to
// propose translation only. A moving layer cannot steer the camera basis.
function centerOffset(previous, fit) {
  const point = stickers[9 * fit.faceId + 4].center
  const [x, y] = pixel(previous, point)
  const [u, v] = pixel(fit, point)
  const scale = 1 - (previous.s * dot(previous.z, point)) / previous.f
  if (Math.hypot(u - x, v - y) > previous.s * 0.5) return null
  return { ...previous, x: previous.x + (u - x) * scale, y: previous.y + (v - y) * scale }
}

// Fit using stationary sticker centers. A spinning face can supply an
// excellent isolated grid with axes unrelated to the rest of the body.
function scoreFrame({ fit, read, blobs }, previous, labels, layer) {
  const followed = follow(previous, blobs, layer)
  const paired = fit?.count >= 2 && angularDistance(previous, fit) < 22
  let result = evaluate(paired ? fit : followed, read, labels)
  if (paired && result.leader.best.error > 0.06) {
    const other = evaluate(followed, read, labels)
    if (other.leader.best.error + 0.015 < result.leader.best.error) result = other
  }
  if (
    layer &&
    fit?.count === 1 &&
    FACES[fit.faceId] === layer &&
    fit.error < 0.1 &&
    result.leader.best.error > 0.035
  ) {
    const translated = centerOffset(previous, fit)
    if (translated) {
      const other = evaluate(translated, read, labels)
      if (other.leader.best.error + 0.015 < result.leader.best.error) result = other
    }
  }
  if (result.leader.best.error > 0.05) {
    // A slow onset can drag a paired fit a few degrees before colors
    // change. Fit the stationary body for each possible first layer.
    // Score its own arc before paying for another full set of rivals.
    const candidates = layer ? [result.leader.path.name] : FACES
    for (const name of candidates) {
      if (name === layer) continue
      const fixed = follow(previous, blobs, name)
      if (fixed === previous) continue
      const cost = measure(fixed, read, labels)
      const improves = outer.some(
        (path) =>
          path.name === name && pathScores(cost, path).best.error + 0.015 < result.leader.best.error,
      )
      if (improves) result = evaluate(fixed, read, labels)
    }
  }
  return result
}

// A path needs two distinct intermediate samples, one near the middle
// of each 90-degree arc. Identical repeated views count at most once.
function witnessed(mask) {
  return !!(mask & (mask - 1)) && !!(mask & 0b11100)
}

function extend(previous, option, before, rival, minimum) {
  const next = []
  for (const { step, error, moving, slab } of option.scores) {
    if (error > minimum + 0.065 || error > 0.22 || moving < 8 || slab > 0.44) continue
    // Dynamic programming over 15-degree bins. Progress may stop or
    // advance by up to 60 degrees, never reverse or skip a whole arc.
    let parent = null
    for (const prior of previous) {
      if (step < prior.step || step > prior.step + 4) continue
      if (!parent || prior.cost < parent.cost) parent = prior
    }
    if (!parent) continue
    const branch = { ...parent, step, cost: parent.cost + error + 0.15 * slab }
    const second = step > 6
    const start = second ? option.scores[5].error : before
    const end = option.scores[second ? 11 : 5].error
    if (
      step % 6 &&
      step === option.best.step &&
      slab < 0.32 &&
      Math.min(rival, start, end) > error + 0.015
    ) {
      branch[second ? 'second' : 'first'] |= 1 << (step % 6)
    }
    if (step >= 6 && !witnessed(branch.first)) continue
    if (step === 12 && !witnessed(branch.second)) continue
    next.push(branch)
  }
  return next
}

function endpoint(observation, result, state, option, branch) {
  const { fit, read, blobs } = observation
  const { path } = option
  const { step } = branch
  if (step % 6 || !fit || angularDistance(result.camera, fit) > 8) return null
  const move = path.name + (step === 12 ? '2' : path.sign < 0 ? "'" : '')
  const after = turn(state, move)
  const match = measure(fit, read, symbols(after))(rest, true)
  if (!clear(match) && !match.supportedGrip) return null
  if (!aligned(fit, blobs, path.name)) return null
  const error = option.scores[step - 1].error
  // Even an apparently legal endpoint can coincide with another turn.
  for (const candidate of result.options) {
    for (const k of [6, 12]) {
      if (step === k && (candidate === option || (step === 12 && path.name === candidate.path.name)))
        continue
      if (candidate.scores[k - 1].error <= error + 0.024) return null
    }
  }
  return { state: after, camera: fit, move, cost: branch.cost }
}

export class Trajectory {
  constructor(state, camera, at) {
    this.state = state
    this.labels = symbols(state)
    this.anchor = this.camera = camera
    this.at = at
    this.branches = new Map(outer.map((path) => [path, [initial]]))
  }

  atDetent(move) {
    const step = move.endsWith('2') ? 12 : 6
    const sign = move.endsWith("'") ? -1 : 1
    for (const [path, branches] of this.branches)
      if (
        path.name === move[0] &&
        (step === 12 || path.sign === sign) &&
        branches.some((branch) => branch.step === step)
      )
        return true
    return false
  }

  observe(observation) {
    const result = scoreFrame(observation, this.camera, this.labels, this.layer)
    const { base, leader, options, cost, camera } = result
    const veto = Math.min(...alternatives.map((path) => pathScores(cost, path).best.error))
    const minimum = Math.min(veto, leader.best.error)
    if (veto < leader.best.error - 0.025 && veto < base.error - 0.018)
      return { issue: 'Possible slice, wide turn or rotation' }
    if (angularDistance(this.anchor, camera) > 40) return { issue: 'Rotation overlaps a possible turn' }
    this.camera = camera
    const next = new Map()
    const crossings = []
    let leading = Infinity
    for (const option of options) {
      const previous = this.branches.get(option.path)
      if (!previous) continue
      let rival = veto
      for (const other of options) {
        if (other.path.name !== option.path.name) rival = Math.min(rival, other.best.error)
        else if (other !== option) {
          for (const score of other.scores) {
            if (
              this.branches.get(other.path)?.some((b) => score.step >= b.step && score.step <= b.step + 4)
            )
              rival = Math.min(rival, score.error)
          }
        }
      }
      const branches = extend(previous, option, base.error, rival, minimum)
      if (!branches.length) continue
      next.set(option.path, branches)
      for (const branch of branches) {
        if (branch.cost < leading) {
          this.layer = option.path.name
          leading = branch.cost
        }
        const crossing = endpoint(observation, result, this.state, option, branch)
        if (crossing) crossings.push(crossing)
      }
    }
    this.branches = next
    this.error = leader.best.error
    this.distinct =
      this.error + 0.018 < base.error &&
      this.error + 0.018 < veto &&
      [...next.values()].some((states) => states.some((b) => b.first))
    if (!next.size) return { issue: 'Insufficient evidence for a unique turn' }
    crossings.sort((a, b) => a.cost - b.cost)
    const winner = crossings[0]
    if (!winner || winner.cost > leading + 0.035) return {}
    if (crossings.some((c) => c.move !== winner.move)) return {}
    return { crossing: winner }
  }
}
