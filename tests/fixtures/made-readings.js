// Made-up traces of one short solve, as several searches could report them.
// Some turns are taken back again. Early reports end part of the way through,
// and later ones can miss the turns that lead back to the same state. Covers
// lie before the start, at the start, between turns and at the end.
import { FACES, SOLVED, turn } from '../../src/cube.js'

const name = ({ face, prime }) => FACES[face] + (prime ? "'" : '')
const back = (step) => ({ ...step, prime: 1 - step.prime })

export function madeReadings(seed) {
  let n = Math.imul(seed + 1, 0x9e3779b9)
  const random = () => {
    n = (n + 0x6d2b79f5) | 0
    let t = Math.imul(n ^ (n >>> 15), 1 | n)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = (count) => Math.floor(random() * count)
  const some = (count, previous) =>
    Array.from({ length: count }, () => {
      const face = previous === undefined ? pick(6) : (previous + 1 + pick(2) + 3 * pick(2)) % 6
      previous = face
      return { face, prime: pick(2) }
    })

  const lead = some(random() < 0.6 ? 0 : 1 + pick(2))
  const block = some(random() < 0.3 ? pick(3) : 3 + pick(3), lead.at(-1)?.face)
  const tail = some(1 + pick(5), (block[0] ?? lead.at(-1))?.face)
  const undone = [...block, ...block.toReversed().map(back)]
  const turns = [...lead, ...undone, ...tail]
  const top = lead.length + block.length
  const covered = { before: random() < 0.6, start: random() < 0.15, end: random() < 0.15 }
  const blind = []
  if (covered.before) blind.push({ from: -300, to: -100 - pick(3) * 20 })
  if (covered.start) blind.push({ from: 0, to: 60 })
  let at = covered.start ? 150 : 100
  const lasting = [40, 60, 80, 110][pick(4)]
  const middle = random() < 0.25 ? pick(turns.length) : 0
  const steps = turns.map((one, i) => {
    if (i && i === middle) {
      blind.push({ from: at + 90, to: at + 290 })
      at += 390
    }
    const from = at
    at += lasting + (i === top - 1 ? 160 : [10, 20, 60, 160][pick(4)])
    return { ...one, from, to: from + lasting }
  })
  let endMs = at + 200
  if (covered.end) {
    blind.push({ from: at + 60, to: at + 260 })
    endMs = at + (random() < 0.5 ? 260 : 400)
  }

  const states = [turns.toReversed().reduce((state, one) => turn(state, name(back(one))), SOLVED)]
  for (const one of turns) states.push(turn(states.at(-1), name(one)))
  // A rest where the turning back starts keeps a search from folding it away.
  const rested = random() < 0.5
  const turned = random() < 0.7
  const checks = steps.flatMap(({ from }, i) => {
    const since = i ? steps[i - 1].to : 0
    const free = from - since >= 50 && !blind.some((b) => b.from < from && b.to > since)
    return free && (i === top ? turned : rested && random() < 0.3)
      ? [{ state: states[i], from: since, to: from, count: 4 }]
      : []
  })

  // A turn read as itself twice and then taken back once hides a pair.
  const seen = (list) =>
    list.flatMap((one) => {
      const [a, b] = [one.from + 0.4 * lasting, one.from + 0.7 * lasting]
      return random() < 0.2
        ? [
            { ...one, to: a },
            { ...one, from: a, to: b },
            { ...back(one), from: b },
          ]
        : [one]
    })
  const poses = [{ atMs: 0, pose: 'URFDLB' }]
  const trace = (list) => ({ steps: seen(list), poses, blind, checks })
  const reports = []
  // Where the early reports of the two directions end. They often share turns.
  const split = top - (random() < 0.7 ? 0 : pick(block.length + 1))
  for (const backward of [false, true]) {
    if (random() < 0.8) {
      const list = backward
        ? steps.slice(split && pick(split))
        : steps.slice(0, split + (random() < 0.7 ? 0 : pick(3)))
      reports.push({ backward, final: random() < 0.5, trace: trace(list) })
    }
  }
  const without = steps.filter((_, i) => i < lead.length || i >= lead.length + undone.length)
  const missed = random() < 0.6
  for (const backward of [false, true]) {
    const list = missed || random() < 0.3 ? without : steps
    reports.push({ backward, final: true, trace: trace(list) })
  }
  return {
    clip: { initialState: states[0], startMs: 0, endMs, source: 'automatic' },
    steps,
    blind,
    reports,
  }
}

/** Give all reports of one made-up solve to a new set of readings. */
export function readMade(Readings, { clip, reports }) {
  const readings = new Readings(clip)
  for (const { backward, final, trace } of reports) {
    readings.add(trace, backward)
    if (final) readings.finish(trace, backward)
  }
  return readings
}
