// For statistics only: what the join leaves out without a word. No rule uses this.
// Turns that a loss of the cube rules out come in two kinds. Voided ones had been
// confirmed before a later report showed the loss. Unpaired ones were read by both
// directions too, but the loss was already known, so they never counted.
// A dropped pair is a turn and its undoing that folding takes for a layer springing
// back, or a longer loop such as four quarter turns.
import { FACES } from '../../cube.js'
import { alike, hidden, SLACK_MS, sourcesOf, together } from './readings.js'
import { CLEAR_MS } from './recovery.js'

// The most items each list names. The totals count all of them.
const MAX_LOST = 100

const turnCount = (list) => list.reduce((n, t) => n + t.moves.length, 0)
const spanOf = (steps) => ({
  from: Math.min(...steps.map((s) => s.from)),
  to: Math.max(...steps.map((s) => s.to)),
})
const notation = (steps) => steps.map(({ face, q }) => FACES[face] + (q === 3 ? "'" : '')).join(' ')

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
  const { traces, confirmed } = readings
  const own = (t, side) => t.read[side].sources.every((s) => s.startsWith(['forward', 'backward'][side]))
  const found = []
  for (const forward of traces[0])
    for (const backward of traces[1])
      for (const f of forward.list)
        for (const b of backward.list) {
          if (!alike(f, b) || !own(f, 0) || !own(b, 1)) continue
          if ([...confirmed, ...found].some((k) => alike(k, f) || alike(k, b))) continue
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
  return found.sort((a, b) => a.from - b.from)
}

// Whether the log holds the turns of a loop after all, as another reading kept them.
const logged = ({ steps }, chain) => {
  const held = chain.flatMap((t) => t.read.flatMap((r) => r?.steps ?? []))
  const near = (a, b) => a.from <= b.to + SLACK_MS && b.from <= a.to + SLACK_MS
  return steps.every((s) => held.some((h) => h.face === s.face && h.q === s.q && near(h, s)))
}

// The loops that finished searches dropped and the log lacks. Several searches can
// drop the same one. Within one search, two loops are never the same.
function pairs({ traces, losses, checks }, chain) {
  const found = []
  for (const side of [0, 1])
    for (const { trace, canceled, stage } of traces[side]) {
      const free = new Set(found)
      for (const { steps, between } of canceled) {
        const moves = notation(steps)
        const at = spanOf(steps)
        const apart = (p) => Math.abs(p.from - at.from)
        let pair = [...free]
          .filter((p) => p.moves === moves && together(p, at))
          .reduce((best, p) => (best && apart(best) <= apart(p) ? best : p), null)
        if (pair) free.delete(pair)
        else found.push((pair = { moves, ...at, steps, guessed: true, lostBy: [], rest: [false, false] }))
        pair.guessed &&= hidden([...(trace.blind ?? []), ...losses], at.from, at.to)
        for (const by of sourcesOf(steps))
          if (!pair.lostBy.some((l) => l.stage === stage && l.by === by)) pair.lostBy.push({ stage, by })
        // The same measure of a rest that would have kept the two turns apart.
        for (const i of [0, 1])
          pair.rest[i] ||= between.some(({ state, from, to }) =>
            checks[i].get(state)?.some((c) => Math.min(c.to, to) - Math.max(c.from, from) >= CLEAR_MS),
          )
      }
    }
  return found.filter((p) => !logged(p, chain)).sort((a, b) => a.from - b.from)
}

/** What was lost up to now, beside the turns of this chain. */
export function lost(readings, chain) {
  const at = ({ from, to }) => ({ fromMs: readings.relative(from), toMs: readings.relative(to) })
  const turns = (list) => ({
    total: turnCount(list),
    list: list.slice(0, MAX_LOST).map((one) => ({
      moves: one.moves.map((m) => m.move).join(' '),
      ...at(one),
      stage: one.stage,
      ...ruledOut(readings, one),
    })),
  })
  const voided = readings.confirmed.filter((one) => !readings.eligible(one))
  const dropped = pairs(readings, chain)
  return {
    voided: turns(voided.sort((a, b) => a.from - b.from)),
    unpaired: turns(unpaired(readings)),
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
