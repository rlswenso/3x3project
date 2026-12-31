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

// Math.round gives -0 just below zero, but JSON saves it as 0. Adding 0 makes it
// plain, so that a saved score strictly equals a fresh one.
const signedMs = (ms) => Math.round(ms) + 0

// `omitted` receives the turns missing without a gap. The result only counts them.
export function score(
  log,
  { initialState, truth, covers, fps, seconds, transitionMs = 260 },
  omitted = [],
) {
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
  // How far each accepted event lies from the end of its own turn.
  const offsets = []
  let underCover = 0
  for (const event of confirmed) {
    const { atMs, move } = event
    const candidates = [...remaining].filter(
      (t) => t.move === move && atMs >= t.from - 2000 / fps && atMs <= t.to + 2000 / fps,
    )
    const nearest = candidates.sort((a, b) => Math.abs(a.to - atMs) - Math.abs(b.to - atMs))[0]
    if (remaining.delete(nearest)) offsets.push(signedMs(atMs - nearest.to))
    else unmatched.push(event)
    if (covers.some((c) => atMs >= c.from && atMs <= c.to)) underCover++
  }
  omitted.push(...[...remaining].filter((t) => !contains(t)))
  const silent = omitted.length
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
    offsets,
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

/** Longer Chrome sequences. Report exact, cover pass, unresolved or failed.
 * `log` is null when the page gave none. Unresolved is an honest gap. */
export function scoreSequence(log, clip, { decoded, lastMs, interruption, pending, timedOut, error }) {
  const { truth, times } = clip
  const failures = []
  const fail = (when, name) => when && failures.push(name)
  fail(timedOut || interruption === 'timeout', 'timeout')
  fail(pending && !timedOut, 'no result')
  fail(error, 'error')
  if (!log) return { outcome: 'failed', failures }
  const result = score(log, clip)
  const { ordered, spans, windows, unmatched, offsets, silent } = result
  const { verified } = log.events.at(-1)
  const expectedMs = Math.round(clip.endMs - clip.startMs)
  // Count each wrong event once, even if it is hidden, mistimed and out of
  // order. Set aside those the clock rejects, then check the order of the rest.
  // The order alone cannot tell which of two equal turns is the wrong one.
  // Nor can the clock if both fit one turn, so then try setting aside the other.
  const { covers } = clip
  const hidden = new Set(
    result.confirmed.filter(({ atMs }) => covers.some((c) => atMs >= c.from && atMs <= c.to)),
  )
  const wrongWithout = (rejected) => {
    let i = 0
    const events = log.events.filter((e) => e.type !== 'move' || !rejected.has(result.confirmed[i++]))
    // Leave missing turns out of the key. The alignment can otherwise call a
    // right event wrong because that costs less than several omissions.
    const omitted = []
    score({ ...log, events }, clip, omitted)
    const truth = clip.truth.filter((t) => !omitted.includes(t))
    const rest = score({ ...log, events }, { ...clip, truth })
    return rejected.size + rest.unmatched.length + rest.ordered.wrong + rest.ordered.guessed
  }
  let rejected = new Set([...unmatched, ...hidden])
  let wrongConfirmations = wrongWithout(rejected)
  for (const event of unmatched) {
    if (hidden.has(event)) continue
    for (const twin of result.confirmed) {
      if (wrongConfirmations === rejected.size) break
      if (twin.move !== event.move || rejected.has(twin) || !rejected.has(event)) continue
      const swapped = new Set(rejected).add(twin)
      swapped.delete(event)
      const count = wrongWithout(swapped)
      if (count < wrongConfirmations) [rejected, wrongConfirmations] = [swapped, count]
    }
  }
  const silentOmissions = Math.max(ordered.silent, silent)
  fail(!(Math.abs(lastMs - (times.at(-1) - times[0])) <= 1), 'missing final frame')
  fail(decoded !== times.length, 'missing frames')
  fail(log.elapsedMs !== expectedMs, 'wrong clock')
  fail(wrongConfirmations, 'wrong confirmation')
  fail(silentOmissions, 'silent omission')
  fail(result.recoveryErrors || ordered.wrongStickers, 'wrong state')
  fail(
    windows.some((w) => !w.spanned),
    'cover without a gap',
  )
  fail((spans.length || clip.covers.length) && verified, 'verified with a gap')
  fail(!result.safe && !failures.length, 'unsafe')
  const outcome = failures.length
    ? 'failed'
    : result.exact && verified
      ? 'exact'
      : result.coverPass
        ? 'cover pass'
        : 'unresolved'
  const sizes = offsets.map(Math.abs).sort((a, b) => a - b)
  // The nearest turn of the same name tells a late event from an invented one.
  const nearest = ({ move, atMs }) =>
    truth
      .filter((t) => t.move === move)
      .map((t) => signedMs(atMs - t.to))
      .sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? null
  return {
    ...result,
    outcome,
    failures,
    wrongConfirmations,
    silentOmissions,
    unmatched: unmatched.map((e) => ({ ...e, nearestMs: nearest(e) })),
    timing: {
      matched: sizes.length,
      medianMs: sizes[sizes.length >> 1] ?? null,
      worstMs: sizes.at(-1) ?? null,
    },
    gapMs: Math.round(spans.reduce((ms, s) => ms + s.to - s.from, 0)),
    expected: truth,
    expectedMs,
    elapsedMs: log.elapsedMs,
    verified,
  }
}
