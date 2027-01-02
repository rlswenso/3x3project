// For statistics only: what the log leaves out without a word. No rule uses this.
// Turns that a loss of the cube rules out come in two kinds. Voided ones had been
// confirmed before a later report showed the loss. Unpaired ones were read by both
// directions too, but the loss was already known, so they never counted.
// A pair is a turn and its undoing, or a longer loop such as four quarter turns. They
// lead nowhere, so the log can lack them without a gap. Mostly folding took them for a
// layer springing back.
import { FACES, turn } from '../../cube.js'
import { alike, follow, hidden, SLACK_MS, together } from './readings.js'
import { CLEAR_MS } from './recovery.js'
import { layers } from './turns.js'

// The most items each list names. The totals count all of them.
const MAX_LOST = 100

const turnCount = (list) => list.reduce((n, t) => n + t.moves.length, 0)
const spanOf = (steps) => ({
  from: Math.min(...steps.map((s) => s.from)),
  to: Math.max(...steps.map((s) => s.to)),
})
const nameOf = ({ face, q }) => FACES[face] + (q === 3 ? "'" : '')
const notation = (steps) => steps.map(nameOf).join(' ')

// These quarter turns of one run, with the state before each.
const walk = (steps, state) =>
  steps.map((step) => {
    const before = state
    state = turn(state, nameOf(step))
    return { ...step, before }
  })

// The quarter turns that each search read for a move, with the state before each. They
// can go the long way round, as in U' U' U' for U.
const ways = ({ read, before }, { move }) =>
  read.map(({ steps }) => walk(steps, before).filter(({ face }) => FACES[face] === move[0]))
const quartersOf = (one) => one.moves.flatMap((m) => ways(one, m).flat())

// Whether two states are equal but for the layer opposite this one. Both layers can
// turn in one run, and searches may read them in another order.
function beside(a, b, face) {
  const other = FACES[(face + 3) % 6]
  for (let i = 0; i < 4; i++, a = turn(a, other)) if (a === b) return true
  return false
}
const near = (a, b) => a.from <= b.to + SLACK_MS && b.from <= a.to + SLACK_MS
const sameQuarter = (a, b) =>
  a.face === b.face && a.q === b.q && together(a, b) && beside(a.before, b.before, a.face)

// Turns accounted for so far. A loss can split one run into several turns, and a half
// turn into two quarter turns, so compare quarter by quarter, as they were read.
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
      const open = (way) => way.filter((a) => !this.quarters.some((b) => sameQuarter(a, b)))
      const part = ways(one, m)
        .map((way) => ({ way, left: open(way) }))
        .filter(({ way, left }) => left.length < way.length)
        .sort((a, b) => a.left.length - b.left.length)[0]?.left
      if (!part) return [m]
      const move = part.length > 1 ? FACES[part[0].face] + '2' : part.map(nameOf)[0]
      return move ? [{ move, ...spanOf(part), part }] : []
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
            read: [f.read[0], b.read[1]],
          }
          // Otherwise the span around it stayed open for a dropped pair, not for a loss.
          if (!readings.eligible(one)) found.push(one)
        }
  return found
}

const middle = (s) => (s.from + s.to) / 2
const axisOf = ({ face }) => face % 3

// Every quarter turn that one finished search read, in order, folded or not. `by`
// names the search if folding dropped it. `states` holds the state before each step.
function reading({ trace, canceled, stage, start }, side) {
  const key = ({ face, q, from, to }) => [face, q, from, to].join()
  const dropped = new Map(canceled.flat().map((s) => [key(s), s.source]))
  const back = (state, { face, prime }) => follow(state, face, 1 - prime)
  let before = side ? trace.steps.toReversed().reduce(back, start) : start
  const states = []
  const quarters = trace.steps.flatMap(({ face, prime, from, to }, step) => {
    const one = { from, to, step, before }
    states.push(before)
    before = follow(before, face, prime)
    return layers(face, prime).map((l) => ({ ...one, ...l, by: dropped.get(key({ ...one, ...l })) }))
  })
  return { stage, trace, states, quarters, marks: new Map() }
}

// How well two searches can mean the same quarter turn. Further apart in time it takes
// the same state before it. Failing that, both must have kept or both dropped it. One
// match at the same time is worth more than two that are a quick turn (60 ms) off.
function likeness(a, b) {
  if (a.q !== b.q || !(near(a, b) || together(a, b))) return -1
  const sure = near(a, b) || beside(a.before, b.before, a.face)
  if (!sure && !a.by !== !b.by) return -1
  return (sure ? 1 : 0.1) / (1 + Math.abs(middle(a) - middle(b)) / 50)
}

// The quarter turns of each layer that the searches read, in order. A mark is one of
// them, whichever searches read it. Marks that must be judged together share a group.
class Marks {
  constructor() {
    this.layers = FACES.split('').map(() => [])
  }

  /** The marks of these quarter turns: in order, the most alike ones. */
  find(list) {
    const found = new Map()
    for (const [face, marks] of this.layers.entries()) {
      const own = list.filter((s) => s.face === face).sort((a, b) => middle(a) - middle(b))
      const best = Array.from({ length: own.length + 1 }, () => Array(marks.length + 1).fill(0))
      const worth = (one, { reads }) => Math.max(...reads.map((read) => likeness(read, one)))
      for (let i = own.length - 1; i >= 0; i--)
        for (let j = marks.length - 1; j >= 0; j--)
          best[i][j] = Math.max(
            best[i + 1][j],
            best[i][j + 1],
            best[i + 1][j + 1] + worth(own[i], marks[j]),
          )
      for (let i = 0, j = 0; i < own.length && j < marks.length;)
        if (best[i][j] === best[i + 1][j]) i++
        else if (best[i][j] === best[i][j + 1]) j++
        else found.set(own[i++], marks[j++])
    }
    return found
  }

  /** Add what a search read. Each quarter turn without a mark gets its own. */
  add({ quarters, marks }) {
    const found = this.find(quarters)
    for (const one of quarters) {
      const mark = found.get(one) ?? { reads: [], slices: new Set() }
      mark.group ??= mark
      if (!mark.reads.length) this.layers[one.face].push(mark)
      mark.reads.push(one)
      marks.set(mark, one)
    }
    for (const list of this.layers) list.sort((a, b) => middle(a.reads[0]) - middle(b.reads[0]))
  }

  /** Judge these marks together from now on. */
  join(marks) {
    const old = new Set(marks.map((m) => m.group))
    if (old.size > 1)
      for (const mark of this.layers.flat()) if (old.has(mark.group)) mark.group = marks[0].group
  }
}

// What is left of a reading without these marks, folded again. Gives the loops that
// lead nowhere. Only a turn about another axis keeps turns apart here, no rest or cover.
function loopsOf({ marks }, held) {
  const list = []
  const loops = []
  const order = [...marks].sort(([, a], [, b]) => a.step - b.step)
  for (const [mark, one] of order) {
    let run = list.at(-1)
    if (run?.axis !== axisOf(one)) list.push((run = { axis: axisOf(one), layers: [[], []], held: false }))
    if (held.has(mark)) run.held = true
    else {
      const own = run.layers[one.face < 3 ? 0 : 1]
      const sum = ((own.at(-1)?.sum ?? 0) + one.q) % 4
      own.push({ mark, sum })
      const loop = own.splice(sum && own.findIndex((a) => a.sum === sum) + 1)
      if (loop.length) loops.push(loop.map((a) => a.mark))
    }
    if (!run.held && !run.layers.flat().length) list.pop()
  }
  return loops
}

// Whether a direction saw the cube at rest between the turns of a loop, at the times
// of this reading. Two equal quarter turns make a half turn with or without a rest.
function rested({ marks, states, trace: { steps } }, loop, checks) {
  const own = loop.map((mark) => marks.get(mark))
  let sum = 0
  return own.slice(1).some((next, i) => {
    sum = (sum + own[i].q) % 4
    if (sum === next.q) return false
    for (let k = own[i].step + 1; k <= next.step; k++) {
      const [from, to] = [steps[k - 1].to, steps[k].from]
      if (checks.get(states[k])?.some((c) => Math.min(c.to, to) - Math.max(c.from, from) >= CLEAR_MS))
        return true
    }
    return false
  })
}

// Whether the log runs on over this span without a gap.
function silent(readings, turns, { from, to }) {
  return [...turns, null].every((one, i) => {
    const last = turns[i - 1] ?? null
    const over = (last?.from ?? readings.startMs) < to && (one?.to ?? readings.endMs) > from
    return !over || readings.joined(last, one)
  })
}

// The loops that finished searches read and the log lacks. Taking the turns of the log
// out of a reading leaves the turns that it lacks, and folding these finds the loops.
// Searches can still find other loops, as some miss turns. Loops with a turn in common
// share a group, and only one search speaks for each group. Its loops never have a turn
// in common, so no turn counts twice.
function pairs(readings, turns, others) {
  const marks = new Marks()
  const reads = readings.traces.flatMap((list, side) => list.map((entry) => reading(entry, side)))
  // Start with those that read most, as the others lack some of their turns.
  for (const one of reads.toSorted((a, b) => b.quarters.length - a.quarters.length)) {
    marks.add(one)
    for (const [mark, { step, face }] of one.marks)
      for (const [twin, other] of one.marks)
        if (other.step === step && other.face !== face) mark.slices.add(twin)
  }
  // The turns of the log and of the other lists. Two directions can find one of them in
  // other quarter turns. Take the side that has a mark for most of them, then for the log
  // the shorter way, then forward, which gives a listed turn its times.
  const held = new Set()
  const hold = (list, shorter) => {
    const sides = [0, 1].map((side) => {
      const quarters = list.map((t) => t.moves.flatMap((m) => m.part ?? ways(t, m)[side]))
      const found = marks.find(quarters.flat())
      return quarters.map((own) => own.map((s) => found.get(s)))
    })
    for (const i of list.keys()) {
      const unknown = (own) => own.filter((m) => !m).length
      const [own] = sides
        .map((list) => list[i])
        .sort((a, b) => unknown(a) - unknown(b) || (shorter && a.length - b.length))
      for (const mark of own) if (mark) held.add(mark)
    }
  }
  hold(turns, true)
  for (const one of others) hold([one], false)
  for (const one of reads) {
    one.loops = loopsOf(one, held)
    for (const loop of one.loops) marks.join([...loop, ...loop.flatMap((m) => [...m.slices])])
  }

  // One item: the loops of a reading that share a slice. A slice moves two layers in
  // one step, so if any search read one, its two loops are one pair.
  const itemOf = (one, loops) => {
    const own = loops.flat()
    const steps = own.map((m) => one.marks.get(m)).sort((a, b) => a.from - b.from)
    const readers = (loop) => reads.filter((r) => loop.every((m) => r.marks.has(m)))
    const guessed = (loop) =>
      readers(loop).every(({ trace, marks }) => {
        const { from, to } = spanOf(loop.map((m) => marks.get(m)))
        return hidden([...(trace.blind ?? []), ...readings.losses], from, to)
      })
    const by = reads.flatMap(({ stage, marks }) =>
      [...new Set(own.map((m) => marks.get(m)?.by))].filter(Boolean).map((by) => ({ stage, by })),
    )
    return {
      ...{ moves: notation(steps), ...spanOf(steps), quarters: steps.length },
      guessed: loops.some(guessed),
      lostBy: by.filter((a, i) => by.findIndex((b) => a.stage === b.stage && a.by === b.by) === i),
      rest: readings.checks.map((checks) =>
        loops.some((loop) => readers(loop).some((r) => rested(r, loop, checks))),
      ),
    }
  }
  const groups = new Map()
  for (const one of reads) {
    const own = new Map()
    for (const loop of one.loops) {
      const list = own.get(loop[0].group) ?? own.set(loop[0].group, []).get(loop[0].group)
      const twins = list.filter((loops) => loops.flat().some((m) => loop.some((a) => m.slices.has(a))))
      for (const loops of twins) list.splice(list.indexOf(loops), 1)
      list.push([...twins.flat(), loop])
    }
    for (const [group, list] of own) {
      // Turns that every search kept, beside a gap, are what the gap stands for.
      const items = list
        .map((loops) => itemOf(one, loops))
        .filter((item) => item.lostBy.length || silent(readings, turns, item))
      const size = items.reduce((n, item) => n + item.quarters, 0)
      if (size > (groups.get(group)?.size ?? 0)) groups.set(group, { items, size })
    }
  }
  return [...groups.values()].flatMap(({ items }) => items).sort((a, b) => a.from - b.from)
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
    // A half turn can go either way round.
    const way = (q, count) => ({ steps: Array(count).fill({ face: FACES.indexOf(e.move[0]), q, ...at }) })
    const read = e.move.endsWith('2')
      ? [way(1, 2), way(3, 2)]
      : Array(2).fill(way(e.move.endsWith("'") ? 3 : 1, 1))
    return [{ before, after: state, ...at, reverseTo: at.to, moves: [move], read }]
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
  const alone = held.claim(unpaired(readings))
  // A turn of the other two lists is in no pair.
  const dropped = pairs(readings, turns, [...voided, ...alone])
  return {
    voided: listed(voided),
    unpaired: listed(alone),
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
