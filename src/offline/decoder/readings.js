// Compare what the forward and the backward searches read. The search follows
// visible stickers, so after a misreading it can be drawn back to the true
// state along a wrong route. Ending solved, or meeting once, therefore only
// proves states. A turn counts when both directions saw it take the cube from
// the same state to the same state at the same time. While the cube is covered
// both would infer the same shortest route, so nothing counts there.
import { FACES, SOLVED, turn } from '../../cube.js'
import { rotationBetween } from '../../tracking/pose.js'
import { disputed, rejoin } from './bridge.js'
import { lost } from './lost.js'
import { CLEAR_MS, MAX_INTERVAL_MS, conflictingRest, recoveryTime, terminalRecovery } from './recovery.js'
import { layers, moves, runs } from './turns.js'

// Successive turns may overlap a little because their boundaries are blurred.
export const SLACK_MS = 150
// The same turn can look earlier or later while a hand hides its layer.
const MATCH_MS = 600
// Who read a step. A span search reads only a short stretch, once more.
const SOURCES = ['forward', 'backward', 'forward span', 'backward span']
// The most turns, and canceled turns per direction, that the join summary lists.
const MAX_LISTED = 40
const MAX_CANCELED = 10
// The most runs that both directions read and the log leaves out, listed one by one.
const MAX_DROPPED = 10

// Name the search on each step. One that a span search read keeps that name.
const readBy = (trace, source) => ({
  ...trace,
  steps: trace.steps.map((step) => ({
    ...step,
    source: SOURCES.includes(step.source) ? step.source : SOURCES[source],
  })),
})

export const sourcesOf = (steps) => [...new Set(steps.map((s) => s.source))]

const follow = (state, face, prime) =>
  layers(face, prime).reduce((s, l) => turn(s, FACES[l.face] + (l.q === 3 ? "'" : '')), state)

// A layer springing back reads as a turn and its inverse, and folding drops
// both. If the cube was seen at rest in between, both turns happened. They
// lead back to the same state, so dropping them would not even leave a gap.
// U2, rest, U would likewise fold to U'. Two equal quarter turns still make a
// half turn. Judge a whole step, because a slice moves two layers at once.
function losesTurns(run, { face, prime, from }, before, checks) {
  return (
    run?.axis === face % 3 &&
    layers(face, prime).some((l) => ![0, l.q].includes(run.q[l.face < 3 ? 0 : 1])) &&
    checks.some((c) => c.state === before && Math.min(c.to, from) - Math.max(c.from, run.to) >= CLEAR_MS)
  )
}

// A quarter turn as read. A slice gives two, one for each layer it moves.
const quarters = (list) =>
  list.map(({ face, q, from, to, source, slice }) => ({ face, q, from, to, source, slice }))

/**
 * The turns of a trace, folded per axis, with the state on either side. Every
 * quarter turn it read is in the steps of one turn, or in one loop of `canceled`.
 * Each loop also says where the cube could have rested between its two turns. In a
 * loop of four quarter turns, the first two make a half turn with or without a rest.
 */
export function turnsOf({ steps, poses, blind = [], checks = [] }, start, backward = false, canceled = []) {
  let state = start
  if (backward) for (const { face, prime } of steps.toReversed()) state = follow(state, face, 1 - prime)
  // A turn in sight must not be combined with a guessed turn on the
  // same axis under the cover, even if together they cancel. A step
  // starting on the first frame back can explain the loss itself.
  // Keep it separate from the later, clearly visible turns.
  const groups = []
  let group, previous
  let before = state
  const loops = []
  const states = []
  for (const [i, step] of steps.entries()) {
    const { face, prime, from, to, source } = step
    const region = blind.reduce((n, b) => n + Number(from > b.to) + Number(to > b.from), 0)
    if (previous !== region || losesTurns(group.at(-1), step, before, checks)) groups.push((group = []))
    runs(
      layers(face, prime).map((l) => ({ ...l, from, to, step: i, source, slice: face > 5 })),
      group,
      loops,
    )
    previous = region
    states.push(before)
    before = follow(before, face, prime)
  }
  const between = (loop) =>
    loop.slice(1).flatMap(({ step, q, sum }, i) => {
      if ((sum + 4 - q) % 4 === q) return []
      const first = loop[i].step
      return steps.slice(first + 1, step + 1).map(({ from }, k) => ({
        state: states[first + 1 + k],
        from: steps[first + k].to,
        to: from,
      }))
    })
  canceled.push(...loops.map((loop) => ({ steps: quarters(loop), between: between(loop) })))
  return groups.flat().map((run) => {
    const before = state
    const list = moves([run])
    for (const { move } of list) state = turn(state, move)
    const { from, to, first } = run
    const own = run.own.flat().sort((a, b) => a.step - b.step)
    return { before, after: state, from, to, first, moves: list, poses, blind, steps: quarters(own) }
  })
}

// Whether folding drops any quarter turn that the search read.
function dropsTurns(trace, start, backward) {
  const read = trace.steps.reduce((n, { face, prime }) => n + layers(face, prime).length, 0)
  const kept = turnsOf(trace, start, backward).flatMap((t) => t.moves)
  return kept.reduce((n, { move }) => n + (move.endsWith('2') ? 2 : 1), 0) < read
}

export const together = (a, b) => Math.max(a.from, b.from) <= Math.min(a.to, b.to) + MATCH_MS
export const alike = (a, b) => a.before === b.before && a.after === b.after && together(a, b)
const overlaps = (b, from, to) => b.from < to && b.to > from
export const hidden = (blind, from, to) => blind.some((b) => overlaps(b, from, to))
const turnCount = (list) => list.reduce((n, t) => n + t.moves.length, 0)
const poseAt = (poses, ms) => (poses.findLast((p) => p.atMs <= ms) ?? poses[0]).pose

// The same turn at the same times, read again by the same direction.
const same = (a, b) =>
  a.from === b.from &&
  a.to === b.to &&
  a.moves.length === b.moves.length &&
  a.moves.every((m, i) => m.to === b.moves[i].to && m.move === b.moves[i].move) &&
  a.blind.length === b.blind.length &&
  a.blind.every((k, i) => k.from === b.blind[i].from && k.to === b.blind[i].to)

// Legacy "solved" describes a hypothesis, never a sticker observation.
export function endEvidence(decoder) {
  const { origin, view } = decoder?.endEvidence ?? {}
  return {
    origin: ['assumed-solved', 'forward'].includes(origin) ? origin : 'unknown',
    view: ['matched', 'conflict', 'not-located'].includes(view) ? view : 'unknown',
  }
}

export class Readings {
  constructor({ initialState, startMs, endMs }) {
    // The backward search assumes a solved finish unless the clip shows another.
    Object.assign(this, { initialState, startMs, endMs, finalState: SOLVED })
    this.endEvidence = { origin: 'assumed-solved', view: 'unknown' }
    this.known = [new Map(), new Map()]
    this.confirmed = []
    this.checks = [new Map(), new Map()]
    this.losses = []
    // For statistics only: the stage of the running searches, and which of them
    // reported each loss first.
    this.stage = 1
    this.lossReports = []
    this.latest = [[], []]
    this.traces = [[], []]
    this.tried = new Set()
  }

  // Each turn says what either direction read, as [forward, backward]. The
  // other one is null until a pair confirms the turn. No rule uses this yet.
  // The span can be longer than the steps, as a pair may cancel inside it.
  read(trace, backward, canceled) {
    const start = backward ? this.finalState : this.initialState
    return turnsOf(readBy(trace, +backward), start, backward, canceled).map(({ steps, ...one }) => {
      const own = { from: one.from, to: one.to, sources: sourcesOf(steps), steps }
      return { ...one, read: backward ? [null, own] : [own, null] }
    })
  }

  retryFrom(state) {
    this.finalState = state
    this.endEvidence = { origin: 'forward', view: 'unknown' }
  }

  noteEndView(view) {
    // A retry of the same hypothesis cannot undo a contradiction.
    const order = ['unknown', 'not-located', 'matched', 'conflict']
    if (order.indexOf(view) > order.indexOf(this.endEvidence.view)) this.endEvidence.view = view
  }

  // A later progress message can reveal a cover after two partial readings
  // already agreed. Keep physical losses across retries and bridge edits.
  observe({ blind = [], checks = [] }, backward, span = false) {
    for (const { from, to } of blind) {
      if (!this.lossReports.some((b) => b.from <= from && b.to >= to))
        this.lossReports.push({ from, to, stage: this.stage, by: SOURCES[+backward + 2 * span] })
      const overlap = this.losses.filter((b) => b.from <= to && b.to >= from)
      this.losses = this.losses.filter((b) => !overlap.includes(b))
      this.losses.push({
        from: Math.min(from, ...overlap.map((b) => b.from)),
        to: Math.max(to, ...overlap.map((b) => b.to)),
      })
    }
    const side = this.checks[+backward]
    for (const check of checks) {
      const list = side.get(check.state) ?? []
      if (list.some((a) => a.from <= check.from && a.to >= check.to)) continue
      side.set(check.state, [...list.filter((a) => a.from < check.from || a.to > check.to), check])
    }
  }

  eligible(one) {
    if (hidden(this.losses, Math.min(one.from, one.reverseFrom), Math.max(one.to, one.reverseTo)))
      return false
    if (!this.losses.some((b) => b.to <= one.from)) return true
    return one.moves.every(({ to }, i) => Math.abs(to - one.reverseTimes[i]) <= MAX_INTERVAL_MS)
  }

  /** Add one trace. Returns whether any turn was newly confirmed. */
  add(trace, backward, joined = false) {
    if (backward && !joined) this.noteEndView(trace.endView)
    if (!joined) this.observe(trace, backward)
    const own = this.known[+backward]
    const other = this.known[+!backward]
    const list = this.read(trace, backward)
    let news = false
    for (const one of list) {
      // A guessed bridge step cannot corroborate another reading or
      // crowd out a later observation at the same time.
      if (hidden(one.blind, one.from, one.to)) continue
      const key = one.before + one.after
      const known = own.get(key) ?? []
      if (known.some((k) => same(k, one))) continue
      own.set(key, [...known, one])
      for (const match of other.get(key) ?? []) {
        if (!alike(match, one)) continue
        const blind = [...match.blind, ...one.blind]
        if (hidden(blind, Math.min(match.from, one.from), Math.max(match.to, one.to))) continue
        const reverse = backward ? one : match
        const forward = backward ? match : one
        const pair = {
          ...forward,
          stage: this.stage,
          blind,
          reverseFrom: reverse.from,
          reverseTo: reverse.to,
          reverseTimes: forward.moves.map(({ move }) => reverse.moves.find((m) => m.move === move)?.to),
          read: [forward.read[0], reverse.read[1]],
        }
        // Try other estimates when this pair disagrees after a loss.
        // Recheck at chain time too, as a loss can arrive later.
        if (!this.eligible(pair)) continue
        const index = this.confirmed.findIndex((k) => alike(k, pair))
        if (index < 0) this.confirmed.push(pair)
        else {
          const old = this.confirmed[index]
          if (this.eligible(old) && old.blind.length <= pair.blind.length) continue
          this.confirmed[index] = pair
        }
        news = true
        break
      }
    }
    return news
  }

  /** Keep a finished reading, to propose turns inside spans left open. */
  finish(trace, backward) {
    const canceled = []
    const list = this.read(trace, backward, canceled)
    // The same turn may have been split in other steps before. It takes those of
    // the last finished reading, and the searches that read these.
    for (const one of list) {
      const known = this.known[+backward].get(one.before + one.after) ?? []
      const kept = known.find((k) => same(k, one))
      if (kept) Object.assign(kept.read[+backward], one.read[+backward])
    }
    this.latest[+backward].push(list)
    this.traces[+backward].push({ trace, list, canceled, stage: this.stage })
  }

  // The loops that canceled in the last finished reading of one direction, with
  // their own times. They belong to no turn: the turn beside them can be timed
  // again, replaced or not be there. Null if no search finished. A guessed one was
  // read where the cube was covered, or in a span that a bridge left open.
  canceled(side) {
    const last = this.traces[side].at(-1)
    const blind = [...(last?.trace.blind ?? []), ...this.losses]
    return !last
      ? null
      : last.canceled.map(({ steps }) => {
          const from = Math.min(...steps.map((s) => s.from))
          const to = Math.max(...steps.map((s) => s.to))
          return { from, to, sources: sourcesOf(steps), steps, guessed: hidden(blind, from, to) }
        })
  }

  // How many turns of the last finished reading of one direction are not among
  // these confirmed ones, each used at most once. Null if no search finished.
  unmatched(side, confirmed) {
    const last = this.traces[side].at(-1)
    if (!last) return null
    const left = confirmed.toSorted((a, b) => a.read[side].from - b.read[side].from)
    return last.list.filter((t) => {
      const i = left.findIndex((k) => alike({ ...k, ...k.read[side] }, t))
      return i < 0 || !left.splice(i, 1)
    }).length
  }

  // Both original workers must agree about every visible step. A
  // guessed endpoint, a shorter partial path or a failed retry is not
  // evidence that a wider beam cannot add anything.
  onlyBlankTail() {
    if (
      this.losses.length !== 1 ||
      this.losses[0].to < this.endMs ||
      this.traces.some((side) => side.length !== 1)
    )
      return false
    const [{ trace: f, list: forward }, { trace: b, list: backward }] = this.traces.map((side) => side[0])
    if (
      !Number.isFinite(f.blankFrom) ||
      !Number.isFinite(b.to) ||
      b.to > f.blankFrom ||
      f.blankFrom - b.to > MAX_INTERVAL_MS
    )
      return false
    if (
      !f.checks?.some(
        (c) => c.state === this.finalState && c.to >= f.blankFrom - MAX_INTERVAL_MS && c.to <= f.blankFrom,
      )
    )
      return false
    if (!b.blind?.some((loss) => loss.from === b.to && loss.to >= this.endMs)) return false
    if (!f.blind?.some((loss) => loss.from === f.blankFrom && loss.to >= this.endMs)) return false
    const chain = this.chain()
    if (!chain.length || forward.length !== chain.length || backward.length !== chain.length) return false
    if (chain.at(-1).after !== this.finalState || this.joinReason(chain.at(-1)) !== 'visibility-loss')
      return false
    if (conflictingRest(this.checks, this.finalState, chain.at(-1).to, this.endMs)) return false
    const quarters = chain.reduce(
      (n, turn) => n + turn.moves.reduce((k, m) => k + (m.move.endsWith('2') ? 2 : 1), 0),
      0,
    )
    if (f.steps.length !== quarters || b.steps.length !== quarters) return false
    return chain.every(
      (one, i) =>
        this.joined(chain[i - 1], one) &&
        [forward[i], backward[i]].every(
          (t) => alike(t, one) && Math.abs(t.to - one.to) <= MAX_INTERVAL_MS && t.to < b.to,
        ),
    )
  }

  /** The shortest span in dispute between finished readings, once each. */
  dispute() {
    const spans = this.traces[0].flatMap((forward) =>
      this.traces[1].map((backward) => ({ forward, backward, ...disputed(forward, backward, this) })),
    )
    const length = (s) => s.toMs - s.fromMs
    const key = ({ states, fromMs, toMs }) => [...states, Math.round(fromMs), Math.round(toMs)].join()
    const span = spans
      .filter((s) => s.states && !hidden(this.losses, s.fromMs, s.toMs) && !this.tried.has(key(s)))
      .reduce((best, s) => (best && length(best) <= length(s) ? best : s), null)
    if (span) this.tried.add(key(span))
    return span
  }

  /** Insert what was read inside a disputed span, if it joins both sides. */
  bridge(span, traces) {
    traces.forEach((trace, side) => {
      if (trace) this.observe(trace, !!side, true)
    })
    const joins = traces.map((trace, side) => {
      if (!trace) return false
      const start = span.states[side ? 1 : 0]
      const list = turnsOf(trace, start, !!side)
      return (
        (side ? (list[0]?.before ?? start) : (list.at(-1)?.after ?? start)) === span.states[side ? 0 : 1]
      )
    })
    if (!joins.some(Boolean)) return false
    // Beside the span, one direction carried a wrong state and labeled its
    // rests with that. All searches watched the same pictures, so let a rest
    // that any of them saw keep two turns apart. It only counts in the state
    // that the joined path holds at the time.
    const checks = this.checks.flatMap((side) => [...side.values()].flat())
    // Both sides now also drop the same turns where nobody saw a rest, and
    // would agree on a log without them. Keep such a span open.
    const open = traces.some(
      (trace, side) => !joins[side] || dropsTurns({ ...trace, checks }, span.states[side], !!side),
    )
    for (const [side, own] of [span.forward, span.backward].entries()) {
      const from = joins[side] ? side : 1 - side
      const inside = readBy(traces[from], from + 2)
      const trace = { ...rejoin(own.trace, span.cuts[side], inside, span, open), checks }
      // An open span adds a local veto, not a physical occlusion.
      this.add(trace, !!side, true)
      this.finish(trace, !!side)
    }
    return true
  }

  // Whether the cube stayed in sight from one confirmed turn to the next, or
  // from the start and to the end of the solve, without a change in between.
  joinReason(last, one) {
    const from = last?.from ?? this.startMs
    const to = one?.to ?? this.endMs
    if ((last?.after ?? this.initialState) !== (one?.before ?? this.finalState)) return 'state-mismatch'
    if (
      hidden(last?.blind ?? [], from, to) ||
      hidden(one?.blind ?? [], from, to) ||
      hidden(this.losses, from, to)
    )
      return 'visibility-loss'
    if (last && !one && conflictingRest(this.checks, last.after, Math.max(last.to, last.reverseTo), to))
      return 'conflicting-rest'
    return 'joined'
  }

  joined(last, one) {
    return this.joinReason(last, one) === 'joined'
  }

  /** The longest consistent run of confirmed turns, in order. */
  chain() {
    const list = this.confirmed
      .filter((one) => this.eligible(one))
      .sort((a, b) => a.from + a.to - b.from - b.to)
    let best = null
    for (const [i, one] of list.entries()) {
      const after = Math.max(this.startMs, ...this.losses.filter((b) => b.to <= one.from).map((b) => b.to))
      one.recovery = recoveryTime(this.checks, one, after)
      one.score = this.joined(null, one) ? 0.5 : one.recovery == null ? -Infinity : 0
      one.back = null
      for (let j = 0; j < i; j++) {
        const last = list[j]
        if (last.to > one.from + SLACK_MS) continue
        if (!this.joined(last, one) && (one.recovery == null || one.recovery <= last.to)) continue
        const score = last.score + (last.after === one.before ? 0.5 : 0)
        if (score > one.score) Object.assign(one, { score, back: last })
      }
      if (one.score === -Infinity) continue
      one.score += one.moves.length
      const total = one.score + (one.after === this.finalState ? 0.5 : 0)
      if (!best || total > best.total) best = { total, one }
    }
    const chain = []
    for (let one = best?.one; one; one = one.back) chain.unshift(one)
    return chain
  }

  relative(ms) {
    const elapsedMs = Math.round(this.endMs - this.startMs)
    return Math.max(0, Math.min(elapsedMs, Math.round(ms - this.startMs)))
  }

  // For diagnostics only: when each direction read the turns of a chain, and
  // what else its last finished reading held.
  spans(chain) {
    const span = ({ from, to, sources }) => ({
      fromMs: this.relative(from),
      toMs: this.relative(to),
      by: [...sources],
    })
    const canceled = (loops) => ({
      total: loops.length,
      guessed: loops.filter((c) => c.guessed).length,
      list: loops.slice(0, MAX_CANCELED).map((c) => ({
        moves: c.steps.map(({ face, q }) => FACES[face] + (q === 3 ? "'" : '')).join(' '),
        ...span(c),
        guessed: c.guessed,
      })),
    })
    return {
      total: chain.length,
      // Read by this direction alone, and missing from the chain whoever read it.
      once: [0, 1].map((side) => this.unmatched(side, this.confirmed)),
      unlogged: [0, 1].map((side) => this.unmatched(side, chain)),
      longWay: [0, 1].map((side) => this.longWay(side)),
      canceled: [0, 1].map((side) => this.canceled(side)).map((loops) => loops && canceled(loops)),
      list: chain.slice(0, MAX_LISTED).map(({ moves, read }) => ({
        moves: moves.map((m) => m.move).join(' '),
        forward: span(read[0]),
        backward: span(read[1]),
      })),
    }
  }

  // How many turns of that reading took more quarter turns than needed, as U U U
  // for U'. The log then has fewer turns of the layer than this direction read.
  longWay(side) {
    const needed = ({ moves }) => moves.reduce((n, { move }) => n + (move.endsWith('2') ? 2 : 1), 0)
    const last = this.traces[side].at(-1)
    return last ? last.list.filter((t) => t.read[side].steps.length > needed(t)).length : null
  }

  // Inspect an already selected chain without rescoring or mutating it.
  // Windows include the adjacent turns, unlike the gap boundaries in replay.
  explain(chain) {
    let firstRejected = null
    let lastRejected = null
    let final
    for (let i = 0; i <= chain.length; i++) {
      const last = chain[i - 1]
      const one = chain[i]
      const reason = chain.length ? this.joinReason(last, one) : 'empty-chain'
      if (reason === 'joined' && one) continue
      const from = last?.from ?? this.startMs
      const to = one?.to ?? this.endMs
      const boundary = {
        reason,
        index: i,
        fromMs: this.relative(from),
        toMs: this.relative(to),
      }
      // A one-sided bridge veto may only be in a local trace. Report a
      // measured interval only when the persistent losses also overlap.
      let loss
      for (const b of this.losses) if (overlaps(b, from, to) && (!loss || b.from < loss.from)) loss = b
      if (loss) boundary.firstLoss = { fromMs: this.relative(loss.from), toMs: this.relative(loss.to) }
      if (reason !== 'joined') {
        firstRejected ??= boundary
        lastRejected = boundary
      }
      if (!one) final = boundary
    }
    return { firstRejected, lastRejected, final }
  }

  // For diagnostics only: what the log would hold if the analysis ended now, and
  // the turns read from both directions that it would leave out.
  standing() {
    const chain = this.chain()
    const { firstRejected } = this.explain(chain)
    let gaps = chain.length ? 0 : 1
    if (chain.length)
      for (let i = 0; i <= chain.length; i++) if (!this.joined(chain[i - 1], chain[i])) gaps++
    // Until both directions have reported to the end, the log ends in a gap.
    if (!gaps && this.awaitingFinal) gaps = 1
    const confirmed = turnCount(chain)
    const totals = Object.entries(lost(this, chain)).map(([kind, { total }]) => [kind, total])
    return {
      ...{ confirmed, gaps, verified: !gaps, firstRejected, dropped: this.dropped(chain) },
      lost: Object.fromEntries(totals),
    }
  }

  // The chain needs a join to the start, or a rest that both directions saw. This
  // groups the other confirmed turns into runs that join up among themselves. A
  // rival run overlaps turns of the chain, so it cannot be logged beside them.
  dropped(chain) {
    const used = new Set(chain)
    const left = this.confirmed.filter((one) => !used.has(one))
    const runs = []
    for (const one of left
      .filter((one) => this.eligible(one))
      .sort((a, b) => a.from + a.to - b.from - b.to)) {
      const fits = (run) => run.at(-1).to <= one.from + SLACK_MS && this.joined(run.at(-1), one)
      const run = runs.findLast(fits)
      if (run) run.push(one)
      else runs.push([one])
    }
    const list = runs.map((run) => {
      // Sorted by their middles, so a later turn of the run can start before the first.
      const [from, to] = [Math.min(...run.map((t) => t.from)), Math.max(...run.map((t) => t.to))]
      const rival = chain.some((t) => overlaps(t, from, to))
      return { turns: turnCount(run), fromMs: this.relative(from), toMs: this.relative(to), rival }
    })
    return {
      runs: list.length,
      turns: list.reduce((n, r) => n + r.turns, 0),
      // Confirmed before a later report showed a loss of the cube that rules them out.
      voided: turnCount(left.filter((one) => !this.eligible(one))),
      fromMs: list.length ? Math.min(...list.map((r) => r.fromMs)) : null,
      toMs: list.length ? Math.max(...list.map((r) => r.toMs)) : null,
      list: list.slice(0, MAX_DROPPED),
    }
  }

  complete(chain = this.chain()) {
    return this.explain(chain).firstRejected === null
  }

  // What single readings saw between two confirmed turns. A reading that joins
  // both sides comes first, but it is still only a suggestion.
  between(before, after) {
    const from = before?.to ?? this.startMs
    const to = after?.from ?? this.endMs
    const start = before?.after ?? this.initialState
    const goal = after?.before ?? this.finalState
    const inside = this.latest.flat().map((list) => {
      const i = list.findIndex((t) => t.before === start && t.from >= from - SLACK_MS)
      const j = list.findLastIndex((t) => t.after === goal && t.to <= to + SLACK_MS)
      if (i < 0) return { rank: 0 }
      if (j >= i) return { span: list.slice(i, j + 1), rank: 3 }
      return { span: list.slice(i).filter((t) => t.to <= to + SLACK_MS), rank: 2 }
    })
    const [best, next] = inside.filter((r) => r.rank >= 2).sort((a, b) => b.rank - a.rank)
    if (!best || best.rank === 3 || !next) return best?.span ?? []
    // Nothing fixes the far side, so keep only what two readings share.
    const end = best.span.findIndex((t, i) => t.after !== next.span[i]?.after)
    return end < 0 ? best.span : best.span.slice(0, end)
  }

  /** Replay events and suggestions. Spans read only once stay open gaps. */
  events(options) {
    const result = this.replay(options)
    const { events } = result
    const finish = events.at(-1)
    // Agreement on every move so far is still provisional on worker
    // failure, cancellation or timeout. Keep the moves and open the tail.
    if (this.awaitingFinal && finish.verified) {
      finish.verified = false
      const lastConfirmedIndex = events.length - 2
      const atMs = events[lastConfirmedIndex].atMs
      events.splice(-1, 0, { type: 'gap', atMs, reason: 'Search did not finish', lastConfirmedIndex })
    }
    return result
  }

  replay({ initialSource = 'scan', source }) {
    const chain = this.chain()
    const elapsedMs = Math.round(this.endMs - this.startMs)
    const events = []
    const suggestions = []
    let latest = 0
    const at = (ms) => {
      latest = Math.max(latest, Math.min(elapsedMs, Math.round(ms - this.startMs)))
      return latest
    }
    const add = (type, ms, rest) => events.push({ type, atMs: at(ms), ...rest })
    let pose = chain.length ? poseAt(chain[0].poses, this.startMs) : 'URFDLB'
    add('pose', this.startMs, { source: initialSource, pose, rotation: null })
    const showPoses = (poses, to) => {
      for (const p of poses)
        if (p.atMs - this.startMs > latest && p.atMs <= to && p.pose !== pose) {
          add('pose', p.atMs, { pose: p.pose, rotation: rotationBetween(pose, p.pose) ?? 'view' })
          pose = p.pose
        }
    }
    const open = (before, after) => {
      const reason = 'Turns not seen from both directions'
      // Begin at the logged completion. Reusing the forward fit here can
      // leave an unmarked interval when the two directions differed.
      add('gap', this.startMs + latest, { reason, lastConfirmedIndex: events.length - 1 })
      const gapMs = latest
      for (const { from, to, moves: list } of this.between(before, after)) {
        const begin = Math.max(gapMs, Math.round(from - this.startMs))
        const end = Math.max(begin, Math.min(elapsedMs, Math.round(to - this.startMs)))
        suggestions.push({ from: begin, to: end, moves: list.map((m) => m.move) })
      }
    }
    for (const [i, one] of chain.entries()) {
      const last = chain[i - 1]
      if (!this.joined(last, one)) {
        open(last, one)
        pose = poseAt(one.poses, one.recovery)
        add('recovery', one.recovery, { source: 'offline', state: one.before, pose })
      }
      const afterLoss = this.losses.some((b) => b.to <= one.from)
      const next = chain[i + 1]?.from ?? this.endMs
      const beforeLoss = this.losses.some((b) => b.from >= one.to && b.from < next)
      for (const [index, part] of one.moves.entries()) {
        const { move } = part
        // A forward fit can settle late as the view disappears. At the
        // gap boundary combine materially different but compatible times.
        const reverse = one.reverseTimes[index]
        const spread = Math.abs(part.to - reverse)
        const combine = afterLoss || (beforeLoss && spread >= CLEAR_MS && spread <= MAX_INTERVAL_MS)
        const to = combine ? (part.to + reverse) / 2 : part.to
        showPoses(one.poses, to)
        add('move', to, { move, source: 'offline' })
      }
      if (i === chain.length - 1 && !this.awaitingFinal && this.joined(one)) {
        // The first matching progress trace may predate the final regrip.
        const final = this.traces[0].findLast(({ list }) => list.length && alike(list.at(-1), one))
        showPoses(final?.trace.poses ?? one.poses, this.endMs)
      }
    }
    const join = { ...this.explain(chain), turns: this.spans(chain), lost: lost(this, chain) }
    const verified = join.firstRejected === null
    if (join.final.reason !== 'joined') {
      open(chain.at(-1))
      const recovery = terminalRecovery(this, this.startMs + latest)
      if (recovery) {
        const { atMs, state, pose } = recovery
        add('recovery', atMs, { source: 'offline', state, pose })
      }
    }
    events.push({ type: 'finish', atMs: elapsedMs, source, verified })
    return { events, suggestions, elapsedMs, join }
  }
}
