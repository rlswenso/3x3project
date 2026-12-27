// Compare what the forward and the backward searches read. The search follows
// visible stickers, so after a misreading it can be drawn back to the true
// state along a wrong route. Ending solved, or meeting once, therefore only
// proves states. A turn counts when both directions saw it take the cube from
// the same state to the same state at the same time. While the cube is covered
// both would infer the same shortest route, so nothing counts there.
import { FACES, SOLVED, turn } from '../../cube.js'
import { rotationBetween } from '../../tracking/pose.js'
import { disputed, rejoin } from './bridge.js'
import { CLEAR_MS, MAX_INTERVAL_MS, recoveryTime } from './recovery.js'
import { layers, moves, runs } from './turns.js'

// Successive turns may overlap a little because their boundaries are blurred.
const SLACK_MS = 150
// The same turn can look earlier or later while a hand hides its layer.
const MATCH_MS = 600

/** The turns of a trace, folded per axis, with the state on either side. */
export function turnsOf({ steps, poses, blind = [] }, start, backward = false) {
  let state = start
  if (backward)
    for (const { face, prime } of steps.toReversed())
      for (const l of layers(face, 1 - prime)) state = turn(state, FACES[l.face] + (l.q === 3 ? "'" : ''))
  const quarters = steps.flatMap(({ face, prime, from, to }, step) =>
    layers(face, prime).map((l) => ({ ...l, from, to, step })),
  )
  // A turn in sight must not be combined with a guessed turn on the
  // same axis under the cover, even if together they cancel. A step
  // starting on the first frame back can explain the loss itself.
  // Keep it separate from the later, clearly visible turns.
  const groups = []
  let previous
  for (const q of quarters) {
    const region = blind.reduce((n, b) => n + Number(q.from > b.to) + Number(q.to > b.from), 0)
    if (previous !== region) groups.push([])
    groups.at(-1).push(q)
    previous = region
  }
  return groups.flatMap(runs).map((run) => {
    const before = state
    const list = moves([run])
    for (const { move } of list) state = turn(state, move)
    const { from, to, first } = run
    return { before, after: state, from, to, first, moves: list, poses, blind }
  })
}

export const together = (a, b) => Math.max(a.from, b.from) <= Math.min(a.to, b.to) + MATCH_MS
const alike = (a, b) => a.before === b.before && a.after === b.after && together(a, b)
const hidden = (blind, from, to) => blind.some((b) => b.from < to && b.to > from)
const poseAt = (poses, ms) => (poses.findLast((p) => p.atMs <= ms) ?? poses[0]).pose

export class Readings {
  constructor({ initialState, startMs, endMs }) {
    // The backward search assumes a solved finish unless the clip shows another.
    Object.assign(this, { initialState, startMs, endMs, finalState: SOLVED })
    this.known = [new Map(), new Map()]
    this.confirmed = []
    this.checks = [new Map(), new Map()]
    this.losses = []
    this.latest = [[], []]
    this.traces = [[], []]
    this.tried = new Set()
  }

  read(trace, backward) {
    return turnsOf(trace, backward ? this.finalState : this.initialState, backward)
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
    return one.moves.every(({ to }, i) => Math.abs(to - one.reverseTimes[i]) <= MAX_INTERVAL_MS)
  }

  /** Add one trace. Returns whether any turn was newly confirmed. */
  add(trace, backward, joined = false) {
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
    const once = !joins.every(Boolean)
    for (const [side, own] of [span.forward, span.backward].entries()) {
      const inside = traces[joins[side] ? side : 1 - side]
      const trace = rejoin(own.trace, span.cuts[side], inside, span, once)
      // A one-sided bridge adds a local veto, not a physical occlusion.
      this.add(trace, !!side, true)
      this.finish(trace, !!side)
    }
    return true
  }

  // Whether the cube stayed in sight from one confirmed turn to the next, or
  // from the start and to the end of the solve, without a change in between.
  joined(last, one) {
    const from = last?.from ?? this.startMs
    const to = one?.to ?? this.endMs
    return (
      (last?.after ?? this.initialState) === (one?.before ?? this.finalState) &&
      !hidden(last?.blind ?? [], from, to) &&
      !hidden(one?.blind ?? [], from, to) &&
      !hidden(this.losses, from, to)
    )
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

  complete(chain = this.chain()) {
    return (
      chain.length > 0 &&
      chain.every((one, i) => this.joined(chain[i - 1], one)) &&
      this.joined(chain.at(-1))
    )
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
    const verified = this.complete(chain)
    if (!verified && (!chain.length || !this.joined(chain.at(-1)))) open(chain.at(-1))
    events.push({ type: 'finish', atMs: elapsedMs, source, verified })
    return { events, suggestions, elapsedMs }
  }
}
