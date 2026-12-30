// Compare what the forward and the backward searches read. The search follows
// visible stickers, so after a misreading it can be drawn back to the true
// state along a wrong route. Ending solved, or meeting once, therefore only
// proves states. A turn counts when both directions saw it take the cube from
// the same state to the same state at the same time. While the cube is covered
// both would infer the same shortest route, so nothing counts there.
import { FACES, SOLVED, turn } from '../../cube.js'
import { rotationBetween } from '../../tracking/pose.js'
import { disputed, rejoin } from './bridge.js'
import {
  CLEAR_MS,
  MAX_INTERVAL_MS,
  conflictingRest,
  recoveryTime,
  terminalRecovery,
  timedAlike,
} from './recovery.js'
import { layers, moves, runs } from './turns.js'

// Successive turns may overlap a little because their boundaries are blurred.
export const SLACK_MS = 150
// The same turn can look earlier or later while a hand hides its layer.
export const MATCH_MS = 600
// Turns in a row that both searches must agree on to resume without a rest.
const RESUME_TURNS = 3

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

/** The turns of a trace, folded per axis, with the state on either side. */
export function turnsOf({ steps, poses, blind = [], checks = [] }, start, backward = false) {
  let state = start
  if (backward) for (const { face, prime } of steps.toReversed()) state = follow(state, face, 1 - prime)
  // A turn in sight must not be combined with a guessed turn on the
  // same axis under the cover, even if together they cancel. A step
  // starting on the first frame back can explain the loss itself.
  // Keep it separate from the later, clearly visible turns.
  const groups = []
  let group, previous
  let before = state
  for (const [i, step] of steps.entries()) {
    const { face, prime, from, to } = step
    const region = blind.reduce((n, b) => n + Number(from > b.to) + Number(to > b.from), 0)
    if (previous !== region || losesTurns(group.at(-1), step, before, checks)) groups.push((group = []))
    runs(
      layers(face, prime).map((l) => ({ ...l, from, to, step: i })),
      group,
    )
    previous = region
    before = follow(before, face, prime)
  }
  return groups.flat().map((run) => {
    const before = state
    const list = moves([run])
    for (const { move } of list) state = turn(state, move)
    const { from, to, first, last } = run
    return { before, after: state, from, to, first, last, moves: list, poses, blind }
  })
}

// Whether folding drops any quarter turn that the search read.
function dropsTurns(trace, start, backward) {
  const read = trace.steps.reduce((n, { face, prime }) => n + layers(face, prime).length, 0)
  const kept = turnsOf(trace, start, backward).flatMap((t) => t.moves)
  return kept.reduce((n, { move }) => n + (move.endsWith('2') ? 2 : 1), 0) < read
}

// Whether some layer turned further in these steps than it ended up turned.
// A slice is left out. It often stands for the last bit of a single turn.
const undone = (steps) =>
  [...FACES].some((_, face) => {
    const own = steps.filter((s) => s.face === face)
    const q = own.reduce((n, { prime }) => n + (prime ? 3 : 1), 0) % 4
    return own.length > (q === 3 ? 1 : q)
  })

export const together = (a, b) => Math.max(a.from, b.from) <= Math.min(a.to, b.to) + MATCH_MS
const alike = (a, b) => a.before === b.before && a.after === b.after && together(a, b)
const overlaps = (b, from, to) => b.from < to && b.to > from
const hidden = (blind, from, to) => blind.some((b) => overlaps(b, from, to))
const poseAt = (poses, ms) => (poses.findLast((p) => p.atMs <= ms) ?? poses[0]).pose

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
    this.latest = [[], []]
    this.traces = [[], []]
    this.current = []
    this.tried = new Set()
  }

  read(trace, backward) {
    return turnsOf(trace, backward ? this.finalState : this.initialState, backward)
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
  observe({ blind = [], checks = [] }, backward) {
    for (const { from, to } of blind) {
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
    // The edge of the next cover can look like the start of a turn.
    if (hidden(this.losses, one.from, Math.max(one.to, one.reverseTo) + MAX_INTERVAL_MS)) return false
    return one.moves.every(({ to }, i) => Math.abs(to - one.reverseTimes[i]) <= MAX_INTERVAL_MS)
  }

  /** Add one trace. Returns whether any turn was newly confirmed. */
  add(trace, backward, joined = false) {
    if (backward && !joined) this.noteEndView(trace.endView)
    if (!joined) this.observe(trace, backward)
    const own = this.known[+backward]
    const other = this.known[+!backward]
    const list = this.read(trace, backward)
    this.current[+backward] = { trace, list }
    let news = false
    for (const one of list) {
      // A guessed bridge step cannot corroborate another reading or
      // crowd out a later observation at the same time.
      if (hidden(one.blind, one.from, one.to)) continue
      const key = one.before + one.after
      const same = own.get(key) ?? []
      if (
        same.some(
          (k) =>
            k.from === one.from &&
            k.to === one.to &&
            k.moves.length === one.moves.length &&
            k.moves.every((m, i) => m.to === one.moves[i]?.to && m.move === one.moves[i]?.move) &&
            k.blind.length === one.blind.length &&
            k.blind.every((b, i) => b.from === one.blind[i].from && b.to === one.blind[i].to),
        )
      )
        continue
      own.set(key, [...same, one])
      for (const match of other.get(key) ?? []) {
        if (!alike(match, one)) continue
        const blind = [...match.blind, ...one.blind]
        if (hidden(blind, Math.min(match.from, one.from), Math.max(match.to, one.to))) continue
        const reverse = backward ? one : match
        const forward = backward ? match : one
        const pair = {
          ...forward,
          blind,
          reverseFrom: reverse.from,
          reverseTo: reverse.to,
          reverseTimes: forward.moves.map(({ move }) => reverse.moves.find((m) => m.move === move)?.to),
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
    const list = this.read(trace, backward)
    this.latest[+backward].push(list)
    this.traces[+backward].push({ trace, list })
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
      if (trace) this.observe(trace, !!side)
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
      const inside = traces[joins[side] ? side : 1 - side]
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
    if (last?.cutAfter || one?.cutBefore) return 'dropped-turns'
    if (last && !one && conflictingRest(this.checks, last.after, Math.max(last.to, last.reverseTo), to))
      return 'conflicting-rest'
    return 'joined'
  }

  joined(last, one) {
    return this.joinReason(last, one) === 'joined'
  }

  // The steps of each reading from one confirmed turn to another, where it has
  // both. The same turn made twice in a row can match, so take the closest.
  stepsOf(pick) {
    return [0, 1].flatMap((side) =>
      [...this.traces[side], this.current[side] ?? []].flat().flatMap(({ trace, list }) => {
        const find = (one) => {
          const [from, to] = side ? [one.reverseFrom, one.reverseTo] : [one.from, one.to]
          const off = (t) => Math.abs(t.from - from) + Math.abs(t.to - to)
          return list.filter((t) => alike(t, one)).sort((a, b) => off(a) - off(b))[0]
        }
        const range = pick(find, trace.steps.length)
        return range ? [trace.steps.slice(...range)] : []
      }),
    )
  }

  // A turn and its inverse leave no trace in the states, so the turns on either
  // side still join. If any search read such a pair there, both may have
  // happened. A search that saw nothing does not disprove it. Only confirming
  // the pair does, as the turns beside it are then no longer neighbors.
  dropsBetween(last, one) {
    return this.stepsOf((find, end) => {
      const a = last && find(last)
      const b = one && find(one)
      return (last && !a) || (one && !b) ? null : [a ? a.last + 1 : 0, b ? b.first : end]
    }).some(undone)
  }

  // The same inside one turn. U2 U' reaches the state of U, by another route.
  dropsInside(one) {
    return this.stepsOf((find) => {
      const t = find(one)
      return t && [t.first, t.last + 1]
    }).some(undone)
  }

  // Without a rest, agreement can resume the log at the first turn's start.
  // Check that start here. The chain must still join the full run of turns.
  agreedStart(first) {
    const start = Math.min(first.from, first.reverseFrom)
    if (!timedAlike(first) || !this.losses.some((b) => b.to <= start)) return null
    // A step on the first frames back can be a guess that explains the cover.
    if (hidden(this.losses, start - MAX_INTERVAL_MS, start)) return null

    return start
  }

  /**
   * The longest consistent run of confirmed turns, in order. A turn that hides
   * others still scores and links its neighbors here. Otherwise a path that
   * misses the pair, or a wrong one, could win. What the log cannot show is
   * taken out afterwards.
   */
  chain() {
    return this.shown(this.route())
  }

  route() {
    const list = this.confirmed
      .filter((one) => this.eligible(one))
      .sort((a, b) => a.from + a.to - b.from - b.to)
    // Keep the best path for each number of joined turns still needed to
    // prove a resume. Only a path with none left can end or cross another gap.
    const paths = []
    let best = null
    for (const [i, one] of list.entries()) {
      const after = Math.max(this.startMs, ...this.losses.filter((b) => b.to <= one.from).map((b) => b.to))
      const rest = recoveryTime(this.checks, one, after)
      const recovery = rest ?? this.agreedStart(one)
      const needed = rest == null ? RESUME_TURNS - 1 : 0
      const ending = []
      paths.push(ending)
      const keep = (remaining, priorScore, back) => {
        const score = priorScore + one.moves.length
        if (!ending[remaining] || score > ending[remaining].score)
          ending[remaining] = { one, score, back, rest, recovery }
      }
      if (this.joined(null, one)) keep(0, 0.5, null)
      else if (recovery != null) keep(needed, 0, null)
      for (let j = 0; j < i; j++) {
        const last = list[j]
        if (last.to > one.from + SLACK_MS) continue
        if (this.joined(last, one)) {
          for (const [remaining, path] of paths[j].entries())
            if (path) keep(Math.max(0, remaining - 1), path.score + 0.5, path)
        } else {
          const path = paths[j][0]
          if (path && recovery != null && recovery > last.to)
            keep(needed, path.score + (last.after === one.before ? 0.5 : 0), path)
        }
      }
      const path = ending[0]
      if (!path) continue
      const total = path.score + (one.after === this.finalState ? 0.5 : 0)
      if (!best || total > best.total) best = { total, path }
    }
    const route = []
    for (let path = best?.path; path; path = path.back) route.unshift(path)
    return route
  }

  // Leave out turns that hide others. They and dropped pairs also do not count
  // towards the turns that prove a resume. Without that proof, leave out all
  // turns up to the next rest or the next turn that starts enough of them.
  // This only takes turns away, so it cannot bring in a wrong one.
  shown(route) {
    const left = route.map(({ one }) => this.dropsInside(one))
    const follows = (i) => {
      const [last, next] = [route[i - 1].one, route[i]?.one]
      return next && !left[i] && this.joined(last, next) && !this.dropsBetween(last, next)
    }
    const chain = []
    let proven = true
    let cutBefore = false
    for (const [i, { one, rest, recovery }] of route.entries()) {
      let at = rest
      if (!this.joined(route[i - 1]?.one, one)) proven = false
      if (!proven) {
        let turns = left[i] ? 0 : 1
        while (turns && turns < RESUME_TURNS && follows(i + turns)) turns++
        if (turns === RESUME_TURNS) at = recovery
        proven = at != null
      }
      if (proven && !left[i]) {
        chain.push({ ...one, recovery: at, cutBefore })
        cutBefore = false
        continue
      }
      // What is left can still join, also to the start or the end of the
      // solve, so mark the gap on both sides.
      cutBefore = true
      if (chain.length) chain.at(-1).cutAfter = true
    }
    return chain
  }

  // Inspect an already selected chain without rescoring or mutating it.
  // Windows include the adjacent turns, unlike the gap boundaries in replay.
  explain(chain) {
    const elapsedMs = Math.round(this.endMs - this.startMs)
    const relative = (ms) => Math.max(0, Math.min(elapsedMs, Math.round(ms - this.startMs)))
    let firstRejected = null
    let lastRejected = null
    let final
    for (let i = 0; i <= chain.length; i++) {
      const last = chain[i - 1]
      const one = chain[i]
      let reason = chain.length ? this.joinReason(last, one) : 'empty-chain'
      if (reason === 'joined' && this.dropsBetween(last, one)) reason = 'dropped-turns'
      if (reason === 'joined' && one) continue
      const from = last?.from ?? this.startMs
      const to = one?.to ?? this.endMs
      const boundary = {
        reason,
        index: i,
        fromMs: relative(from),
        toMs: relative(to),
      }
      // A one-sided bridge veto may only be in a local trace. Report a
      // measured interval only when the persistent losses also overlap.
      let loss
      for (const b of this.losses) if (overlaps(b, from, to) && (!loss || b.from < loss.from)) loss = b
      if (loss) boundary.firstLoss = { fromMs: relative(loss.from), toMs: relative(loss.to) }
      if (reason !== 'joined') {
        firstRejected ??= boundary
        lastRejected = boundary
      }
      if (!one) final = boundary
    }
    return { firstRejected, lastRejected, final }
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
      const span = list.slice(i).filter((t) => t.to <= to + SLACK_MS && !(after && alike(t, after)))
      return { span, rank: 2 }
    })
    const [best, next] = inside.filter((r) => r.rank >= 2).sort((a, b) => b.rank - a.rank)
    if (!best || best.rank === 3 || !next) return best?.span ?? []
    // Nothing fixes the far side, so keep only what two readings share.
    const end = best.span.findIndex((t, i) => t.after !== next.span[i]?.after)
    return end < 0 ? best.span : best.span.slice(0, end)
  }

  /**
   * Replay events and suggestions. Spans read only once stay open gaps. A last
   * gap stays open at least until openMs, on the clock of the log.
   */
  events(options, chain = this.chain(), openMs = 0) {
    const result = this.replay(options, chain, openMs)
    const { events, join } = result
    const finish = events.at(-1)
    // Agreement on every move so far is still provisional on worker
    // failure, cancellation or timeout. Keep the moves and open the tail, also
    // when a turn that was left out has already opened a gap before it.
    const closed = finish.verified || (join.final.reason === 'joined' && this.leavesOut(chain))
    if (this.awaitingFinal && closed) {
      finish.verified = false
      const lastConfirmedIndex = events.length - 2
      const atMs = events[lastConfirmedIndex].atMs
      events.splice(-1, 0, { type: 'gap', atMs, reason: 'Search did not finish', lastConfirmedIndex })
    }
    return result
  }

  /** Whether the log lacks agreed turns, a pair that a search read, or a cut. */
  leavesOut(chain = this.chain()) {
    return (
      chain.length < this.route().length ||
      chain.some(({ cutBefore, cutAfter }) => cutBefore || cutAfter) ||
      [...chain, undefined].some((one, i) => {
        const last = chain[i - 1]
        return this.joined(last, one) && this.dropsBetween(last, one)
      })
    )
  }

  replay({ initialSource = 'scan', source }, chain, openMs) {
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
      if (!this.joined(last, one) || this.dropsBetween(last, one)) {
        open(last, one)
        // Dropped turns change no state, so the next turn proves the state
        // it starts from even when no rest was seen.
        const recovery = one.recovery ?? one.from
        pose = poseAt(one.poses, recovery)
        add('recovery', recovery, { source: 'offline', state: one.before, pose })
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
    const join = this.explain(chain)
    const verified = join.firstRejected === null
    if (join.final.reason !== 'joined') {
      open(chain.at(-1))
      // Do not jump to the end state from before a turn that was left out.
      const last = this.route().at(-1)?.one.from ?? this.startMs
      const recovery = terminalRecovery(this, Math.max(this.startMs + Math.max(latest, openMs), last))
      if (recovery) {
        const { atMs, state, pose } = recovery
        add('recovery', atMs, { source: 'offline', state, pose })
      }
    }
    events.push({ type: 'finish', atMs: elapsedMs, source, verified })
    return { events, suggestions, elapsedMs, join }
  }
}
