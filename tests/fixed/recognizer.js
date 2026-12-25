import { FACES, project } from '../../src/cube.js'
import { GRID, ARC, templates } from './geometry.js'

// Starting, resuming and settling must meet the same resting quality bar.
const REST_ERROR_LIMIT = 0.09
const symbols = (state, pose) => [...project(state, pose)].map((f) => FACES.indexOf(f))

function mismatch({ points }, grid, view) {
  let wrong = 0
  for (let i = 0; i < points.length; i += 2) if (grid[points[i]] !== view[points[i + 1]]) wrong++
  return (2 * wrong) / points.length
}

function agreement(labels, view, shape) {
  return shape.endpoint.map((id, i) => labels[i] === view[id])
}

// Do not let one central color patch overrule a contradictory sticker.
function readable(labels, grid, view, shape) {
  const matches = agreement(labels, view, shape)
  const votes = new Float32Array(54)
  const p = shape.points
  for (let i = 0; i < p.length; i += 2) votes[p[i + 1]] += grid[p[i]] === view[p[i + 1]] ? 0.4 : -0.6
  return matches.map((ok, i) => ok && votes[shape.endpoint[i]] > 0)
}

export function alignment(observation, state, pose) {
  const view = symbols(state, pose)
  const { rest } = templates()
  const matches = readable(observation.labels, observation.grid, view, rest)
  return {
    matches,
    ok: matches.every(Boolean) && mismatch(rest, observation.grid, view) < REST_ERROR_LIMIT,
  }
}

// Each video frame votes for a discrete angle on each signed layer path,
// including rejected paths. No script input, search for a scramble, or move
// inference from a static state difference. Uncertainty is sticky until reset.
export class Recognizer {
  constructor(state, pose) {
    this.rebase(state, pose)
  }

  rebase(state, pose) {
    this.view = symbols(state, pose)
    this.pose = pose
    this.motion = null
    this.lost = null
  }

  gap(reason, at) {
    this.lost = { type: 'gap', reason, at: this.motion?.since ?? at }
    return this.lost
  }

  read({ grid, labels }, now) {
    if (this.lost) return this.lost
    const { rest, paths } = templates()
    const cost = (t) => mismatch(t, grid, this.view)
    const still = cost(rest)
    const same = readable(labels, grid, this.view, rest).every(Boolean)
    if (!this.motion && same && still < REST_ERROR_LIMIT) return null

    const options = paths
      .map((path) => {
        const scores = path.steps.map(cost)
        const error = Math.min(...scores)
        return { path, scores, error, step: scores.indexOf(error) + 1 }
      })
      .sort((a, b) => a.error - b.error)
    const top = options[0]
    if (top.error > 0.165 || (still > 0.125 && top.error > still - 0.016))
      return this.gap('Obstructed view or poor alignment', now)
    if (!this.motion) {
      if (top.error > still - 0.014) return this.gap('Sticker coverage lost', now)
      if (top.path.veto) return this.gap('Possible slice or wide turn', now)
      if (top.step > (ARC * 2) / 3) return this.gap('No clear onset of motion', now)
      this.motion = {
        since: now,
        path: top.path,
        progress: 0,
        arcs: [new Set(), new Set()],
        witness: [false, false],
        hold: null,
      }
    }
    const m = this.motion
    const candidate = options.find((o) => o.path === m.path)
    const { step, path, error, scores } = candidate
    if (
      now - m.since > 2200 ||
      error > top.error + 0.025 ||
      error > 0.165 ||
      step < m.progress - 1 ||
      step > m.progress + (ARC * 2) / 3 ||
      (same && still < 0.05)
    )
      return this.gap('Motion interrupted or ambiguous', now)

    const slab = cost(path.steps[step - 1].moving)
    if (!(slab < 0.45)) return this.gap('Moving strip obscured', now)
    m.progress = Math.max(step, m.progress)
    const arc = step > ARC ? 1 : 0
    const within = step - ARC * arc
    const rival = options.find((o) => o !== candidate)
    if (within !== ARC) {
      m.hold = null
      // A moving sample must beat the still image and the detents on
      // *both* sides of its arc. A half turn needs this in both arcs.
      const before = arc ? scores[ARC - 1] : still
      const after = scores[(arc + 1) * ARC - 1]
      if (slab < 0.3 && Math.min(before, after, rival.error) > error + 0.025) {
        m.arcs[arc].add(step)
        if (within >= ARC / 3 && within <= (ARC * 2) / 3) m.witness[arc] = true
      }
      return null
    }
    if (!m.witness[arc] || m.arcs[arc].size < 2 || (arc && (!m.witness[0] || m.arcs[0].size < 2)))
      return this.gap('Too little distinguishing motion', now)

    // Require a stable, fully readable, unambiguous three-face endpoint.
    const shape = path.steps[step - 1]
    if (error >= REST_ERROR_LIMIT || !readable(labels, grid, this.view, shape).every(Boolean)) {
      m.hold = null
      return null
    }
    if (
      options.some(
        (o) =>
          o !== candidate &&
          [ARC - 1, 2 * ARC - 1].some(
            (i) =>
              !(i === 2 * ARC - 1 && step === 2 * ARC && o.path.name === path.name) &&
              agreement(labels, this.view, o.path.steps[i]).every(Boolean),
          ),
      )
    )
      return this.gap('More than one endpoint fits', now)

    // Do not accept slow passage through 90° as a stop. Compare only
    // transient class IDs, never retain pixels. Count changes near the cube.
    let drift = 0
    if (m.hold)
      for (let i = 0; i < grid.length; i++) {
        if (
          grid[i] !== m.hold.grid[i] &&
          ((i % GRID) - (GRID - 1) / 2) ** 2 + (Math.floor(i / GRID) - (GRID - 1) / 2) ** 2 < 320
        )
          drift++
      }
    if (m.hold?.step !== step || drift > 32) m.hold = { step, start: now, count: 0, grid }
    if (++m.hold.count < 4 || now - m.hold.start < 95) return null
    const suffix = arc ? '2' : path.sign < 0 ? "'" : ''
    const face = FACES.indexOf(path.name)
    return face < 0
      ? { type: 'pose', rotation: path.name + suffix }
      : { type: 'move', move: this.pose[face] + suffix }
  }
}
