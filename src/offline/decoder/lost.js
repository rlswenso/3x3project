// For statistics only: what the log leaves out without a word. No rule uses this.
// Turns that a loss of the cube rules out come in two kinds. Voided ones had been
// confirmed before a later report showed the loss. Unpaired ones were read by both
// directions too, but the loss was already known, so they never counted.
// A dropped pair is a turn and its undoing that folding takes for a layer springing
// back, or a longer loop such as four quarter turns.
import { FACES, turn } from '../../cube.js'
import { alike, hidden, SLACK_MS, sourcesOf, together } from './readings.js'
import { CLEAR_MS } from './recovery.js'

// The most items each list names. The totals count all of them.
const MAX_LOST = 100

const turnCount = (list) => list.reduce((n, t) => n + t.moves.length, 0)
const spanOf = (steps) => ({
  from: Math.min(...steps.map((s) => s.from)),
  to: Math.max(...steps.map((s) => s.to)),
})
const nameOf = ({ face, q }) => FACES[face] + (q === 3 ? "'" : '')
const notation = (steps) => steps.map(nameOf).join(' ')

// The quarter turns of a move, with the state before each. A half turn can go
// either way round, so it has two such lists.
function ways({ move, from, to }, before) {
  const face = FACES.indexOf(move[0])
  const way = (q, count) => {
    const list = [{ face, q, before, from, to }]
    if (count > 1) list.push({ ...list[0], before: turn(before, nameOf(list[0])) })
    return list
  }
  return move.endsWith('2') ? [way(1, 2), way(3, 2)] : [way(move.endsWith("'") ? 3 : 1, 1)]
}
const quartersOf = ({ moves, before }) => moves.flatMap((m) => ways(m, before).flat())

// Whether two states are equal but for the layer opposite this one. Both layers can
// turn in one run, and searches may read them in another order.
function beside(a, b, face) {
  const other = FACES[(face + 3) % 6]
  for (let i = 0; i < 4; i++, a = turn(a, other)) if (a === b) return true
  return false
}
const near = (a, b) => a.from <= b.to + SLACK_MS && b.from <= a.to + SLACK_MS
const sameQuarter = (a, b) =>
  a.face === b.face && a.q === b.q && near(a, b) && beside(a.before, b.before, a.face)

// Turns accounted for so far. A loss can split one run into several turns, and a half
// turn into two quarter turns, so compare quarter by quarter.
class Held {
  constructor(turns) {
    this.turns = []
    this.quarters = []
    turns.forEach((t) => this.add(t))
  }

  add(one) {
    this.turns.push(one)
    this.quarters.push(...quartersOf(one))
  }

  /** The moves of a turn that are not among these, a half turn perhaps as one quarter. */
  missing(one) {
    if (this.turns.some((t) => alike(t, one))) return []
    return one.moves.flatMap((m) => {
      const [left] = ways(m, one.before)
        .map((way) => way.filter((a) => !this.quarters.some((b) => sameQuarter(a, b))))
        .sort((a, b) => a.length - b.length)
      return left.length ? [{ ...m, move: left.length > 1 ? m.move : nameOf(left[0]) }] : []
    })
  }

  /** The part of each turn that was not there before, none of it twice. */
  claim(list) {
    return list.flatMap((one) => {
      const moves = this.missing(one)
      this.add(one)
      return moves.length ? [{ ...one, moves }] : []
    })
  }
}

// Why a pair of readings cannot count, and which search first reported that loss.
function ruledOut({ losses, lossReports }, one) {
  const from = Math.min(one.from, one.reverseFrom)
  const to = Math.max(one.to, one.reverseTo)
  const covered = hidden(losses, from, to)
  const first = lossReports.find((b) => (covered ? b.from < to && b.to > from : b.to <= one.from))
  return {
    reason: covered ? 'covered' : 'times apart',
    lostBy: first ? { stage: first.stage, by: first.by } : null,
  }
}

// Turns both directions read in finished searches, but never clear of a loss. Where
// only one direction could read a span again, both traces hold that one reading.
function unpaired(readings) {
  const own = (t, side) => t.read[side].sources.every((s) => s.startsWith(['forward', 'backward'][side]))
  const found = []
  for (const forward of readings.traces[0])
    for (const backward of readings.traces[1])
      for (const f of forward.list)
        for (const b of backward.list) {
          if (!alike(f, b) || !own(f, 0) || !own(b, 1)) continue
          const one = {
            ...f,
            stage: Math.max(forward.stage, backward.stage),
            reverseFrom: b.from,
            reverseTo: b.to,
            reverseTimes: f.moves.map(({ move }) => b.moves.find((m) => m.move === move)?.to),
          }
          // Otherwise the span around it stayed open for a dropped pair, not for a loss.
          if (!readings.eligible(one)) found.push(one)
        }
  return found
}

// Which quarter turns of one layer, as one search read them, the log holds. Both are
// in order of time, so match as many as possible in order, the nearest ones.
function matched(read, log) {
  const middle = (s) => (s.from + s.to) / 2
  const best = Array.from({ length: read.length + 1 }, () => Array(log.length + 1).fill(0))
  const worth = (i, j) =>
    read[i].q === log[j].q && near(read[i], log[j])
      ? 1 - Math.abs(middle(read[i]) - middle(log[j])) / 1e9
      : -1
  for (let i = read.length - 1; i >= 0; i--)
    for (let j = log.length - 1; j >= 0; j--)
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], best[i + 1][j + 1] + worth(i, j))
  const found = []
  for (let i = 0, j = 0; i < read.length && j < log.length;)
    if (best[i][j] === best[i + 1][j]) i++
    else if (best[i][j] === best[i][j + 1]) j++
    else {
      found.push(read[i++])
      j++
    }
  return found
}

// The loops of one finished search that the log holds after all, as another search
// kept them. A turn that this search kept itself cannot stand for a dropped one.
function logged({ list, canceled }, side, turns) {
  const order = (steps) => steps.toSorted((a, b) => a.from + a.to - b.from - b.to)
  const steps = (list) => list.flatMap((t) => t.read[side].steps)
  const read = order([...steps(list), ...canceled.flatMap((loop) => loop.steps)])
  const log = order(steps(turns))
  const held = new Set(
    FACES.split('').flatMap((_, face) => {
      const own = (list) => list.filter((s) => s.face === face)
      return matched(own(read), own(log))
    }),
  )
  return canceled.filter((loop) => loop.steps.every((s) => held.has(s)))
}

// The loops that finished searches dropped and the log lacks. Several searches can
// drop the same one. Within one search, two loops are never the same. A slice moves
// two layers in one step, so if any search read one, its two loops are one pair.
function pairs({ traces, losses, checks }, turns) {
  const found = []
  for (const side of [0, 1])
    for (const entry of traces[side]) {
      const { trace, canceled, stage } = entry
      if (!canceled.length) continue
      const held = logged(entry, side, turns)
      const free = new Set(found)
      const own = []
      for (const loop of canceled) {
        const { steps, between } = loop
        const moves = notation(steps)
        const at = spanOf(steps)
        const apart = (p) => Math.abs(p.from - at.from)
        let pair = [...free]
          .filter((p) => p.moves === moves && together(p, at))
          .reduce((best, p) => (best && apart(best) <= apart(p) ? best : p), null)
        if (pair) free.delete(pair)
        else {
          pair = { moves, ...at, steps, held: true, guessed: true, lostBy: [], rest: [false, false] }
          pair.group = pair
          found.push(pair)
        }
        pair.held &&= held.includes(loop)
        pair.guessed &&= hidden([...(trace.blind ?? []), ...losses], at.from, at.to)
        for (const by of sourcesOf(steps)) pair.lostBy.push({ stage, by })
        for (const i of [0, 1])
          pair.rest[i] ||= between.some(({ state, from, to }) =>
            checks[i].get(state)?.some((c) => Math.min(c.to, to) - Math.max(c.from, from) >= CLEAR_MS),
          )
        for (const twin of own) {
          if (!twin.steps.some((a) => steps.some((b) => a.from === b.from))) continue
          const [old, group] = [pair.group, twin.pair.group]
          for (const p of found) if (p.group === old) p.group = group
        }
        own.push({ steps, pair })
      }
    }
  const missing = found.filter((p) => !p.held)
  return [...new Set(missing.map((p) => p.group))]
    .map((group) => {
      const parts = missing.filter((p) => p.group === group)
      const steps = parts.flatMap((p) => p.steps).sort((a, b) => a.from - b.from)
      const lostBy = parts.flatMap((p) => p.lostBy)
      const same = (a, b) => a.stage === b.stage && a.by === b.by
      return {
        ...{ moves: notation(steps), ...spanOf(steps) },
        guessed: parts.some((p) => p.guessed),
        lostBy: lostBy.filter((a, i) => lostBy.findIndex((b) => same(a, b)) === i),
        rest: [0, 1].map((i) => parts.some((p) => p.rest[i])),
      }
    })
    .sort((a, b) => a.from - b.from)
}

/**
 * The turns of the first reader's log, for `lost`. They have no span, only an end.
 * Where the cube was lost, that log is only kept if no turn follows its gap.
 */
export function turnsIn({ initialState, events }, startMs) {
  let state = initialState
  return events.flatMap((e) => {
    if (e.type !== 'move') return []
    const at = { from: startMs + e.atMs, to: startMs + e.atMs }
    const before = state
    state = turn(state, e.move)
    const move = { move: e.move, ...at }
    const own = { steps: ways(move, before)[0] }
    return [{ before, after: state, ...at, moves: [move], read: [own, own] }]
  })
}

/** What was lost up to now, beside these turns of the log. */
export function lost(readings, turns) {
  const at = ({ from, to }) => ({ fromMs: readings.relative(from), toMs: readings.relative(to) })
  const listed = (found) => ({
    total: turnCount(found),
    list: found
      .toSorted((a, b) => a.from - b.from)
      .slice(0, MAX_LOST)
      .map((one) => ({
        moves: one.moves.map((m) => m.move).join(' '),
        ...at(spanOf(one.moves)),
        stage: one.stage,
        ...ruledOut(readings, one),
      })),
  })
  const sure = readings.confirmed.filter((one) => readings.eligible(one))
  const held = new Held([...turns, ...sure])
  const voided = held.claim(readings.confirmed.filter((one) => !sure.includes(one)))
  const dropped = pairs(readings, turns)
  return {
    voided: listed(voided),
    unpaired: listed(held.claim(unpaired(readings))),
    pairs: {
      total: dropped.length,
      guessed: dropped.filter((p) => p.guessed).length,
      list: dropped.slice(0, MAX_LOST).map(({ moves, guessed, lostBy, rest, ...p }) => ({
        ...{ moves, ...at(p), guessed, lostBy },
        rest: { forward: rest[0], backward: rest[1] },
      })),
    },
  }
}
