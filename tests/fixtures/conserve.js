// Made-up solves whose every turn and rest is known, to check the lists of turns that
// the log leaves out. All searches read only turns that were made. Some of them miss a
// turn and its undoing, see them a little later, or report a loss of the cube.
import { FACES, SOLVED, turn } from '../../src/cube.js'
import { Readings } from '../../src/offline/decoder/readings.js'
import { layers } from '../../src/offline/decoder/turns.js'

const DURATION = 90
const KINDS = ['voided', 'unpaired', 'pairs']
const quartersOf = (name) => {
  const face = FACES.indexOf(name[0])
  return name.endsWith('2') ? [1, 1, face] : [name.endsWith("'") ? 3 : 1, face]
}
const follow = (state, { face, prime }) =>
  layers(face, prime).reduce((s, l) => turn(s, FACES[l.face] + (l.q === 3 ? "'" : '')), state)

// The loops of these quarter turns, layer by layer, or null if they lead somewhere.
// A turn and its undoing inside another loop are a loop of their own.
function loopsOf(members) {
  const loops = []
  for (let face = 0; face < 6; face++) {
    const open = []
    let sum = 0
    for (const one of members.filter((m) => m.face === face)) {
      sum = (sum + one.q) % 4
      open.push({ one, sum })
      const first = sum ? open.findIndex((a) => a.sum === sum) + 1 : 0
      const loop = open.splice(first).map((a) => a.one)
      if (loop.length) loops.push(loop)
    }
    if (open.length) return null
  }
  return loops
}

/**
 * One made-up solve for this seed, and what is wrong with its lists. `spoil` can change
 * the lists before the check, to see whether it notices.
 */
export function conserve(seed, { losses = true, missing = true, drift = 25, spoil } = {}) {
  let n = (seed * 7919 + 1) >>> 0
  const random = () => (n = (n * 1664525 + 1013904223) >>> 0) / 2 ** 32
  const int = (k) => Math.floor(random() * k)
  const pick = (list) => list[int(list.length)]
  const pool = pick([[0], [0, 3], [0, 3, 6], [1, 7], [0, 1]])
  const made = []
  const length = 2 + int(7)
  while (made.length < length) {
    const last = made.at(-1)
    if (last && random() < 0.35) made.push({ face: last.face, prime: 1 - last.prime })
    else if (last && random() < 0.2) made.push({ ...last })
    else made.push({ face: pick(pool), prime: int(2) })
  }
  // Other layers around them hold the log together.
  made.unshift({ face: 2, prime: 0 })
  made.push({ face: 5, prime: 0 })
  const every = drift > 25 ? 790 : pick([150, 390, 790])
  const at = (i) => 100 + i * every
  const endMs = at(made.length) + 500
  const initial = made
    .toReversed()
    .reduce((s, { face, prime }) => follow(s, { face, prime: 1 - prime }), SOLVED)
  const states = [initial]
  for (const one of made) states.push(follow(states.at(-1), one))

  const readings = new Readings({ initialState: initial, startMs: 0, endMs })
  const seen = [new Set(), new Set()]
  let complete = false
  const stages = 1 + int(3)
  for (let stage = 1; stage <= stages; stage++) {
    readings.stage = stage
    for (const side of [0, 1]) {
      const late = pick([0, 0, int(drift)])
      const pair = missing && random() < 0.2 ? int(made.length - 1) : -1
      const left =
        pair >= 0 && follow(states[pair + 1], made[pair + 1]) === states[pair] ? [pair, pair + 1] : []
      const steps = made.flatMap((one, i) =>
        left.includes(i) ? [] : [{ ...one, from: at(i) + late, to: at(i) + late + DURATION }],
      )
      if (!left.length) complete = true
      const checks = made.flatMap((_, i) => {
        if (random() > 0.35) return []
        seen[side].add(i)
        return [{ state: states[i + 1], from: at(i) + DURATION, to: at(i + 1), count: 3 }]
      })
      const from = int(endMs)
      const blind = losses && random() < 0.25 ? [{ from, to: from + 20 + int(every) }] : []
      const trace = { steps, checks, blind, poses: [{ atMs: 0, pose: FACES }] }
      readings.add(trace, !!side)
      readings.finish(trace, !!side)
    }
  }
  const chain = readings.chain()
  const { events, join } = readings.replay({ source: 'manual' })
  const verified = events.at(-1).verified
  spoil?.(join.lost, chain)

  const truth = made.flatMap(({ face, prime }, step) => layers(face, prime).map((l) => ({ ...l, step })))
  const problems = []
  const items = KINDS.flatMap((kind) => join.lost[kind].list.map((item) => ({ kind, ...item })))
  // Which quarter turns each item names, none of them twice. Its times say where it
  // starts and ends. A half turn can go either way round.
  const ways = (item) => {
    const close = (a, b) => a - b >= -1 && a - b <= drift + 1
    const names = item.moves.split(' ').map(quartersOf)
    const found = []
    const fits = (own) =>
      item.kind !== 'pairs' ||
      (close(item.fromMs, at(own[0].step)) &&
        close(item.toMs, at(own.at(-1).step) + DURATION) &&
        loopsOf(own))
    const inside = ({ step }) => at(step) >= item.fromMs - drift - 1 && at(step) + DURATION <= item.toMs + 1
    const go = (i, own) => {
      if (i === names.length) return fits(own) && found.push(own)
      const face = names[i].at(-1)
      const free = truth.filter((t) => t.face === face && inside(t) && !own.includes(t))
      const q = names[i][0]
      if (names[i].length === 3) {
        for (const a of free)
          for (const b of free) if (a.step < b.step && a.q === b.q) go(i + 1, [...own, a, b])
        return
      }
      for (const t of free)
        if (t.q === q && (item.kind !== 'pairs' || t.step >= (own.at(-1)?.step ?? 0)))
          go(i + 1, [...own, t])
      // Three equal quarter turns are one turn the other way.
      if (item.kind !== 'pairs')
        for (const a of free)
          for (const b of free)
            for (const c of free)
              if (a.step < b.step && b.step < c.step && [a, b, c].every((t) => t.q === 4 - q))
                go(i + 1, [...own, a, b, c])
    }
    go(0, [])
    return found
  }
  // Whether that direction saw a rest between the turns of the pair. Two equal quarter
  // turns are a half turn, with or without a rest between them.
  const rested = (own, side) =>
    loopsOf(own).some((loop) => {
      let sum = 0
      return loop.slice(1).some((next, i) => {
        sum = (sum + loop[i].q) % 4
        if (sum === next.q) return false
        return made.some((_, step) => step >= loop[i].step && step < next.step && seen[side].has(step))
      })
    })
  // If every search missed something, a rest may have been missed too, but never made up.
  const right = (item, own) =>
    ['forward', 'backward'].every((name, side) => {
      const rest = rested(own, side)
      return item.rest[name] === rest || (!complete && rest)
    })
  const all = items.map(ways)
  const options = items.map((item, i) =>
    item.kind === 'pairs' ? all[i].filter((own) => right(item, own)) : all[i],
  )
  const apart = (lists, i = 0, used = []) =>
    i === lists.length ||
    lists[i].some((own) => !own.some((t) => used.includes(t)) && apart(lists, i + 1, [...used, ...own]))
  // The turns of the log were made too. None of them may be in an item.
  const held = chain.flatMap((t) => {
    const times = { fromMs: Math.min(t.from, t.reverseFrom), toMs: Math.max(t.to, t.reverseTo) }
    return t.moves.map(({ move }) => ways({ kind: 'log', moves: move, ...times }))
  })
  if (!apart(all)) problems.push('a turn is in two items, or an item names a turn that was not made')
  else if (!apart(options))
    problems.push('a pair says it has a rest that it has not, or the other way round')
  else if (!apart([...held, ...options])) problems.push('an item names a turn that the log has')

  const count = (list) => list.reduce((sum, k) => sum + k, 0)
  const logged = count(chain.map((t) => Math.min(...t.read.map((r) => r.steps.length))))
  const listed = count(
    items.map((item) => count(item.moves.split(' ').map((m) => quartersOf(m).length - 1))),
  )
  const lost = truth.length - logged
  if (listed > lost) problems.push(`${listed} quarter turns listed, ${lost} lost`)
  if (verified && complete && listed < lost)
    problems.push(`only ${listed} of ${lost} lost quarter turns listed`)

  const name = ({ face, prime }) => (FACES + 'EMS')[face] + (prime ? "'" : '')
  const text = [
    `seed ${seed}: ${made.map(name).join(' ')}, every ${every} ms`,
    `rests ${seen.map((s) => [...s].sort().join()).join(' | ')}, losses ${JSON.stringify(readings.losses)}`,
    `log ${events.flatMap((e) => (e.type === 'pose' ? [] : [e.move ?? e.type])).join(' ')} ${verified}`,
    ...items.map((i) => `${i.kind} ${i.moves} ${i.fromMs}-${i.toMs} ${JSON.stringify(i.rest ?? i.reason)}`),
  ].join('\n  ')
  return { problems, text, verified, lost, listed, counts: KINDS.map((k) => join.lost[k].total) }
}
