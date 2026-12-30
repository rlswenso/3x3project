// Observer only. For keys that end solved, undo the remaining center-relative
// turns using the independent strip cycles. Physical keys are checked by the
// recording scorer before they reach this function.
import { reference } from '../operator/scan.mjs'
import { scoreCovered } from '../operator/covered.mjs'

const invert = (m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'")
const axis = (move) => 'URFDLB'.indexOf(move[0]) % 3
const stateAt = (truth, atMs) =>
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

const crossesEarly = (e, t, atMs) => e.atMs < atMs && t.to > atMs
const solved = reference('')

function cancelsAcross(pairs, recoveries) {
  return recoveries.every(({ to }) => {
    const early = pairs.filter(([e, t]) => crossesEarly(e, t, to)).map(([, t]) => t.move)
    return !early.length || reference(early.join(' ')) === solved
  })
}

// Pair reported turns with expected turns in order, each at most once. A late or
// early turn stays paired, but costs enough that a wrong token beside it loses to
// an omitted turn, a turn on time and an extra one. Distance only breaks ties.
// Opposite layers commute, so two neighbors may swap if both tokens match. A
// barred pair is never made.
function pairTurns(events, truth, departure, excused, barred = () => false, recoveries = []) {
  // Keep an exact token sequence paired by index when recovery permits it.
  if (events.length === truth.length && events.every((e, i) => e.move === truth[i].move)) {
    const exact = events.map((e, i) => [e, truth[i]])
    if (exact.every(([e, t]) => !barred(e, t)) && cancelsAcross(exact, recoveries)) return exact
  }
  const opposite = (a, b) => a && b && a.move[0] !== b.move[0] && axis(a.move) === axis(b.move)
  const swap = (e, f, t, u) => {
    if (opposite(t, u) && f && e.move === u.move && f.move === t.move) {
      return [
        [f, t],
        [e, u],
      ]
    }
  }
  const early = (e, t) => recoveries.some(({ to }) => crossesEarly(e, t, to))
  const memo = new Map()
  const best = (i, j) => {
    if (i === events.length && j === truth.length) return { cost: 0, pairs: [] }
    const id = i + ',' + j
    if (memo.has(id)) return memo.get(id)
    const options = []
    const add = (cost, pairs, rest) =>
      options.push({ cost: cost + rest.cost, pairs: [...pairs, ...rest.pairs] })
    const apart = (e, t) => Math.abs(e.atMs - t.to) / 1e9
    const [e, f] = events.slice(i, i + 2)
    const [t, u] = truth.slice(j, j + 2)
    const unlike = (e, t) => (e.move !== t.move ? 1.5 : departure(e.atMs, t) ? 0.6 : 0)
    const match = (e, t) => (barred(e, t) ? Infinity : unlike(e, t) + apart(e, t))
    if (e && t && !early(e, t)) add(match(e, t), [[e, t]], best(i + 1, j + 1))
    const swapped = swap(e, f, t, u)
    if (swapped && !early(f, t) && !early(e, u)) {
      add(match(f, t) + match(e, u), swapped, best(i + 2, j + 2))
    }
    // Select an early block together so its turns cannot serve two cancellations.
    const block = []
    let cost = 0
    while (recoveries.length && i + block.length < events.length && j + block.length < truth.length) {
      const [e, f] = events.slice(i + block.length, i + block.length + 2)
      const [t, u] = truth.slice(j + block.length, j + block.length + 2)
      const next = e.move === t.move ? [[e, t]] : swap(e, f, t, u)
      if (!next || !next.some(([e, t]) => early(e, t)) || next.some(([e, t]) => barred(e, t))) break
      block.push(...next)
      cost += next.reduce((sum, [e, t]) => sum + match(e, t), 0)
      if (cancelsAcross(block, recoveries)) {
        // Any longer cancelling block can start its next block here.
        add(cost, block, best(i + block.length, j + block.length))
        break
      }
    }
    if (e) add(1, [[e, null]], best(i + 1, j))
    if (t) add(excused(t) ? 0.01 : 1, [[null, t]], best(i, j + 1))
    const pick = options.reduce((a, b) => (b.cost < a.cost ? b : a))
    memo.set(id, pick)
    return pick
  }
  return best(0, 0).pairs
}

// The time each turn has in one direction's estimate. A list with a turn missing can
// slide along a repeated sequence, and a late list then looks on time beside later
// turns. So use a pair only if every longest match by order alone also makes it.
function placed(events, truth, departure) {
  const never = () => false
  const matches = (out) =>
    pairTurns(
      events,
      truth,
      () => 0,
      never,
      (e, t) => e.move !== t.move || out(e, t),
    ).filter(([e, t]) => e && t).length
  const most = matches(never)
  const pairs = pairTurns(events, truth, departure, never).filter(
    ([e, t]) => e && t && e.move === t.move && matches((x, y) => x === e && y === t) < most,
  )
  return new Map(pairs.map(([e, t]) => [t, e.atMs]))
}

/**
 * Diagnosis only. Where did a reported time first leave its expected interval?
 * The interval is the one in score(): the generated motion and two frame
 * periods either side. `estimates` are the turns each direction read before the
 * join, as { forward: { turns: [{ move, atMs }] }, backward } on the fixture clock.
 */
export function timing(log, clip, estimates = {}) {
  const { truth, fps } = clip
  const { confirmed, spans, ordered, unmatched } = score(log, clip)
  const slack = 2000 / fps
  const gapOver = (t) => spans.find((s) => s.from <= t.from && s.to >= t.to)
  // Milliseconds outside the interval. Negative is early, zero is inside.
  const departure = (atMs, t) =>
    atMs < t.from - slack ? atMs - (t.from - slack) : atMs > t.to + slack ? atMs - (t.to + slack) : 0
  const sides = ['forward', 'backward'].map((name) => [
    name,
    placed(estimates[name]?.turns ?? [], truth, departure),
  ])
  const rightRecoveries = spans.filter((s) => s.stateRight)
  // A right recovery constrains pairs that cross it. For a turn hidden by a
  // gap, require an event in its interval unless recovery reached a wrong state.
  const barred = (e, t) => {
    if (rightRecoveries.some(({ to }) => t.to <= to && e.atMs >= to)) return true
    const gap = gapOver(t)
    return !!gap && gap.stateRight !== false && departure(e.atMs, t) !== 0
  }
  const pairs = pairTurns(confirmed, truth, departure, gapOver, barred, rightRecoveries)
  const moves = truth.map((t) => {
    const event = pairs.find((p) => p[1] === t)[0]
    const base = {
      expected: t.move,
      from: t.from,
      to: t.to,
      earliest: t.from - slack,
      latest: t.to + slack,
    }
    if (!event) {
      const gap = gapOver(t)
      return { ...base, status: !gap ? 'omitted' : gap.recovered ? 'recovered-gap' : 'open-gap' }
    }
    const { atMs, move } = event
    if (move !== t.move) return { ...base, status: 'wrong-token', reported: move, atMs }
    const departsMs = departure(atMs, t)
    const stage = (ms) => (ms == null ? null : { atMs: ms, departsMs: departure(ms, t) })
    const stages = Object.fromEntries(sides.map(([name, times]) => [name, stage(times.get(t))]))
    stages.joined = { atMs, departsMs }
    const status = departsMs > 0 ? 'late' : departsMs < 0 ? 'early' : 'on-time'
    return { ...base, status, atMs, departsMs, stages, ...(departsMs ? { origin: originOf(stages) } : {}) }
  })
  const extra = pairs.filter((p) => !p[1]).map((p) => p[0])
  const timed = (m) => ['on-time', 'late', 'early'].includes(m.status)
  const inOrder = !extra.length && moves.every(timed)
  // The scorer pairs by time and this function by order, so they can differ.
  const fits = ([e, t]) => !!e && !!t && e.move === t.move && departure(e.atMs, t) === 0
  const matched = new Set(pairs.filter(fits).map(([e]) => e))
  // A late or early event that the scorer left unmatched can also be invented.
  const doubtful = pairs.some(
    (p) => p[1] && p[0]?.move === p[1].move && !fits(p) && unmatched.includes(p[0]),
  )
  const inconclusiveRecovery = pairs.some(
    ([e, t]) => e && t && rightRecoveries.some((s) => crossesEarly(e, t, s.to)),
  )
  return {
    // Reported beside the times. Neither one can excuse a departure.
    verified: ordered.markedVerified,
    endStateRight: ordered.endStateRight,
    // An unmatched event paired by order is a late or early turn, or an invented
    // turn beside an omitted one. Order alone cannot tell which.
    sequenceRight: inOrder && !unmatched.length,
    ambiguous: doubtful || inconclusiveRecovery || (inOrder && unmatched.length > 0),
    // False if the scorer matched other events than those on time here.
    scorerAgrees: confirmed.every((e) => matched.has(e) !== unmatched.includes(e)),
    onTime: !extra.length && moves.every((m) => m.status === 'on-time'),
    first: moves.find((m) => m.departsMs) ?? null,
    moves,
    extra,
  }
}

// Name a stage only if its own time departs the same way and explains the
// logged time, alone or averaged with the other direction.
function originOf({ forward, backward, joined }) {
  if (!forward || !backward) return 'not isolated'
  const same = (s) => s.departsMs * joined.departsMs > 0
  const [f, b] = [same(forward), same(backward)]
  if (!f && !b) return 'join'
  // The log rounds to whole milliseconds.
  const explains = (ms) => Math.abs(joined.atMs - ms) <= 1
  const mean = explains((forward.atMs + backward.atMs) / 2)
  if (f && b)
    return mean || explains(forward.atMs) || explains(backward.atMs) ? 'both directions' : 'not isolated'
  return mean || explains(f ? forward.atMs : backward.atMs) ? (f ? 'forward' : 'backward') : 'not isolated'
}
