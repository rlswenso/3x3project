// A cover can look like a sticker. Check agreement within patches and look
// for boundaries at projected sticker edges. A single-color view needs
// stronger geometry and cannot establish a new recovery state on its own.
import { stickers } from '../../geometry.js'
import { indistinguishableTurn } from '../../cube.js'
import { pixel } from '../../tracking/pose.js'
import { edgeProbes, probes, PROBES, visibleStickers } from './project.js'

const place = new Map(stickers.map((s, i) => [s, i]))
const edges = stickers.map((s) => edgeProbes(s, 0.5))

// Check the central two sticker widths before letting the beam move. A
// featureless occluder can give hundreds of made-up poses the same score.
// Require more structure to resume than to keep tracking through blur.
export function obscured({ x, y, s, w, h }, grooves, holding) {
  const left = Math.max(1, Math.floor(x - s)),
    right = Math.min(w - 2, Math.floor(x + s))
  const top = Math.max(1, Math.floor(y - s)),
    bottom = Math.min(h - 2, Math.floor(y + s))
  if (right <= left || bottom <= top) return true
  const required = (right - left + 1) * (bottom - top + 1) * (holding ? 0.1 : 0.01)
  let dark = 0
  for (let row = top; row <= bottom; row++)
    for (let col = left; col <= right; col++)
      if (grooves[row * w + col] >= 10 && ++dark >= required) return false
  return true
}

export function observeCube(camera, state, { cells, table, grooves }, box, observed) {
  const { w, h } = camera
  // The decoder reuses buffers. Outside the current crop the cells are stale.
  const x0 = Math.max(1, Math.floor(box[0]) + 1),
    y0 = Math.max(1, Math.floor(box[1]) + 1)
  const x1 = Math.min(w - 1, Math.ceil(box[2]) - 1),
    y1 = Math.min(h - 1, Math.ceil(box[3]) - 1)
  const index = (v) => {
    const [x, y] = pixel(camera, v)
    return x < x0 || x >= x1 || y < y0 || y >= y1 ? -1 : Math.floor(y) * w + Math.floor(x)
  }
  const colors = new Uint8Array(6)
  const faces = new Uint8Array(6)
  const votes = new Uint8Array(6)
  let seen = 0,
    matched = 0,
    rimmed = 0
  for (const sticker of visibleStickers(camera)) {
    const i = place.get(sticker)
    votes.fill(0)
    for (const v of probes[i]) {
      const at = index(v)
      if (at < 0) continue
      const start = 6 * cells[at]
      let best = 0
      for (let c = 1; c < 6; c++) if (table[start + c] > table[start + best]) best = c
      if (table[start + best] > 1) votes[best]++
    }
    const color = votes.findIndex((n) => n > PROBES / 2)
    if (color < 0) continue
    observed?.push(i)
    seen++
    colors[color]++
    faces[Math.floor(i / 9)]++
    if (state.cells[i] === color) matched++
    let dark = 0
    for (const v of edges[i]) if (grooves[index(v)] >= 10) dark++
    if (dark >= 4) rimmed++
  }
  const varied = seen - Math.max(...colors) >= 2
  return {
    seen: rimmed >= (varied ? 2 : 4) ? seen : 0,
    checkpoint:
      varied && seen - Math.max(...faces) >= 2 && rimmed >= 3 && seen >= 6 && matched === seen
        ? state.text
        : null,
  }
}

// Keep rivals that this view alone cannot eliminate. When too many
// survive, withhold the sample instead of truncating the candidate set.
// Bound the worker payload to 64 × 54 sticker symbols per checkpoint.
const MAX_RIVALS = 64
export function restSample(state, observed, { rows, states }) {
  const rivals = []
  for (const { id } of rows) {
    const other = states[id]
    if (other.text === state.text || observed.some((i) => other.cells[i] !== state.cells[i])) continue
    if (rivals.length === MAX_RIVALS) return null
    rivals.push(other.text)
  }
  return { observed, rivals }
}

// Both directions must independently pass the checkpoint test. A sticker
// read by either at this exact time can distinguish a retained alternative.
export function uniqueRest(state, a, b) {
  const observed = [...a.observed, ...b.observed]
  if (indistinguishableTurn(state, observed)) return false
  return ![...a.rivals, ...b.rivals].some((other) => observed.every((i) => other[i] === state[i]))
}

// Each direction must observe a resting state repeatedly. Store intervals,
// not pixels, in the traces passed back by workers.
export const CLEAR_MS = 30
export const MAX_INTERVAL_MS = 80
export function checkpoints(frames, backward = false) {
  const list = []
  let run
  for (const { atMs, checkpoint } of frames) {
    if (!checkpoint) {
      run = null
      continue
    }
    if (!run || run.state !== checkpoint || atMs - run.to > MAX_INTERVAL_MS)
      run = { state: checkpoint, from: atMs, to: atMs, count: 1 }
    else if (atMs > run.to) {
      run.to = atMs
      run.count++
      if (run.count >= 3 && atMs - run.from >= CLEAR_MS && list.at(-1) !== run) list.push(run)
    }
  }
  return backward
    ? list.reverse().map(({ from, to, ...rest }) => ({ ...rest, from: -to, to: -from }))
    : list
}

// A sustained different state after the confirmed motion vetoes a clear
// finish. It says nothing about which turn produced that state.
export function conflictingRest(checks, state, from, to) {
  for (const side of checks)
    for (const [candidate, runs] of side)
      if (
        candidate !== state &&
        runs.some((r) => r.count >= 3 && Math.min(r.to, to) - Math.max(r.from, from) >= CLEAR_MS)
      )
        return true
  return false
}

// Only finished full searches contribute. Keep the distinct sample times
// so the overlap itself, not just each individual run, must be sustained.
export function terminalRuns(frames, backward, after, endMs) {
  const runs = []
  let run
  for (const frame of backward ? frames.toReversed() : frames) {
    const at = backward ? -frame.atMs : frame.atMs
    if (at < after || at > endMs) continue
    const { restPose: pose, sample, checkpoint } = frame
    if (!sample || !pose || !checkpoint) {
      run = null
      continue
    }
    if (!run || run.state !== checkpoint || run.pose !== pose || at - run.to > MAX_INTERVAL_MS)
      run = { state: checkpoint, pose, from: at, to: at, samples: new Map([[at, sample]]) }
    else if (at > run.to) {
      run.to = at
      run.samples.set(at, sample)
      if (run.samples.size >= 3 && at - run.from >= CLEAR_MS && runs.at(-1) !== run) runs.push(run)
    }
  }
  return runs
}

// A return to rest can resume replay, never verify the missing path.
export function terminalRecovery(readings, lastMs) {
  const { checks, endMs, endEvidence, finalState, losses, traces } = readings
  if (endEvidence.view !== 'matched') return null
  const loss = losses.filter((b) => b.from >= lastMs && b.from < endMs).sort((a, b) => b.to - a.to)[0]
  if (!loss || loss.to <= loss.from || loss.to >= endMs) return null
  const after = loss.to
  if (conflictingRest(checks, finalState, after, endMs)) return null
  const sides = traces.map((side) => side.flatMap(({ trace }) => trace.terminal ?? []))
  // No later layer motion may be absorbed by a terminal jump.
  for (const { trace } of traces.flat())
    if (trace.steps.some((step) => step.to > after && step.from < endMs)) return null
  let best = null
  for (const a of sides[0])
    for (const b of sides[1]) {
      if (a.state !== finalState || b.state !== a.state || a.pose !== b.pose) continue
      const from = Math.max(after, a.from, b.from)
      const to = Math.min(endMs, a.to, b.to)
      if (to - from < CLEAR_MS || (best && to <= best.atMs)) continue
      let first,
        count = 0
      for (const [at, sample] of a.samples) {
        if (at < from || at > to) continue
        const reverse = b.samples.get(at)
        if (!reverse || !uniqueRest(a.state, sample, reverse)) {
          count = 0
          continue
        }
        if (count++ === 0) first = at
        if (count >= 3 && at - first >= CLEAR_MS && (!best || at > best.atMs))
          best = { state: a.state, pose: a.pose, atMs: at }
      }
    }
  return best
}

/** Whether both directions timed a turn alike. */
export const timedAlike = (one) =>
  Math.abs(one.from - one.reverseFrom) <= MAX_INTERVAL_MS &&
  Math.abs(one.to - one.reverseTo) <= MAX_INTERVAL_MS

// Require overlapping evidence *after* the loss and just before the new
// turn. A pre-cover view of the same state cannot justify a recovery.
export function recoveryTime(checks, one, after) {
  const start = Math.min(one.from, one.reverseFrom)
  if (!timedAlike(one)) return null
  let best = null
  for (const a of checks[0].get(one.before) ?? []) {
    if (a.to < start - MAX_INTERVAL_MS || a.from > start) continue
    for (const b of checks[1].get(one.before) ?? []) {
      const to = Math.min(a.to, b.to, start)
      if (to < start - MAX_INTERVAL_MS || to - Math.max(a.from, b.from, after) < CLEAR_MS) continue
      if (best === null || to > best) best = to
    }
  }
  return best
}
