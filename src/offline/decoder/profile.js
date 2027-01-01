// Aggregate one search per worker. Publish counters only after the complete
// scoring and pruning step, even when the coordinator stops a run early.
const counts = ['steps', 'held', 'candidates', 'retained', 'cameras', 'comparisons']
const phases = ['fit', 'prepare', 'expand', 'score', 'prune']
const durations = phases.map((name) => name + 'Ms')
const fields = [...counts, ...durations, 'mediaWaitMs']
const zero = () => Object.fromEntries(fields.map((k) => [k, 0]))

export function searchProfile(now = () => performance.now()) {
  const totals = zero()
  const pending = zero()
  let start, phase
  function sample(next, rows, cameras) {
    const at = now()
    if (phase) pending[phase + 'Ms'] = Math.max(0, at - start)
    start = at
    phase = next
    if (next === 'score') {
      pending.candidates = rows
      pending.cameras = cameras
    }
    if (next === 'done') {
      phase = null
      totals.steps++
      totals.candidates += pending.candidates
      totals.cameras += pending.cameras
      totals.comparisons += pending.candidates * pending.cameras
      totals.retained += rows
      for (const k of durations) totals[k] += pending[k]
    }
  }
  // Time outside the synchronous prepare/use callbacks includes demux,
  // decode and scheduling waits. It is not CPU time inside the codec.
  let returned
  sample.media = (fn) => {
    returned ??= now()
    return (...args) => {
      totals.mediaWaitMs += Math.max(0, now() - returned)
      try {
        return fn(...args)
      } finally {
        returned = now()
      }
    }
  }
  sample.snapshot = (frames = totals.steps) => ({ ...totals, held: frames - totals.steps })
  return sample
}

// How one search moved through its clip, for every tenth of it: time, pictures,
// those of them on which it only held its last view, and the states it kept on
// the others. A search that lost the cube keeps many and gets slow. This runs
// always, so it reads the clock once per picture and adds a few numbers.
const PARTS = 10
export function searchPace(now = () => performance.now()) {
  const parts = []
  let last = now()
  return {
    add(covered, kept) {
      const at = now()
      // Statistics must never stop a search: anything but a share above 0 is the start.
      const i = covered > 0 ? Math.min(PARTS - 1, Math.floor(PARTS * covered)) : 0
      while (parts.length <= i) parts.push({ ms: 0, frames: 0, held: 0, kept: 0 })
      const part = parts[i]
      part.ms += at - last
      part.frames++
      if (kept == null) part.held++
      else part.kept += kept
      last = at
    },
    snapshot: () => ({
      ms: parts.map((p) => Math.round(p.ms)),
      frames: parts.map((p) => p.frames),
      held: parts.map((p) => p.held),
      kept: parts.map((p) => Math.round(p.kept / Math.max(1, p.frames - p.held))),
    }),
  }
}

// Copy only the known lists of whole numbers out of a worker report. Reports are
// cumulative, so one without pictures, with more held than read, or with fewer
// pictures than the one before cannot be right.
export function readPace(value, previous) {
  const lists = ['ms', 'frames', 'held', 'kept'].map((k) => value?.[k])
  const good = (list) =>
    Array.isArray(list) &&
    list.length === lists[0].length &&
    list.every((n) => Number.isSafeInteger(n) && n >= 0)
  if (!lists.every(good) || lists[0].length > PARTS) return previous
  const [ms, frames, held, kept] = lists.map((list) => [...list])
  const total = (list = []) => list.reduce((a, b) => a + b, 0)
  if (!total(frames) || total(frames) < total(previous?.frames)) return previous
  if (held.some((n, i) => n > frames[i])) return previous
  return { ms, frames, held, kept }
}

// Worker reports are cumulative. Keep the last coherent snapshot and
// copy only allowlisted numeric fields into local diagnostics.
export function readProfile(value, previous) {
  if (!value || !counts.every((k) => Number.isSafeInteger(value[k]))) return previous
  const next = {}
  for (const k of fields) {
    if (!Number.isFinite(value[k]) || value[k] < (previous?.[k] ?? 0)) return previous
    next[k] = value[k]
  }
  if (next.retained > next.candidates || next.comparisons < next.candidates) return previous
  return next
}
