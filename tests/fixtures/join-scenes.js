// Made-up solves whose every turn is known, and what each search reads of them. One seed
// gives one scene. What a search reads depends only on the seed and the name of the search,
// so the same scene can be played in any order of arrival. Gathered from the throwaway
// scripts that reviewers wrote against one join fix after another.
import { FACES, turn } from '../../src/cube.js'
import { drive, LOST, startOf, UNSEEN } from './stages.js'

export const END_MS = 3000
// How far apart the join lets two readings of one turn be.
const NEAR_MS = 600
// A log may resume where a search read the start of a turn, which can be late but never early.
// report() has two delays of up to 119 ms each. Turns that push each other on can be later
// still, at most 369 ms seen. So a right resume a little later than this can be flagged. There
// was none on main.
const LATE_MS = 240
// Nearly every scene is done after 40 reports. A few keep finding new spans to search. Most
// of those are not done after 600 either, and only the time limit would end them.
const MOST_REPORTS = 100
export const ENDLESS = `not done after ${MOST_REPORTS} reports`

export function random(seed) {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}
const hash = (text) => [...text].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619), 2166136261)
const tools = (r) => {
  const int = (n) => Math.floor(r() * n)
  return { int, chance: (p) => r() < p, pick: (list) => list[int(list.length)] }
}

const inverse = (m) => (m.endsWith("'") ? m[0] : m + "'")
const axis = (m) => FACES.indexOf(m[0]) % 3
const opposite = (m) => FACES[(FACES.indexOf(m[0]) + 3) % 6]
const anyMove = ({ int, chance }) => FACES[int(6)] + (chance(0.5) ? "'" : '')
// A search can read two opposite layers turning at once as one step: E is U and D'.
const SLICES = { E: ['U', "D'"], "E'": ["U'", 'D'], M: ['R', "L'"], "M'": ["R'", 'L'] }

/**
 * scene:
 *   truth     [{ move, from, to }] quarter turns. A slice is two at the same time.
 *   searches  what each search asked so far reports, by name. See report().
 *   frozen    true if a search that is not in there failed, instead of being made up
 */
export function makeScene(seed) {
  const r = random(seed)
  const t = tools(r)
  const pace = t.pick([150, 250, 400])
  const length = 3 + t.int(6)
  const truth = []
  let last
  for (let n = 0, at = 100; n < length && at < END_MS - 500; n++) {
    const p = r()
    if (last && p < 0.25) last = last.map(inverse)
    else if (last && p < 0.32) last = [...last]
    else if (last && p < 0.42) last = [opposite(last[0]) + t.pick(['', "'"])]
    else last = p < 0.48 ? t.pick(Object.values(SLICES)) : [anyMove(t)]
    const from = at + t.int(30)
    const to = from + Math.min(90, pace * 0.4) + t.int(20)
    for (const move of last) truth.push({ move, from, to })
    at += pace * (t.chance(0.15) ? 2 : 1)
  }
  const under = t.int(truth.at(-1).to)
  return {
    seed,
    truth,
    searches: {},
    cover: t.chance(0.35) ? { from: under, to: under + 60 + t.int(400) } : null,
    // Mistakes that several searches can share, as they all watch the same pictures.
    misread: t.chance(0.3) ? { turn: t.int(truth.length), move: anyMove(t) } : null,
    wobble: t.chance(0.1) ? { turn: t.int(truth.length), move: anyMove(t) } : null,
    // Whether second searches of spans also time the same turn differently each time.
    jumpy: t.chance(0.3),
  }
}

// Turns of a slice as one step, and back.
const sliced = (steps) =>
  steps.flatMap((step, i) => {
    const [before, next] = [steps[i - 1], steps[i + 1]]
    const both = (a, b) =>
      a &&
      b &&
      a.at === b.at &&
      Object.keys(SLICES).find((k) => SLICES[k].join() === [a.move, b.move].join())
    if (both(before, step)) return []
    const name = both(step, next)
    return name ? [{ ...step, move: name, turns: [step.turns[0], next.turns[0]] }] : [step]
  })

/**
 * What one search reports, the last entry being its end:
 *   { error } or { covered, steps, rests, blind, cameras }
 *   steps    [{ move, from, to, turns }], where turns are the true ones behind the step
 *   rests    [[number of true turns made so far, from, to]] where the cube was seen at rest
 *   cameras  when each pause was, from which a second search of a span can start
 */
function report({ seed, truth, cover, misread, wobble, jumpy }, name) {
  const t = tools(random(Math.imul(seed, 7919) ^ hash(name)))
  const { int, chance } = t
  const span = name.match(/^span. (\d+)-(\d+)$/)
  const backward = span ? name[4] === 'B' : !name.endsWith('F')
  if (chance(name.endsWith('B') && !span ? 0.12 : 0.04)) return [backward && !span ? UNSEEN : LOST]
  const [after, until] = span ? span.slice(1).map(Number) : [0, END_MS]
  const hidden = ({ from, to }) => cover && cover.from < to && cover.to > from

  let steps = truth.map((one, i) => ({ ...one, at: one.from, turns: [i] }))
  const insert = (i, move) => {
    const { to } = truth[i]
    const [a, b] = [move, inverse(move)].map((m, k) => ({
      ...{ move: m, from: to + 5 + 25 * k, to: to + 30 + 25 * k, at: -1 - k, turns: [] },
    }))
    steps.splice(steps.findLastIndex((s) => s.turns[0] <= i) + 1, 0, a, b)
  }
  if (misread && chance(0.5)) steps[misread.turn].move = misread.move
  // A turn and its undoing at one place, missed together.
  for (let i = 0; i + 1 < steps.length; i++)
    if (steps[i].move === inverse(steps[i + 1].move) && chance(0.2)) steps.splice(i--, 2)
  // Under the cover a search can still guess the shortest way.
  steps = steps.filter((s) => !hidden(s) || chance(0.5))
  if (steps.length && chance(0.12)) steps.splice(int(steps.length), 1)
  if (steps.length && chance(0.12)) t.pick(steps).move = anyMove(t)
  if (wobble && chance(0.8)) insert(wobble.turn, wobble.move)
  if (chance(0.1)) insert(int(truth.length), anyMove(t))
  steps = sliced(steps)

  const steady = span && !jumpy
  const late = !steady && chance(0.3) ? int(120) : 0
  const spread = steady ? 1 : chance(0.7) ? 20 : 120
  let free = 0
  steps = steps.map(({ move, from, to, turns }) => {
    const start = Math.max(free, from + late + int(spread))
    free = Math.max(start + 10, to + late)
    return { move, from: start, to: free, turns }
  })
  steps = steps.filter((s) => s.from >= after && s.to <= until)

  const rests = []
  for (let i = 0; i <= truth.length; i++) {
    const from = i ? truth[i - 1].to + 5 : 0
    const to = (truth[i]?.from ?? END_MS) - 5
    const seen = to - from >= 30 && !hidden({ from, to }) && from >= after && to <= until
    // Now and then the visible stickers also fit another state.
    if (seen && chance(0.5)) rests.push([chance(0.03) ? int(truth.length + 1) : i, from, to])
  }
  const blind = cover && chance(0.75) ? [cover] : []
  const made = (list, more) => {
    const cameras = [...list.map((s) => s.from), list.length ? list.at(-1).to + 50 : after]
    return { steps: list, rests, blind, cameras, ...more }
  }
  const reports = [made(steps)]
  // Progress holds the part read so far, perhaps timed a little differently.
  for (let n = span ? 0 : int(4); n; n--) {
    const count = Math.ceil((steps.length * n) / 4)
    const part = backward ? steps.slice(steps.length - count) : steps.slice(0, count)
    const again = part.map((s, i) => ({ ...s, to: Math.min(s.to + int(9), part[i + 1]?.from ?? END_MS) }))
    const seen = { covered: n / 4, rests: chance(0.5) ? rests : [], blind: chance(0.5) ? blind : [] }
    reports.unshift(made(again, seen))
  }
  return reports
}

const moveText = ({ truth }) => truth.map(({ move }) => move).join(' ')

// Every state from the start to the end, one for each turn made.
const statesOf = (scene) => {
  const states = [startOf(moveText(scene))]
  for (const { move } of scene.truth) states.push(turn(states.at(-1), move))
  return states
}

const traceOf = ({ steps, rests, blind, cameras }, states) => ({
  steps: steps.map(({ move, from, to }) => ({
    ...{ face: (FACES + 'EM').indexOf(move[0]), prime: +move.endsWith("'"), from, to },
  })),
  poses: [{ atMs: 0, pose: FACES }],
  blind,
  checks: rests.map(([made, from, to]) => ({ state: states[made], from, to, count: 6 })),
  rests: cameras.map((atMs, camera) => ({ atMs, camera })),
})

/**
 * Play a scene through the real coordinator. Order 0 hears the searches in turn and any
 * other number is another order of arrival. It does not change for the reports that stay
 * when others are taken out. `cut` is after how many reports the time limit falls.
 * `messages` gets each [search, report] as it arrives, the searches numbered from 1.
 */
export function play(scene, { order = 0, cut = Infinity } = {}, { run = drive, messages = [] } = {}) {
  const states = statesOf(scene)
  const asked = {}
  const script = (name) => {
    if (!scene.searches[name] && !scene.frozen) scene.searches[name] = report(scene, name)
    const reports = scene.searches[name] ?? [LOST]
    asked[name] = { reports, number: ++searches }
    return reports.map((r) =>
      r.error ? r : { trace: traceOf(r, states), ...(r.covered && { covered: r.covered }) },
    )
  }
  let searches = 0
  const rank = (w) => random(hash(`${order} ${w.name} ${w.next}`))()
  const pick = (ready, count) => {
    if (count >= cut || !ready.length) return null
    if (count >= MOST_REPORTS) throw Error(ENDLESS)
    const next = order ? ready.reduce((a, b) => (rank(b) < rank(a) ? b : a)) : ready[0]
    const { reports, number } = asked[next.name.replace(' again', '')]
    messages.push([number, reports[next.next]])
    return next
  }
  return run({ text: moveText(scene), script, options: { endMs: END_MS } }, pick)
}

// Every state that the cube can be said to have held, with the turns made by then. Turns
// of opposite layers commute, so beside each other they may be made in either order.
function route(scene) {
  const { truth } = scene
  const places = []
  let state = startOf(moveText(scene))
  for (let i = 0; i < truth.length;) {
    let end = i
    while (end < truth.length && axis(truth[end].move) === axis(truth[i].move)) end++
    const own = Array.from({ length: end - i }, (_, k) => i + k)
    const one = own.filter((k) => truth[k].move[0] === truth[i].move[0])
    const other = own.filter((k) => !one.includes(k))
    for (let a = 0; a <= one.length; a++)
      for (let b = 0; b <= other.length; b++) {
        const some = [...one.slice(0, a), ...other.slice(0, b)]
        const made = new Set([...Array(i).keys(), ...some])
        places.push({ made, state: some.reduce((s, k) => turn(s, truth[k].move), state) })
      }
    state = own.reduce((s, k) => turn(s, truth[k].move), state)
    i = end
  }
  return places
}

/**
 * What a log says that is not true, as a list of failure classes. A logged move is right if it takes
 * the cube from a state it held to one it held later, while that layer was turned. So
 * U U' left out is no wrong move. But a verified log says that nothing is missing. After a
 * gap the log must resume in the state that the cube held at that time. Moves after a mistake
 * are not judged until the log resumes.
 */
export function judge({ events }, scene) {
  const { truth } = scene
  const places = route(scene)
  const later = (a, b) => [...a.made].every((k) => b.made.has(k))
  // A made turn must have begun. Not ended, as a log can resume inside a slice.
  const held = ({ made }, ms) =>
    truth.every((t, k) => (made.has(k) ? t.from <= ms : t.from >= ms - LATE_MS))
  const found = []
  let at = [places[0]]
  let quarters = 0
  for (const e of events) {
    if (e.type === 'recovery') {
      at = places.filter((p) => p.state === e.state && held(p, e.atMs))
      if (!at.length) found.push('invented: a wrong state after a gap')
    }
    if (e.type === 'move' && at.length) {
      const size = e.move.endsWith('2') ? 2 : 1
      quarters += size
      const goal = turn(at[0].state, e.move)
      const here = places.filter((p) => at.some((a) => a.state === p.state && later(a, p)))
      const near = (from, to) => from - NEAR_MS <= e.atMs && to + NEAR_MS >= e.atMs
      const same = ({ move }) => move[0] === e.move[0]
      const fits = (a, b) => {
        const turns = truth.filter((t, k) => b.made.has(k) && !a.made.has(k) && same(t))
        return turns.length && near(turns[0].from, turns.at(-1).to)
      }
      at = places.filter((b) => b.state === goal && here.some((a) => later(a, b) && fits(a, b)))
      // The right turn in the wrong place: others before it are missing without a gap.
      const turns = truth.filter((t) => near(t.from, t.to) && (size === 2 ? same(t) : t.move === e.move))
      const made = turns.length >= size
      if (!at.length) found.push(`invented: a move ${made ? 'from a state never held' : 'never made'}`)
    }
  }
  if (!events.at(-1).verified) return [...new Set(found)]
  if (found.length) found.push('falsely verified: a wrong log')
  else if (events.some((e) => e.type === 'gap')) found.push('falsely verified: a gap')
  else if (quarters < truth.length) found.push('falsely verified: moves missing')
  return [...new Set(found)]
}
