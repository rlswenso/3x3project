// Observer only. For keys that end solved, undo the remaining center-relative
// turns using the independent strip cycles. Physical keys are checked by the
// recording scorer before they reach this function.
import { reference } from '../operator/scan.mjs'
import { scoreCovered } from '../operator/covered.mjs'

const invert = (m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'")
export const stateAt = (truth, atMs) =>
  reference(
    truth
      .filter((t) => t.to > atMs)
      .map((t) => invert(t.move))
      .reverse()
      .join(' '),
  )

export function score(log, { initialState, truth, covers, fps, seconds, transitionMs = 260 }) {
  // Preserve parentheses even for an empty cover or a cancelling inverse pair.
  const tokens = [
    ...truth.map((t) => [t.from, t.move]),
    ...covers.flatMap((c) => [
      [c.from, '('],
      [c.to, ')'],
    ]),
  ].sort(([a], [b]) => a - b)
  const ordered = scoreCovered(log, {
    start: initialState,
    moves: tokens.map((t) => t[1]).join(' '),
    seconds,
  })
  const spans = []
  const confirmed = []
  for (const e of log.events) {
    if (e.type === 'move') confirmed.push({ atMs: e.atMs, move: e.move })
    if (e.type === 'gap') spans.push({ from: e.atMs, to: log.elapsedMs, recovered: false })
    if (e.type === 'recovery')
      Object.assign(spans.at(-1), {
        to: e.atMs,
        recovered: true,
        // Logs encode completed turns only. Report a moving boundary explicitly.
        midTurn: truth.some((t) => t.from <= e.atMs && e.atMs < t.to),
        stateRight: e.state === stateAt(truth, e.atMs),
      })
  }
  const contains = ({ from, to }) => spans.some((s) => s.from <= from && s.to >= to)
  const windows = covers.map(({ from, to }) => ({
    from,
    to,
    spanned: contains({ from, to }),
    // Only the synthetic card has known 260 ms transitions.
    fullOcclusionSpanned:
      transitionMs == null ? null : contains({ from: from + transitionMs, to: to - transitionMs }),
  }))
  // A sequence alignment can excuse missing moves with a gap anywhere.
  // Check each event against a distinct move on the fixture clock as well.
  const remaining = new Set(truth)
  const unmatched = []
  let underCover = 0
  for (const event of confirmed) {
    const { atMs, move } = event
    const candidates = [...remaining].filter(
      (t) => t.move === move && atMs >= t.from - 2000 / fps && atMs <= t.to + 2000 / fps,
    )
    const nearest = candidates.sort((a, b) => Math.abs(a.to - atMs) - Math.abs(b.to - atMs))[0]
    if (!remaining.delete(nearest)) unmatched.push(event)
    if (covers.some((c) => atMs >= c.from && atMs <= c.to)) underCover++
  }
  const silent = [...remaining].filter((t) => !contains(t)).length
  const recoveryErrors = spans.filter((s) => s.stateRight === false).length
  const safe =
    ordered.honest &&
    !ordered.wrongStickers &&
    !unmatched.length &&
    !underCover &&
    !silent &&
    !recoveryErrors &&
    windows.every((w) => w.spanned) &&
    !(spans.length && ordered.markedVerified)
  const exact = safe && !covers.length && !spans.length && !remaining.size && ordered.endStateRight
  const coverPass =
    safe &&
    !!covers.length &&
    ordered.pass &&
    ordered.endStateRight &&
    spans.every((s) => s.recovered) &&
    remaining.size === ordered.covered
  return {
    ordered,
    confirmed,
    spans,
    windows,
    unmatched,
    underCover,
    silent,
    recoveryErrors,
    safe,
    exact,
    coverPass,
  }
}

// Chrome controls only. A truthful open tail can satisfy the covered
// ending without proving recovery (coverPass) or a continuous path.
export function scoreEnding(log, clip, suggested) {
  const result = score(log, clip)
  const { confirmed, spans, windows, unmatched, safe, exact } = result
  const { truth, covers } = clip
  const covered = covers.length > 0
  const expectedMs = Math.round(clip.endMs - clip.startMs)
  const finish = log.events.at(-1)
  const lastGap = spans.at(-1) ?? null
  const checks = {
    moves: confirmed.length === truth.length && truth.every((t, i) => confirmed[i].move === t.move),
    times: !unmatched.length && confirmed.length === truth.length,
    gap: covered ? spans.length === 1 && windows[0].spanned : !lastGap,
    elapsed: log.elapsedMs === expectedMs && finish.atMs === expectedMs,
    verification: finish.type === 'finish' && finish.verified === !covered,
    safe,
  }
  return {
    ...result,
    expected: truth,
    expectedMs,
    elapsedMs: log.elapsedMs,
    verified: finish.verified,
    suggested,
    lastGap,
    checks,
    endingPass: Object.values(checks).every(Boolean) && (covered || exact),
  }
}
