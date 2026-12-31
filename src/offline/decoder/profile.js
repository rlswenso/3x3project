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
