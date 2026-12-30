import assert from 'node:assert/strict'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { reference } from '../operator/scan.mjs'
import { score } from '../bench/score.mjs'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { Analysis, merge } from '../src/offline/analysis.js'
import { Decoder } from '../src/offline/decoder/decoder.js'
import { Readings, turnsOf } from '../src/offline/decoder/readings.js'
import {
  checkpoints,
  observeCube,
  obscured,
  restSample,
  terminalRuns,
  uniqueRest,
} from '../src/offline/decoder/recovery.js'
import { Search } from '../src/offline/decoder/search.js'
import { slotOf } from '../src/offline/decoder/project.js'
import { blindSpans, trace } from '../src/offline/decoder/trace.js'
import { readLog } from '../src/offline/record.js'
import { replay } from '../src/trial.js'
import { madeReadings, readMade } from './fixtures/made-readings.js'
import { rejoin } from '../src/offline/decoder/bridge.js'
import { DEFAULT } from '../src/vision/colors.js'
import { renderFree } from './fixtures/free-fixture.js'
import { detectedFrame } from './fixtures/frame.js'
import { restingCamera } from '../src/offline/decoder/resting.js'

const pose = 'URFDLB'
const state = turn(SOLVED, "F'")
const options = { initialState: turn(state, "R'"), startMs: 0, endMs: 1000, source: 'automatic' }
const gap = { from: 220, to: 650 }
const view = (atMs, checkpoint = state) => ({ atMs, checkpoint })
const good = checkpoints([view(680), view(700), view(720)])
const moves = (log) => log.events.filter((e) => e.type === 'move').map((e) => e.move)
const read = (r) => readLog({ ...r.events(options), initialState: options.initialState })
function reading(extra = {}) {
  return {
    steps: [
      { face: 1, prime: 0, from: 80, to: 190 },
      { face: 2, prime: 0, from: 740, to: 850 },
    ],
    poses: [{ atMs: 0, pose }],
    blind: [gap],
    checks: good,
    ...extra,
  }
}

test('a flat sticker-colored cover cannot become a visible face or checkpoint', () => {
  const camera = { w: 240, h: 180, s: 18, f: 300, x: 120, y: 90, r: [1, 0, 0], d: [0, -1, 0], z: [0, 0, 1] }
  const cube = { text: SOLVED, cells: Uint8Array.from(SOLVED, (c) => pose.indexOf(c)) }
  const table = Float32Array.from([-4, -4, 5, -4, -4, -4])
  const view = { cells: new Uint16Array(240 * 180), grooves: new Uint8Array(240 * 180), table }
  const box = [0, 0, 240, 180]
  assert.deepEqual(observeCube(camera, cube, view, box), { seen: 0, checkpoint: null })
  view.grooves.fill(20)
  assert.deepEqual(observeCube(camera, cube, view, box), { seen: 9, checkpoint: null })
  assert.equal(observeCube(camera, cube, view, [0, 0, 10, 10]).seen, 0)
})

test('weak structure can continue a track but cannot restart one', () => {
  const camera = { w: 100, h: 100, x: 50, y: 50, s: 10 }
  const map = new Uint8Array(100 * 100)
  assert.ok(obscured(camera, map, false))
  map.fill(20, 5040, 5060)
  assert.equal(obscured(camera, map, false), false)
  assert.ok(obscured(camera, map, true))
  map.fill(20)
  assert.equal(obscured(camera, map, true), false)
})

test('a held frame advances the evidence clock but leaves the full interval for motion', () => {
  const camera = { x: 70, y: 50, s: 15, r: [1, 0, 0], d: [0, -1, 0], z: [0, 0, 1] }
  const run = (at, heldUntil) => {
    const search = new Search(SOLVED, camera, 0, { cameras: 1, settle: 100 })
    search.heldUntil = heldUntil
    search.fit = () => [{ camera, parent: 0 }]
    search.evidence[0] = {
      measure() {},
      score(_cells, _before, out) {
        out.fill(100)
      },
    }
    search.step({}, at)
    assert.equal(search.at, at)
    assert.equal(search.heldUntil, null)
    return search.rows[0].value
  }
  const back = run(1020, 1000)
  const short = run(20)
  assert.equal(back[0], 20)
  assert.equal(back[0], short[0])
  assert.equal(run(1020)[0], 100)
  const far = slotOf(0, 0, 8)
  assert.equal(short[far], -Infinity)
  assert.ok(Number.isFinite(back[far]))
})

test('a recording that ends under cover retains the loss and freezes search and learning', () => {
  const camera = { w: 160, h: 120, x: 80, y: 60, s: 15, f: 250, r: [1, 0, 0], d: [0, -1, 0], z: [0, 0, 1] }
  const decoder = new Decoder({
    initialState: SOLVED,
    colors: Array.from({ length: 6 }, (_, i) => [30 * i, 100, 240 - 20 * i]),
    options: { cameras: 2, states: 5, rounds: 0, keep: 1, regrips: 0 },
  })
  const frame = {
    width: camera.w,
    height: camera.h,
    data: new Uint8ClampedArray(camera.w * camera.h * 4).fill(160),
  }
  decoder.learn(frame, camera)
  decoder.begin(0)
  decoder.step(frame, 20)
  const { search } = decoder
  const rows = search.rows
  const history = decoder.past.length
  for (const time of [40, 100, 180, 300]) decoder.step(frame, time)
  assert.equal(search.rows, rows)
  assert.equal(decoder.past.length, history)
  assert.equal(search.frames.length, 1)
  assert.deepEqual(trace(search).blind, [{ from: 20, to: 300 }])
  assert.deepEqual(trace(search, true).blind, [{ from: -300, to: -20 }])
  assert.equal(trace(search).to, 300)
})

test('brief glimpses, duplicate timestamps and a second dropout cannot close a loss', () => {
  const show = (atMs) => ({ atMs, seen: 10 })
  const hide = (atMs) => ({ atMs, seen: 0 })
  const frames = [show(0), hide(130), show(180), show(200), hide(220), show(250), show(250), show(300)]
  assert.deepEqual(blindSpans(frames), [{ from: 0, to: 300 }])
  frames.push(show(450), show(475), show(500))
  assert.deepEqual(blindSpans(frames), [{ from: 0, to: 450 }])
  assert.deepEqual(blindSpans([show(0), hide(50), show(100)]), [])
})

test('resting evidence must be consecutive, consistent and translated from reverse time', () => {
  assert.deepEqual(checkpoints([view(-720), view(-700), view(-680)], true), good)
  for (const frames of [
    [view(0), view(20), view(20)],
    [view(0), view(10), view(20)],
    [view(0), view(20), view(130)],
    [view(0), view(20, SOLVED), view(40)],
    [view(0), view(20, null), view(40)],
  ])
    assert.deepEqual(checkpoints(frames), [])
})

test('a recovery needs two timely matching observations of the state after the loss', () => {
  for (const checks of [
    undefined,
    [],
    checkpoints([view(100), view(120), view(140)]),
    checkpoints([view(680, SOLVED), view(700, SOLVED), view(720, SOLVED)]),
    checkpoints([view(650), view(670), view(690)]),
  ]) {
    const r = new Readings(options)
    r.add(reading(), false)
    r.add(reading({ checks }), true)
    const log = read(r)
    assert.deepEqual(moves(log), ['R'])
    assert.equal(replay(log).gap, true)
    assert.equal(replay(log).state, state)
  }
  const r = new Readings(options)
  r.add(reading(), false)
  r.add(reading(), true)
  const log = read(r)
  assert.deepEqual(moves(log), ['R', 'F'])
  const recovery = log.events.find((e) => e.type === 'recovery')
  assert.equal(recovery.atMs, 720)
  assert.equal(recovery.state, state)
  assert.equal(replay(log).verified, false)
})

// A turn, a cover, then turns without any rest in between.
function resumed(later, { forward = {}, reverse = {}, guess = [], blind = [gap], checks = [] } = {}) {
  const first = { face: 1, prime: 0, from: 80, to: 190 }
  const names = ['R', ...later.map(({ face, prime }) => FACES[face] + (prime ? "'" : ''))]
  const initialState = names
    .map((name) => (name.endsWith("'") ? name[0] : name + "'"))
    .reduceRight(turn, SOLVED)
  const r = new Readings({ ...options, initialState, endMs: 1600 })
  const [next, ...rest] = later
  const seen = { checks, blind }
  r.add(reading({ ...seen, steps: [first, ...guess, { ...next, ...forward }, ...rest] }), false)
  r.add(reading({ ...seen, steps: [first, { ...next, ...reverse }, ...rest] }), true)
  return { r, initialState, log: readLog({ ...r.events(options), initialState }) }
}
const later = [
  { face: 2, prime: 0, from: 740, to: 850 },
  { face: 0, prime: 0, from: 900, to: 1010 },
  { face: 1, prime: 1, from: 1060, to: 1170 },
]

test('three agreed turns after a cover resume the log without a rest', () => {
  const { r, initialState, log } = resumed(later, { reverse: { from: 730, to: 840 } })
  assert.deepEqual(
    log.events.slice(1).map((e) => [e.type, e.move ?? e.verified, e.atMs]),
    [
      ['move', 'R', 190],
      ['gap', undefined, 190],
      ['recovery', undefined, 730],
      ['move', 'F', 845],
      ['move', 'U', 1010],
      ['move', "R'", 1170],
      ['finish', false, 1600],
    ],
  )
  const recovery = log.events.find((e) => e.type === 'recovery')
  assert.equal(recovery.state, turn(initialState, 'R'))
  assert.equal(replay(log).state, SOLVED)
  assert.equal(r.complete(), false)
})

test('a dead-end successor does not block three agreed turns after a cover', () => {
  const first = { face: 1, prime: 0, from: 80, to: 190 }
  const [front, up] = later
  const left = { face: 4, prime: 0, from: 960, to: 1070 }
  const down = { face: 3, prime: 0, from: 1120, to: 1230 }
  const initialState = ["D'", "L'", "F'", "R'"].reduce(turn, SOLVED)
  const r = new Readings({ ...options, initialState, endMs: 1600 })

  r.retryFrom(['R', 'F', 'U'].reduce(turn, initialState))
  for (const backward of [false, true]) r.add(reading({ checks: [], steps: [first, front, up] }), backward)
  r.retryFrom(SOLVED)
  for (const backward of [false, true])
    r.add(reading({ checks: [], steps: [first, front, left, down] }), backward)

  const log = readLog({ ...r.events(options), initialState })
  assert.deepEqual(moves(log), ['R', 'F', 'L', 'D'])
  assert.equal(replay(log).gap, false)
})

test('a resumed log follows three agreed turns even when a folded dead end scores higher', () => {
  const first = { face: 1, prime: 0, from: 80, to: 190 }
  const [front, up] = later
  const down = { face: 3, prime: 0, from: 1040, to: 1090 }
  const left = { face: 4, prime: 0, from: 960, to: 1070 }
  const back = { face: 5, prime: 0, from: 1120, to: 1230 }
  const initialState = ["B'", "L'", "F'", "R'"].reduce(turn, SOLVED)
  const r = new Readings({ ...options, initialState, endMs: 1600 })
  const deadEnd = ['R', 'F', 'U', 'D'].reduce(turn, initialState)

  r.retryFrom(deadEnd)
  for (const backward of [false, true])
    r.add(reading({ checks: [], steps: [first, front, up, down] }), backward)
  r.retryFrom(SOLVED)
  for (const backward of [false, true])
    r.add(reading({ checks: [], steps: [first, front, left, back] }), backward)
  // Both branches contribute three moves, but only the dead end gets the final-state bonus.
  r.retryFrom(deadEnd)

  const log = readLog({ ...r.events(options), initialState })
  assert.deepEqual(moves(log), ['R', 'F', 'L', 'B'])
  assert.equal(log.events.find((e) => e.type === 'recovery')?.atMs, front.from)
})

test('weaker agreement after a cover leaves one open gap', () => {
  const guess = [{ face: 3, prime: 0, from: 300, to: 500 }]
  for (const [name, turns, change] of [
    ['only two turns', later.slice(0, 2)],
    ['forward starts before the cover ends', later, { forward: { from: gap.to - 10 } }],
    ['reverse starts before the cover ends', later, { reverse: { from: gap.to - 10 } }],
    ['the searches hold different states', later, { guess }],
    ['the starts differ too much', later, { reverse: { from: 740 - 81 } }],
    ['the ends differ too much', later, { reverse: { to: 850 + 81 } }],
  ]) {
    const { log } = resumed(turns, change)
    assert.deepEqual(moves(log), ['R'], name)
    assert.deepEqual(
      log.events.slice(2).map((e) => e.type),
      ['gap', 'finish'],
      name,
    )
  }
})

test('a step on the first frames back cannot start the resumed turns', () => {
  const edge = { face: 5, prime: 0, from: gap.to, to: gap.to + 33 }
  const { initialState, log } = resumed([edge, ...later])
  assert.deepEqual(moves(log), ['R', 'F', 'U', "R'"])
  assert.equal(log.events.find((e) => e.type === 'recovery').state, ['R', 'B'].reduce(turn, initialState))
  assert.deepEqual(moves(resumed([edge, ...later.slice(0, 2)]).log), ['R'])
})

test('agreed turns on either side of a second cover do not add up', () => {
  const { r, initialState } = resumed(later)
  r.observe({ blind: [{ from: 1015, to: 1055 }] }, false)
  assert.deepEqual(moves({ events: r.events({ ...options, initialState }).events }), ['R'])
})

test('a second cover clear of every turn still separates the agreed turns', () => {
  // More than 80 ms from U and from R', so only the cover itself can object.
  const turns = [...later.slice(0, 2), { face: 1, prime: 1, from: 1480, to: 1590 }]
  const { log } = resumed(turns, { blind: [gap, { from: 1095, to: 1380 }] })
  assert.deepEqual(moves(log), ['R'])
  assert.equal(replay(log).gap, true)
  assert.deepEqual(moves(resumed(turns).log), ['R', 'F', 'U', "R'"])
})

test('the first agreed turn must start at the same time in both searches', () => {
  // Both starts are clear of the cover, so only their difference can object.
  const turns = [
    { face: 2, prime: 0, from: 860, to: 960 },
    { face: 0, prime: 0, from: 1000, to: 1110 },
    { face: 1, prime: 1, from: 1160, to: 1270 },
  ]
  for (const [from, expected] of [
    [760, ['R']],
    [800, ['R', 'F', 'U', "R'"]],
  ]) {
    const { log } = resumed(turns, { reverse: { from } })
    assert.deepEqual(moves(log), expected)
    assert.equal(replay(log).gap, expected.length === 1)
  }
})

test('known limit: only the first of the three agreed turns has its start time compared', () => {
  // Known limit, not a goal: a later turn still counts when its starts differ by
  // more than 80 ms. Its state and its end time do have to agree.
  const turns = [
    { face: 2, prime: 0, from: 740, to: 850 },
    { face: 0, prime: 0, from: 1000, to: 1110 },
    { face: 1, prime: 1, from: 1160, to: 1270 },
  ]
  const first = { face: 1, prime: 0, from: 80, to: 190 }
  const initialState = ['R', "U'", "F'", "R'"].reduce(turn, SOLVED)
  for (const [i, change, expected] of [
    [1, { from: 860 }, ['R', 'F', 'U', "R'"]],
    [2, { from: 1060 }, ['R', 'F', 'U', "R'"]],
    [1, { to: 1110 + 81 }, ['R']],
  ]) {
    const r = new Readings({ ...options, initialState, endMs: 1600 })
    r.add(reading({ checks: [], steps: [first, ...turns] }), false)
    r.add(reading({ checks: [], steps: [first, ...turns.with(i, { ...turns[i], ...change })] }), true)
    const log = readLog({ ...r.events(options), initialState })
    assert.deepEqual(moves(log), expected, `turn ${i} with ${JSON.stringify(change)}`)
    assert.equal(replay(log).gap, expected.length === 1)
  }
})

test('three agreed turns out of time order do not resume the log', () => {
  // The second reading puts U before R, but the U kept from the first one ends
  // after that R. Only F U follow each other in the list, so the gap stays.
  const first = { face: 1, prime: 0, from: 80, to: 190 }
  const next = { face: 2, prime: 0, from: 740, to: 850 }
  const initialState = ["U'", "F'", "R'"].reduce(turn, SOLVED)
  const r = new Readings({ ...options, initialState, endMs: 1600 })
  const blind = [gap, { from: 1231, to: 1500 }]
  for (const later of [
    [{ face: 0, prime: 0, from: 1100, to: 1150 }],
    [
      { face: 0, prime: 0, from: 900, to: 950 },
      { face: 1, prime: 0, from: 1000, to: 1050 },
      { face: 1, prime: 1, from: 1300, to: 1400 },
    ],
  ])
    for (const backward of [false, true])
      r.add(reading({ blind, checks: [], steps: [first, next, ...later] }), backward)
  const log = readLog({ ...r.events(options), initialState })
  assert.deepEqual(moves(log), ['R'])
  assert.deepEqual(
    log.events.slice(2).map((e) => e.type),
    ['gap', 'finish'],
  )
})

test('known limit: a turn just before the next cover is lost even after a rest showed the state', () => {
  // Known limit, not a goal: a turn that ends within 80 ms of a loss is not
  // logged, so the rest has no turn to resume at and the gap stays open.
  const turns = [
    { face: 2, prime: 0, from: 740, to: 850 },
    { face: 0, prime: 0, from: 1300, to: 1400 },
  ]
  const rested = ["U'", "F'"].reduce(turn, SOLVED)
  const checks = checkpoints([680, 700, 720].map((ms) => view(ms, rested)))
  for (const [from, types, expected] of [
    [900, ['gap', 'finish'], ['R']],
    [931, ['gap', 'recovery', 'move', 'gap', 'finish'], ['R', 'F']],
  ]) {
    const { log } = resumed(turns, { blind: [gap, { from, to: 1200 }], checks })
    assert.deepEqual(moves(log), expected)
    assert.deepEqual(
      log.events.slice(2).map((e) => e.type),
      types,
    )
    assert.equal(replay(log).gap, true)
  }
})

test('a turn and its inverse without a rest leave a gap in a resumed stretch', () => {
  // D D' is not logged, because nothing proves it. A second gap marks the place
  // where the searches read the two turns, and the log stays unverified.
  const { log } = resumed([
    ...later,
    { face: 3, prime: 0, from: 1200, to: 1300 },
    { face: 3, prime: 1, from: 1320, to: 1420 },
    { face: 2, prime: 1, from: 1460, to: 1560 },
  ])
  assert.deepEqual(moves(log), ['R', 'F', 'U', "R'", "F'"])
  assert.equal(log.events.filter((e) => e.type === 'gap').length, 2)
  assert.equal(replay(log).verified, false)
})

// A turn read as itself twice and then taken back once. It ends where the
// single turn ends, but hides a pair, so the log leaves it out.
const hiding = (one) => {
  const [a, b] = [one.from + 40, one.from + 75]
  return [
    { ...one, to: a },
    { ...one, from: a, to: b },
    { ...one, from: b, prime: 1 - one.prime },
  ]
}
// Two stars mark a turn that hides a pair. R2L2 turns both layers in one go.
const stepsOf = (names, usual = 80) =>
  names.flatMap(([name, from, lasting = usual]) => {
    const one = { face: FACES.indexOf(name[0]), prime: +name.includes("'"), from, to: from + lasting }
    if (name[1] !== '2') return name.endsWith('**') ? hiding(one) : [one]
    const list = [name[0], name[0], name[2], name[2]]
    if (name.endsWith('**')) list.push(name[0], name[0] + "'")
    const each = lasting / list.length
    return stepsOf(list.map((m, i) => [m, from + i * each, each]))
  })
const shown = (log) =>
  log.events
    .slice(1)
    .map((e) => (e.type === 'move' ? e.move : e.type === 'recovery' ? `at ${e.atMs}` : e.type))
    .join(' ')

test('only turns that stay in the log count towards the three agreed turns', () => {
  const [front, up, right] = later
  const down = { face: 3, prime: 0, from: 1220, to: 1330 }
  for (const [name, turns, expected] of [
    ['the first hides a pair', [...hiding(front), up, right], 'R gap finish'],
    ['the middle one', [front, ...hiding(up), right], 'R gap finish'],
    ['the last one', [front, up, ...hiding(right)], 'R gap finish'],
    ['the first two', [...hiding(front), ...hiding(up), right], 'R gap finish'],
    ['three clean turns follow', [...hiding(front), up, right, down], "R gap at 900 U R' D finish"],
    ['three clean turns came before', [...later, ...hiding(down)], "R gap at 740 F U R' gap finish"],
  ])
    assert.equal(shown(resumed(turns).log), expected, name)
})

test('one search reading the pair is enough to keep a turn out of the count', () => {
  const [front, up, right] = later
  const first = { face: 1, prime: 0, from: 80, to: 190 }
  const initialState = ['R', "U'", "F'", "R'"].reduce(turn, SOLVED)
  const steps = [
    [first, front, up, right],
    [first, front, up, ...hiding(right)],
  ]
  for (const [forward, backward] of [steps, steps.toReversed()]) {
    const r = new Readings({ ...options, initialState, endMs: 1600 })
    r.add(reading({ checks: [], steps: forward }), false)
    r.add(reading({ checks: [], steps: backward }), true)
    assert.equal(shown(readLog({ ...r.events(options), initialState })), 'R gap finish')
  }
})

test('three agreed turns do not add up across a dropped pair', () => {
  const at = (from, face, prime = 0) => ({ face, prime, from, to: from + 60 })
  const split = [at(740, 2), at(820, 0), at(900, 1), at(980, 1, 1), at(1060, 5)]
  assert.equal(shown(resumed(split).log), 'R gap finish')
  // Three turns after the pair still resume the log, without the two before it.
  const more = [...split, at(1140, 4), at(1220, 3)]
  assert.equal(shown(resumed(more).log), 'R gap at 1060 B L D finish')
})

test('a path that loses its proof is not replaced by another one', () => {
  // Both paths hold three turns, but only the one with R' ends as assumed. R'
  // hides a pair, so nothing proves that resume. Going on with F L D instead
  // could log a wrong turn that the better path ruled out.
  const start = [
    ['R', 80],
    ['F', 740],
  ]
  const other = [...start, ['L', 960], ['D', 1120]]
  const chosen = [...start, ['U', 900], ["R'**", 1060]]
  const log = searched(
    ['R', 'F', 'U', "R'"],
    [{ end: ['R', 'F', 'L', 'D'], turns: [other, other] }, { turns: [chosen, chosen] }],
    [],
    [gap],
  )
  assert.equal(shown(log), 'R gap finish')
})

test('a rest still dates the next turn when the one before it is left out', () => {
  const [front, up, right] = later
  const rested = ['R', "U'"].reduce(turn, SOLVED)
  const checks = checkpoints([860, 880, 898].map((ms) => view(ms, rested)))
  const { log } = resumed([...hiding(front), up, right], { checks })
  assert.equal(shown(log), "R gap at 898 U R' finish")
  // A rest before the left-out turn also shows the state, so no count is needed.
  const before = checkpoints([680, 700, 720].map((ms) => view(ms, turn(rested, "F'"))))
  const seen = resumed([...hiding(front), up, right], { checks: before })
  assert.equal(shown(seen.log), "R gap at 900 U R' finish")
})

// Pairs of searches of one clip, forward first. Each turn is a name and its
// start. Two stars mark a turn that hides a pair.
function searched(truth, searches, rests = [], blind = []) {
  const states = [truth.map((m) => (m.endsWith("'") ? m[0] : m + "'")).reduceRight(turn, SOLVED)]
  for (const m of truth) states.push(turn(states.at(-1), m))
  const checks = rests.map(([i, from, to]) => ({ state: states[i], from, to, count: 5 }))
  const clip = { ...options, initialState: states[0], endMs: 1500 }
  const r = new Readings(clip)
  for (const { end, turns } of searches) {
    r.retryFrom(end ? end.reduce(turn, states[0]) : SOLVED)
    turns.forEach((side, i) => {
      const steps = stepsOf(side, 100)
      r.add(reading({ steps, checks, blind }), !!i)
      r.finish(reading({ steps, checks, blind }), !!i)
    })
  }
  r.retryFrom(SOLVED)
  const log = readLog({ ...r.events(clip), initialState: states[0] })
  assert.equal(r.complete(), replay(log).verified)
  return log
}

test('a resume needs its own proof at the first turn and on each side of a cover', () => {
  // The log starts under a cover, and its first turn hides a pair.
  const start = [
    ['F**', 740],
    ['U', 900],
    ["R'", 1060],
  ]
  const late = searched(['F', 'U', "R'"], [{ turns: [start, start] }], [], [{ from: 0, to: 650 }])
  assert.equal(shown(late), 'gap finish')
  // Two turns before a second cover and one after it are not three in a row.
  // The rest seen after that cover proves only the turns that follow it.
  const both = [
    ['R', 80],
    ['F**', 740],
    ['U', 850],
    ["R'", 960],
    ['D', 1250],
    ['B', 1360],
  ]
  const blind = [gap, { from: 1150, to: 1160 }]
  const twice = searched(
    ['R', 'F', 'U', "R'", 'D', 'B'],
    [{ turns: [both, both] }],
    [[4, 1170, 1240]],
    blind,
  )
  assert.equal(shown(twice), 'R gap at 1240 D B finish')
})

test('three turns that follow a left-out turn must also start at an agreed time', () => {
  const [front, , right] = later
  const up = { face: 0, prime: 0, from: 1000, to: 1110 }
  const first = { face: 1, prime: 0, from: 80, to: 190 }
  const end = [
    { ...right, from: 1160, to: 1270 },
    { face: 3, prime: 0, from: 1320, to: 1430 },
  ]
  const initialState = ["D'", 'R', "U'", "F'", "R'"].reduce(turn, SOLVED)
  for (const [from, expected] of [
    [900, 'R gap finish'],
    [960, "R gap at 960 U R' D finish"],
  ]) {
    const r = new Readings({ ...options, initialState, endMs: 1600 })
    r.add(reading({ checks: [], steps: [first, ...hiding(front), up, ...end] }), false)
    r.add(reading({ checks: [], steps: [first, ...hiding(front), { ...up, from }, ...end] }), true)
    assert.equal(shown(readLog({ ...r.events(options), initialState })), expected)
  }
})

test('a path without a pair cannot replace the one whose turns were left out', () => {
  // The first two searches read every turn, but some of them hide a pair. The
  // next two miss the pair, so they join up without it. That is not a full log.
  const shortUp = [
    ["U'", 410],
    ['F', 600],
  ]
  const shortLeft = [
    ['L', 100],
    ["R'", 700],
  ]
  for (const [truth, rests, forward, backward, short, expected] of [
    [
      ['U', "U'", "U'", 'F'],
      [[1, 205, 295]],
      [['U**', 100], ["U'**", 300], ...shortUp],
      [['U**', 100], ["U'**", 300], ...shortUp],
      shortUp,
      'gap at 600 F finish',
    ],
    [
      ['U', "U'", "U'", 'F'],
      [[1, 205, 295]],
      [['U**', 100], ["U'", 300], ...shortUp],
      [['U', 100], ["U'**", 300], ...shortUp],
      shortUp,
      'gap at 600 F finish',
    ],
    [
      ['L', "D'", 'D', "R'"],
      [[2, 405, 495]],
      [
        ['L**', 100],
        ["D'", 300],
        ['D**', 500],
        ["R'", 700],
      ],
      [
        ['L', 100],
        ["D'**", 300],
        ['D', 500],
        ["R'**", 700],
      ],
      shortLeft,
      'gap finish',
    ],
  ]) {
    const log = searched(truth, [{ turns: [forward, backward] }, { turns: [short, short] }], rests)
    assert.equal(shown(log), expected, truth.join(' '))
    assert.equal(replay(log).verified, false, truth.join(' '))
  }
})

test('a wrong route cannot replace a true turn that was left out', () => {
  // Two searches agree on a single R that never happened. The later ones read
  // the true turns, but F' hides a pair, so the log cannot show it.
  const wrong = [['R', 110]]
  const steps = [
    ["F'**", 100],
    ["U'", 320],
    ['R', 440],
    ["R'", 580],
    ['R', 720],
  ]
  const log = searched(
    ["F'", "U'", 'R', "R'", 'R'],
    [{ end: ['R'], turns: [wrong, wrong] }, { turns: [steps, steps.with(4, ['R**', 720])] }],
    [[1, 205, 316]],
  )
  assert.equal(shown(log), "gap at 316 U' gap finish")
  assert.equal(replay(log).verified, false)
})

test('a resume without proof lets no wrong turn in, before or after the cover', () => {
  // The first pair of searches agrees on a turn that never happened. It must
  // stay out when the true turns after the cover cannot be shown either.
  const wrongAfter = [
    ['D', 50],
    ['U', 800],
    ["F'", 910],
    ['L', 1020],
  ]
  // The cover cuts off the last part of L', so the rest of it reads as L2.
  const cutOff = [
    ["L'**", 110],
    ["D'**", 700],
    ['F', 840],
    ['D', 980],
  ]
  const clean = [["L'", 100], ["D'", 700], ...cutOff.slice(2)]
  for (const [truth, searches, blind, expected] of [
    [
      ['D', 'U', "F'", "R'"],
      [
        { end: ['D', 'U', "F'", 'L'], turns: [wrongAfter, wrongAfter] },
        { turns: [0, 1].map(() => wrongAfter.with(3, ["R'**", 1020])) },
      ],
      { from: 300, to: 700 },
      'D gap finish',
    ],
    [
      ["L'", "D'", 'F', 'D'],
      [{ turns: [cutOff, cutOff] }, { turns: [clean, clean] }],
      { from: 205, to: 600 },
      "L' gap finish",
    ],
  ])
    assert.equal(shown(searched(truth, searches, [], [blind])), expected, truth.join(' '))
})

test('a rest dates the first logged turn when a pair was dropped before it', () => {
  const pair = [
    ['D', 100],
    ["D'", 200],
  ]
  const later = [
    ['F', 500],
    ['U', 700],
  ]
  const log = searched(['D', "D'", 'F', 'U'], [{ turns: [[...pair, ...later], later] }], [[2, 400, 480]])
  assert.equal(shown(log), 'gap at 480 F U finish')
})

test('a turn that is left out can still be the last one before a cover', () => {
  // U hides a pair. Without it the path would have to skip R or the rest.
  const steps = [
    ['R', 50],
    ['U**', 160],
    ['F', 800],
  ]
  const log = searched(
    ['R', 'U', 'F'],
    [{ turns: [steps, steps] }],
    [[2, 700, 780]],
    [{ from: 280, to: 650 }],
  )
  assert.equal(shown(log), 'R gap at 780 F finish')
})

test('turns without proof leave a gap even where the turns beside them join', () => {
  // F' U' is not confirmed, U hides a pair and only a rest proves L. That
  // leaves out F too, and D then ends in the state in which L begins.
  const first = [
    ['R', 80],
    ['D', 740],
  ]
  const second = [
    ['U**', 1140],
    ['F', 1250],
    ['L', 1385],
  ]
  // One reading of the second pair reaches the same state by another way, so no
  // reading holds both D and L.
  const detour = [
    ['R', 80],
    ['U', 110],
    ['D', 700],
    ["U'", 760],
    ["F'", 800],
    ["U'", 900],
  ]
  const log = searched(
    ['R', 'D', "F'", "U'", 'U', 'F', 'L'],
    [{ end: ['R', 'D'], turns: [first, first] }, { turns: [[...detour, ...second], second] }],
    [
      [1, 655, 735],
      [4, 1005, 1050],
      [6, 1352, 1384],
    ],
    [gap],
  )
  assert.equal(shown(log), 'R gap at 735 D gap at 1384 L finish')
})

test('agreed turns resume nothing when the cube was never covered', () => {
  // The searches place D too far apart to confirm it.
  const down = { face: 3, prime: 0, from: 200, to: 260 }
  const { log } = resumed([down, ...later.map((t) => ({ ...t, from: t.from + 400, to: t.to + 400 }))], {
    reverse: { from: 1000, to: 1100 },
    blind: [],
  })
  assert.deepEqual(moves(log), ['R'])
  assert.equal(replay(log).gap, true)
})

test('the edge of the next cover is not logged as a turn after a resume', () => {
  for (const [to, expected] of [
    [1330, ['R', 'F', 'U', "R'"]],
    [1280, ['R', 'F', 'U', "R'", 'B']],
  ]) {
    const last = { face: 5, prime: 0, from: to - 33, to }
    const { log } = resumed([...later, last], { blind: [gap, { from: 1364, to: 1500 }] })
    assert.deepEqual(moves(log), expected)
    assert.equal(log.events.at(-2).type, 'gap')
  }
})

test('a late report of a cover vetoes cached turns, including after another clear pass', () => {
  const r = new Readings(options)
  r.add(reading({ blind: [] }), false)
  r.add(reading({ blind: [] }), true)
  assert.equal(r.complete(), true)
  r.add(reading({ blind: [{ from: 220, to: 820 }] }), true)
  r.add(reading({ blind: [] }), false)
  assert.deepEqual(moves(read(r)), ['R'])
  assert.equal(replay(read(r)).gap, true)
})

test('a bridge realigns rest cameras when its step count changes', () => {
  const before = { steps: [1, 2, 3, 4], poses: [], rests: ['a', 'b', 'c', 'd', 'e'] }
  const span = { fromMs: 250, toMs: 650 }
  for (const [moves, rests, expected] of [
    ['L', undefined, ['a', 'b', 'd', 'e']],
    ['L B R', ['x', null, 'y', 'z'], ['a', 'x', null, 'y', 'z', 'e']],
    ['L B R', undefined, ['a', 'b', null, null, 'd', 'e']],
    ['', undefined, ['a', 'b', 'e']],
  ]) {
    const joined = rejoin(
      before,
      [1, 3],
      { steps: moves.split(' ').filter(Boolean), poses: [], rests },
      span,
      false,
    )
    assert.equal(joined.rests.length, joined.steps.length + 1)
    assert.deepEqual(joined.rests, expected)
  }
})

test('clear observations supersede a one-sided bridge in either arrival order', () => {
  for (const first of [false, true]) {
    const r = new Readings(options)
    r.add(reading({ blind: [{ from: 725, to: 865 }] }), first, true)
    r.add(reading({ blind: [] }), !first)
    assert.deepEqual(moves(read(r)), ['R'])
    r.add(reading({ blind: [] }), first)
    assert.deepEqual(moves(read(r)), ['R', 'F'])
    assert.ok(r.complete())
  }
})

test('a valid timing pair replaces a rejected pair after loss', () => {
  for (const first of [true, false])
    for (const retryFirst of [true, false]) {
      const r = new Readings(options)
      const late = reading()
      late.steps[1].to = 990
      r.add(late, first)
      if (retryFirst) r.add(reading(), first)
      r.add(reading(), !first)
      if (!retryFirst) r.add(reading(), first)
      const log = read(r)
      assert.deepEqual(moves(log), ['R', 'F'])
      assert.equal(log.events.filter((e) => e.type === 'move').at(-1).atMs, 850)
      assert.equal(replay(log).verified, false)
    }
})

test('a shifted cube inside the crop resumes tracking without erasing the cover', () => {
  const initialState = 'R U B L D F'.split(' ').reduce(turn, SOLVED)
  const first = detectedFrame(renderFree(initialState))
  const camera = restingCamera(first, initialState, DEFAULT)
  assert.ok(camera)
  const decoder = new Decoder({
    initialState,
    colors: DEFAULT,
    options: { cameras: 6, states: 30, rounds: 2, keep: 2, regrips: 0 },
  })
  decoder.learn(first, camera)
  decoder.begin(0)
  decoder.step(first, 20)
  const blank = { ...first, data: new Uint8ClampedArray(first.data.length).fill(120), faces: undefined }
  for (const t of [40, 120, 220]) decoder.step(blank, t)
  assert.equal(decoder.search.frames.length, 1)
  const x = camera.x + 3.35 * camera.s
  const moved = { ...blank, data: renderFree(initialState, { x }) }
  for (const t of [320, 350, 380, 410]) decoder.step(moved, t)
  const last = decoder.search.frames.at(-1)
  assert.equal(last.atMs, 410)
  assert.ok(Math.abs(last.cameras[last.leaders[0].camera].camera.x - x) < camera.s / 2)
  assert.deepEqual(trace(decoder.search).blind, [{ from: 20, to: 320 }])
  assert.deepEqual(trace(decoder.search).steps, [])
})

test('a stale end time cannot anchor the first turn after a gap', () => {
  const r = new Readings(options)
  const late = reading()
  late.steps[1].to = 990
  r.add(late, false)
  r.add(reading(), true)
  assert.deepEqual(moves(read(r)), ['R'])
})

test('post-loss completion uses both timings while the opening keeps forward time', () => {
  const r = new Readings(options)
  const reverse = reading()
  reverse.steps[0].to = 180
  reverse.steps[1].to = 810
  r.add(reverse, true)
  r.add(reading(), false)
  assert.deepEqual(
    read(r)
      .events.filter((e) => e.type === 'move')
      .map((e) => e.atMs),
    [190, 830],
  )
})

test('the last visible turn and the gap share one time when the forward fit settles late', () => {
  for (const backwardFirst of [true, false]) {
    const r = new Readings(options)
    const forward = reading({ checks: [] })
    const reverse = reading({ checks: [] })
    reverse.steps[0].to = 130
    for (const backward of [backwardFirst, !backwardFirst]) r.add(backward ? reverse : forward, backward)
    const { events } = read(r)
    assert.deepEqual(
      events.slice(1, -1).map((e) => [e.type, e.atMs]),
      [
        ['move', 160],
        ['gap', 160],
      ],
    )
  }
})

test('a guessed inverse cannot erase the visible turn immediately before a cover', () => {
  const steps = [
    { face: 1, prime: 0, from: 80, to: 190 },
    { face: 1, prime: 1, from: 300, to: 450 },
  ]
  assert.equal(turnsOf(reading({ steps, blind: [] }), SOLVED).length, 0)
  const list = turnsOf(reading({ steps }), SOLVED)
  assert.deepEqual(
    list.flatMap((t) => t.moves.map((m) => m.move)),
    ['R', "R'"],
  )
  assert.equal(list.at(-1).after, SOLVED)
})

test('a step starting on the first frame back cannot absorb a later opposite-face turn', () => {
  const steps = [
    { face: 5, prime: 0, from: gap.to, to: 670 },
    { face: 2, prime: 1, from: 810, to: 910 },
  ]
  for (const backward of [false, true]) {
    const list = turnsOf(reading({ steps }), SOLVED, backward)
    assert.deepEqual(
      list.map((t) => t.moves.map((m) => m.move)),
      [['B'], ["F'"]],
    )
    assert.equal(list[1].from, 810)
    assert.equal(list[1].before, list[0].after)
  }
})

test('a first reader with more moves cannot override a known cover', () => {
  const r = new Readings(options)
  r.add(reading({ checks: [] }), false)
  r.add(reading({ checks: [] }), true)
  const log = read(r)
  const events = log.events
  events.splice(2, 0, { type: 'move', atMs: 300, move: 'U' })
  Object.assign(events[3], { atMs: 400, lastConfirmedIndex: 2 })
  const result = merge({ options, log: readLog(log), stats: {} }, r, 2)
  assert.deepEqual(moves(result.log), ['R'])
  assert.equal(result.stats.moves, 1)
})

// A first reader's log that ends in an open gap after these moves.
const firstLog = ({ initialState, endMs }, turns, gapMs = turns.at(-1)[1]) =>
  readLog({
    initialState,
    elapsedMs: endMs,
    events: [
      { type: 'pose', atMs: 0, source: 'scan', pose, rotation: null },
      ...turns.map(([move, atMs]) => ({ type: 'move', atMs, move, source: 'offline' })),
      { type: 'gap', atMs: gapMs, reason: 'First reader loss', lastConfirmedIndex: turns.length },
      { type: 'finish', atMs: endMs, source: 'automatic', verified: false },
    ],
  })

test('turns left out after a cover do not bring back a first reading that lacks them', () => {
  const blind = [{ from: 400, to: 700 }]
  const clip = {
    ...options,
    initialState: ['R', 'F', "U'", 'F', "D'"].reduce(turn, SOLVED),
    endMs: 1500,
  }
  // The first reader took F' for L before it lost the cube.
  const first = firstLog(clip, [
    ['D', 130],
    ['L', 320],
  ])
  const front = [['D', 50]]
  // The second F' hides a pair, so the turns after the cover prove no resume.
  const after = [
    ['U', 800],
    ["F'**", 900],
    ["R'", 1000],
  ]
  for (const back of [front, []]) {
    const r = new Readings(clip)
    r.add(reading({ steps: stepsOf([...front, ["F'", 150], ...after]), checks: [], blind }), false)
    r.add(reading({ steps: stepsOf([...back, ...after]), checks: [], blind }), true)
    const { log, stats } = merge({ options: clip, log: first, stats: {} }, r, 2)
    assert.equal(shown(log), 'gap finish')
    assert.equal(stats.moves, 0)
  }
})

// Searches of one clip after a hand covered the cube before the start. Progress
// reports are replaced by the next report of the same direction.
function coveredBefore(truth, reports, { checks = [], blind = [], endMs = 2000 } = {}) {
  const names = truth.split(' ')
  const undo = names.map((m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'"))
  const states = [undo.reduceRight(turn, SOLVED)]
  for (const m of names) states.push(turn(states.at(-1), m))
  const clip = { ...options, initialState: states[0], endMs }
  const seen = {
    checks: checks.map(([i, from, to]) => ({ state: states[i], from, to, count: 6 })),
    blind: [{ from: -300, to: -100 }, ...blind],
  }
  const r = new Readings(clip)
  for (const { backward = false, progress = false, turns } of reports) {
    const trace = reading({ steps: stepsOf(turns), ...seen })
    r.add(trace, backward)
    if (!progress) r.finish(trace, backward)
  }
  const merged = (turns) => shown(merge({ options: clip, log: firstLog(clip, turns), stats: {} }, r, 2).log)
  return { r, clip, merged, log: readLog({ ...r.events(clip), initialState: states[0] }) }
}

test('turns left out before the first logged turn leave a gap at the start', () => {
  // Four turns are made and taken back. Both searches agreed on U F D for a
  // while, but F hides a pair. Later they miss all eight and start with R.
  const end = [
    ['R', 1300],
    ['F', 1450],
    ['L', 1600],
  ]
  const undo = [
    ["D'", 840],
    ["F'", 950],
    ["U'", 1060],
    ["B'", 1170],
  ]
  const { r, log } = coveredBefore(
    "B U F D D' F' U' B' R F L",
    [
      {
        turns: [
          ['B', 100],
          ['U', 220],
          ['F**', 340],
          ['D', 460],
          ['L', 1000],
          ['B', 1150],
        ],
      },
      { backward: true, progress: true, turns: [['U', 220], ['F', 340], ['D', 460], ...undo, ...end] },
      { backward: true, turns: end },
      { turns: end },
    ],
    { checks: [[4, 700, 800]] },
  )
  assert.equal(shown(log), 'gap at 1300 R F L finish')
  assert.equal(log.events[1].atMs, 0)
  assert.equal(replay(log).verified, false)
  assert.equal(r.complete(), false)
})

test('a left-out turn that was taken back later leaves a gap even where its neighbors join', () => {
  const end = [
    ["R'", 820],
    ['U', 960],
    ['L', 1200],
  ]
  // The first search ended at a U that hides a pair. The later ones miss U and
  // its inverse, so the start joins R' without them.
  const early = [
    { turns: [['U**', 100]] },
    { backward: true, progress: true, turns: [['U', 100], ["F'", 340], ['F', 580], ["U'", 700], ...end] },
  ]
  const late = [{ turns: end }, { backward: true, turns: end }]
  const { r, clip, log } = coveredBefore("U F' F U' R' U L", [...early, ...late], {
    checks: [[2, 430, 570]],
  })
  assert.equal(shown(log), "gap at 820 R' U L finish")
  assert.equal(r.complete(), false)
  // Without the left-out turn the reading is whole. The first reader's log
  // must not stand in for one that only now has a gap.
  const rest = r.route().flatMap(({ one }) => (r.dropsInside(one) ? [] : [one]))
  assert.equal(
    [...rest, undefined].every((one, i) => r.joined(rest[i - 1], one)),
    true,
  )
  const { log: merged } = merge({ options: clip, log: firstLog(clip, end), stats: {} }, r, 2)
  assert.equal(shown(merged), "gap at 820 R' U L gap finish")
})

test('a left-out turn that was taken back at the end leaves a gap after the last logged turn', () => {
  const start = [
    ["R'", 100],
    ['U', 340],
    ['L', 580],
  ]
  const back = [...start, ['D', 820], ["F'", 1060], ['F', 1300], ["D'", 1420]]
  const reports = [
    { turns: [...start, ['D**', 820]] },
    { backward: true, progress: true, turns: back },
    { turns: start },
    { backward: true, turns: start },
  ]
  const { r, log } = coveredBefore("R' U L D F' F D'", reports, { checks: [[5, 1150, 1290]] })
  assert.equal(r.route().length, 4)
  assert.equal(shown(log), "R' U L gap finish")
  assert.equal(r.complete(), false)
})

test('a left-out loop of turns after the last logged turn leaves a gap without any rest', () => {
  // R2 L2 U2 D2 twice leads back to the same state, and no turn takes another
  // back. The reading that hid a pair ended before F, so only the mark on F
  // is left to show that the loop was taken out.
  const start = [
    ["B'", 100],
    ['U', 340],
    ['F', 580],
  ]
  const { r, log } = coveredBefore("B' U F R2 L2 U2 D2 R2 L2 U2 D2", [
    { progress: true, turns: [...start, ['R2L2', 820]] },
    { turns: start },
    {
      backward: true,
      turns: [
        ['R2L2**', 820],
        ['U2D2', 970],
        ['R2L2', 1120],
        ['U2D2', 1270],
      ],
    },
    { turns: start },
    { backward: true, turns: start },
  ])
  assert.equal(r.route().length, 4)
  assert.equal(shown(log), "B' U F gap finish")
  assert.equal(r.complete(), false)
})

test('a jump to the end state does not pass over turns that were left out after the cover', () => {
  const blind = [{ from: 400, to: 700 }]
  const back = [
    ['R2L2', 900],
    ['U2D2', 1050],
    ['R2L2', 1200],
    ['U2D2', 1350],
  ]
  const early = [['B', 100]]
  const initialState = ["B'"].reduce(turn, SOLVED)
  const clip = { ...options, initialState, endMs: 1500 }
  // The finished searches saw only the resting end state after the cover.
  const samples = new Map(
    [720, 760, 800].map((ms) => [ms, { observed: Array(54).keys().toArray(), rivals: [] }]),
  )
  const terminal = [{ state: SOLVED, pose, from: 720, to: 800, samples }]
  const searched = (...reports) => {
    const r = new Readings(clip)
    for (const backward of [false, true]) {
      const trace = {
        ...reading({ steps: stepsOf(early), checks: [], blind }),
        terminal,
        endView: 'matched',
      }
      r.add(trace, backward)
      r.finish(trace, backward)
    }
    for (const [side, turns] of reports.entries())
      r.add({ ...reading({ steps: stepsOf(turns), checks: [], blind }), endView: 'matched' }, !!side)
    return shown(readLog({ ...r.events(clip), initialState }))
  }
  assert.equal(searched(), 'B gap at 800 finish')
  // Later ones agreed on three turns more, but the middle one hides a pair.
  const [first, middle, last] = back
  assert.equal(searched([...early, first, ['U2D2**', middle[1]], last], back), 'B gap finish')
  // One left out before the cover does not stop the jump.
  assert.equal(searched([...early, ['R**', 310]], [...early, ['R', 310]]), 'B gap at 800 finish')
})

test('wherever turns are left out, the log shows a gap over them and is not verified', () => {
  const same = (a, b) => a.before === b.before && a.after === b.after && a.from === b.from
  const places = { before: 0, between: 0, after: 0, all: 0 }
  for (let seed = 0; seed < 4000; seed++) {
    const made = madeReadings(seed)
    const r = readMade(Readings, made)
    const chain = r.chain()
    const route = r.route().map(({ one }) => one)
    const out = route.map((one) => !chain.some((t) => same(t, one)))
    const { events } = r.events(made.clip)
    const { verified } = events.at(-1)
    assert.equal(r.complete(), verified, `seed ${seed}`)
    if (!out.includes(true)) continue
    assert.equal(verified, false, `seed ${seed}`)
    const gaps = events.flatMap((e, i) => {
      const next = events.slice(i).find((later) => later.type === 'recovery')
      return e.type === 'gap' ? [[e.atMs, next?.atMs ?? made.clip.endMs]] : []
    })
    for (const [i, one] of route.entries())
      if (out[i])
        assert.ok(
          gaps.some(([from, to]) => from <= one.from && to >= one.to),
          `seed ${seed}`,
        )
    const [first, last] = [out.indexOf(false), out.lastIndexOf(false)]
    if (first < 0) places.all++
    else {
      places.before += out.indexOf(true) < first
      places.between += out.slice(first, last).includes(true)
      places.after += out.lastIndexOf(true) > last
    }
  }
  for (const [place, count] of Object.entries(places)) assert.ok(count > 100, `${place} ${count}`)
})

test('a first reading does not stand in for a log that is empty because its turns were left out', () => {
  // The searches agree on U F D after a cover before the start. F hides a pair,
  // so nothing proves that resume and the log stays empty.
  const turns = [
    ['U', 220],
    ['F**', 340],
    ['D', 460],
  ]
  const { merged, log } = coveredBefore('B U F D', [
    { turns: [['B', 100], ...turns] },
    { backward: true, turns },
  ])
  assert.equal(shown(log), 'gap finish')
  // A first reading that holds them all does not show which turn hid what.
  const first = [
    ['B', 180],
    ['U', 300],
    ['F', 420],
    ['D', 540],
  ]
  const late = first.map(([move, atMs], i) => [move, i ? 900 + 10 * i : atMs])
  for (const one of [first, first.with(2, ['L', 420]), first.slice(0, 2), late])
    assert.equal(merged(one), 'gap finish')
})

test('a first reading is timed against the turns as the log would show them', () => {
  // The first agreed turn is logged halfway between its two short readings,
  // which is before the forward one even starts.
  const { r, clip } = coveredBefore('B U F D', [])
  const blind = [{ from: -300, to: -100 }]
  const [start, first, ...rest] = stepsOf([
    ['B', 400],
    ['U', 700],
    ['F', 1000],
    ['D', 1100],
  ])
  r.add(reading({ steps: [start, { ...first, to: 710 }, ...rest], checks: [], blind }), false)
  r.add(reading({ steps: [{ ...first, from: 640, to: 650 }, ...rest], checks: [], blind }), true)
  const late = (atMs) =>
    firstLog(clip, [
      ['B', 500],
      ['U', atMs],
      ['F', 1290],
      ['D', 1300],
    ])
  const moved = (log) => shown(merge({ options: clip, log, stats: {} }, r, 2).log)
  assert.equal(moved(late(1280)), 'B U F D gap finish')
  // The late U is now another turn, which only the first reader saw. It is past
  // the end of D, so it is in the open gap.
  assert.equal(moved(late(1281)), 'gap at 640 U F D gap finish')
})

test('a first reading does not fill the gap of a turn that hides a pair', () => {
  const turns = [
    ['R', 100],
    ['U', 300],
  ]
  const { merged, log } = coveredBefore('R U', [
    { turns: turns.with(1, ['U**', 300]) },
    { backward: true, turns },
  ])
  assert.equal(shown(log), 'R gap finish')
  assert.equal(merged([['R', 180]]), 'R gap finish')
  assert.equal(merged(seenBy(turns)), 'R gap finish')
  // It read U where both searches have R, and R not at all.
  assert.equal(merged([['U', 170]]), 'gap at 100 R gap finish')
})

test('a first reading must not hold another move where a turn that hides a pair was left out', () => {
  const turns = [
    ['R', 100],
    ['U', 400],
    ['F', 700],
    ['L', 1000],
  ]
  const { merged, log } = coveredBefore('R U F L D', [
    { turns: [...turns, ['D**', 1300]] },
    { backward: true, turns: [...turns, ['D', 1300]] },
  ])
  assert.equal(shown(log), 'R U F L gap finish')
  // Nor may the right one stay, as nothing tells the two apart.
  for (const more of [[['B', 1380]], [['D', 1380]], []])
    assert.equal(merged([...seenBy(turns), ...more]), 'R U F L gap finish')
})

test('a gap of its own does not replace a turn that hides a pair in a first reading', () => {
  const turns = [
    ['R', 100],
    ['U**', 400],
    ["U'**", 700],
    ['F', 1300],
    ['L**', 1600],
  ]
  // The backward reading has U 20 ms later and U' 20 ms earlier.
  const back = turns.map(([move, from], i) => [move, from + [0, 20, -20, 0, 0][i]])
  const { r, clip } = coveredBefore("R U U' F L", [{ turns }, { backward: true, turns: back }], {
    checks: [[2, 500, 690]],
  })
  const first = firstLog(clip, [
    ['R', 180],
    ['F', 1380],
  ])
  const { log } = merge({ options: clip, log: first, stats: {} }, r, 2)
  assert.equal(shown(log), 'R gap at 1300 F gap finish')
  assert.equal(log.events[2].atMs, 180)
  // Nor does the first log stay with its own gap over both turns.
  const state = r.route().at(-2).one.before
  const keeps = (gapMs, recoveryMs) => {
    const events = structuredClone(first.events)
    events.splice(
      2,
      0,
      { type: 'gap', atMs: gapMs, reason: 'First reader loss', lastConfirmedIndex: 1 },
      { type: 'recovery', atMs: recoveryMs, source: 'offline', state, pose },
    )
    events.at(-2).lastConfirmedIndex = 4
    const own = readLog({ ...first, events })
    return isDeepStrictEqual(merge({ options: clip, log: own, stats: {} }, r, 2).log, own)
  }
  assert.equal(keeps(180, 1290), false)
  assert.equal(keeps(420, 760), false)
})

test('one turn of a first reading does not stand for two turns of the searches', () => {
  const turns = [
    ['R', 100],
    ['U**', 400],
    ["U'**", 700],
    ['U', 1300],
    ["U'", 1600],
    ['F', 1900],
  ]
  const { r, merged } = coveredBefore("R U U' U U' F", [{ turns }, { backward: true, turns }], {
    checks: [
      [2, 500, 690],
      [1, 800, 990],
      [2, 1400, 1590],
    ],
    endMs: 2500,
  })
  assert.equal(r.route().length, 6)
  // The second U and U' are logged, and each U of the first reader could be
  // either. Where it saw both, the first two leave the gap that was there.
  const once = [
    ['R', 180],
    ['U', 930],
    ["U'", 1230],
    ['F', 1980],
  ]
  const both = seenBy(turns).map(([move, atMs]) => [move.replace('**', ''), atMs])
  assert.equal(merged(both), "R gap at 1300 U U' F gap finish")
  assert.equal(merged(once), "R gap at 1300 U U' F gap finish")
})

test('a gap of its own does not let a first reading hold a move the searches did not', () => {
  // D hides a pair, and the first reader logged B at the gap over it.
  const turns = [
    ['R', 100],
    ['U', 400],
    ['F', 700],
    ['L', 1000],
  ]
  const { r, clip } = coveredBefore('R U F L D', [
    { turns: [...turns, ['D**', 1300]] },
    { backward: true, turns: [...turns, ['D', 1360]] },
  ])
  const first = firstLog(clip, [...turns.map(([move, from]) => [move, from + 80]), ['B', 1360]])
  const { log } = merge({ options: clip, log: first, stats: {} }, r, 2)
  assert.equal(shown(log), 'R U F L gap finish')
})

test('a first reading must not hold another move next to its own gap in the middle', () => {
  const turns = [
    ['R', 100],
    ['U**', 400],
    ['F', 900],
    ['L', 1200],
  ]
  const { r, clip } = coveredBefore(
    'R U F L',
    [
      { turns },
      { backward: true, turns: turns.map(([move, from]) => [move, move === 'U**' ? 480 : from]) },
    ],
    { endMs: 1700 },
  )
  const own = firstLog(clip, [
    ['R', 180],
    ['B', 480],
    ['F', 980],
    ['L', 1280],
  ])
  const state = r.route().at(-2).one.before
  own.events.splice(
    3,
    0,
    { type: 'gap', atMs: 480, reason: 'First reader loss', lastConfirmedIndex: 2 },
    { type: 'recovery', atMs: 890, source: 'offline', state, pose },
  )
  own.events.at(-2).lastConfirmedIndex = 6
  const { log } = merge({ options: clip, log: readLog(own), stats: {} }, r, 2)
  assert.equal(shown(log), 'R gap at 900 F L gap finish')
})

test('a first reading must not hold another move where agreed turns of a loop were left out', () => {
  // R2 L2 U2 D2 twice leads back to the same state. The whole loop is left out.
  const start = [
    ["B'", 100],
    ['U', 340],
    ['F', 580],
  ]
  const loop = [
    ['R2L2**', 820],
    ['U2D2', 970],
    ['R2L2', 1120],
    ['U2D2', 1270],
  ]
  const first = [
    ["B'", 180],
    ['U', 420],
    ['F', 660],
  ]
  // Where only one direction saw the loop, no agreed turn is left out. The first
  // reading then stays with its wrong D, as it did before turns were left out.
  for (const [name, from, more, expected] of [
    ['D before the loop', 820, ['D', 740], "B' U F gap finish"],
    ['known limit: only one direction saw the loop', 880, ['D', 860], "B' U F D gap finish"],
  ]) {
    const { r, clip } = coveredBefore(
      "B' U F R2 L2 U2 D2 R2 L2 U2 D2",
      [
        { progress: true, turns: [...start, ['R2L2', from]] },
        { turns: start },
        { backward: true, turns: loop },
        { turns: start },
        { backward: true, turns: start },
      ],
      { endMs: 1700 },
    )
    // Stopped by hand while a third search still ran.
    r.awaitingFinal = true
    const log = firstLog(clip, [...first, more])
    const { log: merged } = merge({ options: clip, log, stats: {} }, r, 3)
    assert.equal(shown(merged), expected, name)
  }
})

test('a first reading must not stand in for a log with a gap where a pair was dropped', () => {
  // F F' was dropped between R and U, which join. Only the gap tells of it.
  const { r, clip } = coveredBefore(
    "R F F' U L",
    [
      {
        turns: [
          ['R', 100],
          ['F', 300],
          ["F'", 380, 60],
          ['U', 700, 10],
          ['L', 1000],
        ],
      },
      {
        backward: true,
        turns: [
          ['R', 100],
          ['U', 640, 10],
          ['L', 1000],
        ],
      },
    ],
    { checks: [[1, 470, 630]] },
  )
  for (const atMs of [710, 1280, 1281, 1300]) {
    const log = firstLog(clip, [
      ['R', 180],
      ['U', atMs],
      ['L', 1300],
    ])
    assert.equal(
      shown(merge({ options: clip, log, stats: {} }, r, 2).log),
      'R gap at 630 U L gap finish',
      `U at ${atMs}`,
    )
  }
})

test('a first reading gives way to a verified log, but not to one without any turn', () => {
  // U and its inverse lead back to the start, so even no turn at all would join.
  const clip = { ...options, initialState: SOLVED, endMs: 1000 }
  const steps = stepsOf([
    ['U', 100],
    ["U'", 600],
  ])
  const checks = [{ state: turn(SOLVED, 'U'), from: 250, to: 550, count: 6 }]
  const first = firstLog(clip, [
    ['U', 180],
    ["U'", 680],
  ])
  for (const [seen, expected] of [
    [steps, "U U' finish"],
    [[], "U U' gap finish"],
  ]) {
    const r = new Readings(clip)
    for (const backward of [false, true]) {
      const trace = reading({ steps: seen, checks: seen.length ? checks : [], blind: [] })
      r.add(trace, backward)
      r.finish(trace, backward)
    }
    const { log } = merge({ options: clip, log: first, stats: {} }, r, 2)
    assert.equal(shown(log), expected)
    assert.equal(replay(log).verified, seen.length > 0)
  }
})

// The whole analysis with made-up workers. Worker 0 is the first reader. The
// others come in the order in which the searches start.
function analysed(clip, log, play) {
  const workers = []
  const results = []
  const analysis = new Analysis(() => {
    const worker = { postMessage: (job) => (worker.job = job), terminate() {} }
    workers.push(worker)
    return worker
  })
  analysis.onmessage = ({ data }) => data.log && results.push(data)
  analysis.postMessage({ blob: null, options: clip })
  const send = (i, data) => workers[i].onmessage({ data })
  send(0, { log, stats: { suggestions: [] } })
  play(send, analysis, workers, results)
  assert.equal(results.length, 1)
  return { ...results[0], searches: workers.length - 1 }
}

// One solve in which the searches and the first reader saw different pairs. The
// searches run one after the other, and the analysis is stopped after them.
function stopped(truth, log, searches, { endMs = 3000, ...rest } = {}) {
  const undo = truth.split(' ').map((m) => (m.endsWith("'") ? m[0] : m + "'"))
  const clip = { ...options, initialState: undo.reduceRight(turn, SOLVED), endMs, ...rest }
  return analysed(clip, log(clip), (send, analysis) => {
    for (const [i, { turns, progress }] of searches.entries()) {
      const trace = reading({ steps: stepsOf(turns), checks: [], blind: [] })
      send(i + 1, progress ? { covered: 0.8, trace } : { trace })
    }
    analysis.settle()
  }).log
}
const seenBy = (turns) => turns.map(([move, from]) => [move, from + 80])

test('a pair only the first reader saw leaves a gap where a turn was left out', () => {
  // U hides a pair in one search, so a second stage runs and is stopped. No
  // search saw B B'. It may be a true pair or a misread one.
  const turns = [
    ['R', 100],
    ['U', 400],
    ['F', 900],
    ['L', 1200],
  ]
  const hidden = turns.with(1, ['U**', 400])
  const searches = [{ turns: hidden }, { turns }]
  for (const [pair, expected] of [
    [600, 'R gap at 900 F L gap finish'],
    [1000, 'R gap at 900 F gap at 1200 L gap finish'],
    [1350, 'R gap at 900 F L gap finish'],
    [20, 'gap at 100 R gap at 900 F L gap finish'],
  ]) {
    const first = seenBy([...turns, ['B', pair], ["B'", pair + 60]]).sort((a, b) => a[1] - b[1])
    const log = stopped('R U F L', (clip) => firstLog(clip, first), searches)
    assert.equal(shown(log), expected, `B at ${pair}`)
    assert.equal(replay(log).verified, false)
  }
})

test('a pair only the first reader saw leaves a gap next to one that a search saw', () => {
  const turns = [
    ['R', 100],
    ['U', 900],
    ['L', 1700],
    ["D'", 2000],
  ]
  const pair = [
    ['F', 300],
    ["F'", 450],
  ]
  const first = seenBy([turns[0], ...pair, ...turns.slice(1)])
  // B B' lies in the gap of the first log, in the middle or at the end.
  for (const [at, middle, expected] of [
    [1100, true, "R gap at 900 U gap at 1700 L D' gap finish"],
    [2300, false, "R gap at 900 U L D' gap finish"],
  ]) {
    const seen = [...turns, ['B', at], ["B'", at + 200]].sort((a, b) => a[1] - b[1])
    const log = (clip) => {
      const own = firstLog(clip, first)
      if (!middle) return own
      const state = ['R', 'U'].reduce(turn, clip.initialState)
      const gap = { type: 'gap', atMs: 980, reason: 'First reader loss', lastConfirmedIndex: 4 }
      own.events.splice(5, 0, gap, { type: 'recovery', atMs: 1650, source: 'offline', state, pose })
      own.events.at(-2).lastConfirmedIndex = own.events.length - 3
      return readLog(own)
    }
    const truth = seen.toSpliced(1, 0, ...pair).map(([move]) => move)
    const merged = stopped(truth.join(' '), log, [{ turns: seen }, { turns, progress: true }])
    assert.equal(shown(merged), expected)
  }
})

test('a first reading is kept as before where no agreed turn is left out', () => {
  // Both searches missed F F' and the last pair. The first reader lost the cube
  // in the middle of that one, so B stands next to its gap.
  const turns = [
    ['R', 100],
    ['U', 700],
    ['L', 1000],
    ["D'", 1300],
  ]
  const first = seenBy([turns[0], ['F', 250], ["F'", 400], ...turns.slice(1), ['B', 1500]])
  const log = stopped("R F F' U L D' B B'", (clip) => firstLog(clip, first), [
    { turns },
    { turns, progress: true },
  ])
  assert.equal(shown(log), "R F F' U L D' B gap finish")
})

test('a gap of the first reader stays where a turn was left out elsewhere', () => {
  // It lost the cube between F and L. No search saw anything there.
  const turns = [
    ['R', 100],
    ['U', 400],
    ['F', 700],
    ['L', 1400],
  ]
  const own = (clip) => {
    const log = firstLog(clip, seenBy(turns))
    const state = ['R', 'U', 'F'].reduce(turn, clip.initialState)
    const gap = { type: 'gap', atMs: 780, reason: 'First reader loss', lastConfirmedIndex: 3 }
    log.events.splice(4, 0, gap, { type: 'recovery', atMs: 1300, source: 'offline', state, pose })
    log.events.at(-2).lastConfirmedIndex = log.events.length - 3
    return readLog(log)
  }
  const log = stopped('R U F L', own, [{ turns: turns.with(1, ['U**', 400]) }, { turns }])
  assert.equal(shown(log), 'R gap at 700 F gap at 1400 L gap finish')
})

test('a gap of the first reader before a turn that it missed stays', () => {
  // It found the cube at 90, but did not see R. U hides a pair.
  const turns = [
    ['R', 200],
    ['U', 500],
    ['F', 800],
  ]
  const own = (clip) => {
    const log = firstLog(clip, seenBy(turns.slice(1)))
    const gap = { type: 'gap', atMs: 0, reason: 'First reader loss', lastConfirmedIndex: 0 }
    const state = clip.initialState
    log.events.splice(1, 0, gap, { type: 'recovery', atMs: 90, source: 'offline', state, pose })
    log.events.at(-2).lastConfirmedIndex = log.events.length - 3
    return readLog(log)
  }
  const log = stopped('R U F', own, [{ turns: turns.with(1, ['U**', 500]) }, { turns }])
  assert.equal(shown(log), 'gap at 200 R gap at 800 F gap finish')
})

test('a pair that only the first reader saw inside a long turn takes that turn along', () => {
  // The searches read L B B' L as one L2. There is no agreed state inside it.
  const turns = [
    ['U', 100],
    ['L', 400],
    ['L', 1200],
    ['F', 1500],
  ]
  const searches = [{ turns: turns.with(0, ['U**', 100]) }, { turns }]
  const merged = (...middle) => {
    const first = seenBy([turns[0], ...middle, turns[3]])
    return shown(stopped("U L B B' L F", (clip) => firstLog(clip, first), searches))
  }
  const half = ['L2', 1200]
  assert.equal(merged(half), 'gap at 400 L2 F gap finish')
  assert.equal(merged(['B', 620], ["B'", 820], half), 'gap at 1500 F gap finish')
  // One that it saw just before the end of the turn is past it.
  assert.equal(merged(half, ['B', 1210]), 'gap at 400 L2 gap at 1500 F gap finish')
  assert.equal(merged(['B', 1190], half), 'gap at 400 L2 gap at 1500 F gap finish')
  // Known limit: L L is not taken for the L2 that it is, which costs a gap.
  assert.equal(merged(turns[1], turns[2]), 'gap at 400 L2 gap at 1500 F gap finish')
})

test('an unfinished search leaves the end open next to an earlier gap too', () => {
  const turns = [
    ['R', 100],
    ['U', 700],
  ]
  // One search read F F' before the U, and neither was the last one.
  const pair = [
    ['F', 300],
    ["F'", 500],
  ]
  for (const unfinished of [true, false]) {
    const { r, clip } = coveredBefore("R F F' U", [])
    for (const [i, list] of [turns, [turns[0], ...pair, turns[1]]].entries())
      r.add(reading({ steps: stepsOf(list), checks: [], blind: [] }), !!i)
    r.awaitingFinal = unfinished
    const { log } = merge({ options: clip, log: firstLog(clip, [['R', 180]]), stats: {} }, r, 2)
    assert.equal(shown(log), unfinished ? 'R gap at 700 U gap finish' : 'R gap at 700 U finish')
  }
})

test('a turn that only the first reader saw decides where the log can go on', () => {
  const turns = [
    ['R', 100],
    ['U', 400],
    ['F', 900],
    ['L', 1200],
  ]
  const merged = (list, first, checks = [], unfinished = false) => {
    const reports = [{ turns: list }, { turns: list, backward: true }]
    const { r, clip } = coveredBefore('R U F L', reports, { checks })
    r.awaitingFinal = unfinished
    const log = firstLog(clip, first)
    return shown(merge({ options: clip, log, stats: {} }, r, 2).log)
  }
  // A rest before the pair does not close the gap that the pair is in.
  const hidden = turns.with(1, ['U**', 400])
  const [a, b, c, d] = seenBy(turns)
  const rest = [[2, 780, 860]]
  assert.equal(merged(hidden, [a, b, c, d], rest), 'R gap at 860 F L gap finish')
  assert.equal(merged(hidden, [a, b, ['B', 865], ["B'", 870], c, d], rest), 'R gap at 900 F L gap finish')
  // Of two turns with the same name, the one closer in time is the same turn.
  assert.equal(merged(hidden, [a, b, ['F', 700], c, d]), 'R gap at 900 F L gap finish')
  assert.equal(merged(hidden, [a, b, c, ['F', 1190], d]), 'R gap at 900 F gap at 1200 L gap finish')
  // A log that both searches verified stays as it is. While one of them is
  // unfinished, the D opens a gap and the end stays open too.
  const short = [a, ['D', 300], ['F', 990]]
  assert.equal(merged(turns, short, [], false), 'R U F L finish')
  assert.equal(merged(turns, short, [], true), 'R gap at 400 U F L gap finish')
})

test('the end jump does not pass over a turn that only the first reader saw', () => {
  const { r, clock } = terminalExample()
  const merged = (...first) =>
    shown(merge({ options: clock, log: firstLog(clock, first), stats: {} }, r, 2).log)
  assert.equal(merged(['U', 100]), 'gap at 80 R gap at 790 finish')
  assert.equal(merged(['U', 100], ['F', 760]), 'gap at 80 R gap finish')
})

test('a gap of the first reader does not hide turns that the searches agree on', () => {
  const turns = [
    ['R', 100],
    ['U', 400],
    ['F', 700],
    ['L', 1000],
  ]
  const lost = (clip) => firstLog(clip, seenBy(turns.slice(0, 1)))
  const log = stopped('R U F L', lost, [{ turns: turns.with(1, ['U**', 400]) }, { turns }])
  assert.equal(shown(log), 'R gap at 700 F L gap finish')
})

test('an analysis that ends early keeps a pair that only the first reader saw', () => {
  const names = ['R', 'F', "F'", 'U', 'L', "D'"]
  const start = ['D', "L'", "U'", "R'"].reduce(turn, SOLVED)
  const clip = { ...options, initialState: start, endMs: 2000, initialSource: 'scan' }
  const at = [180, 330, 480, 780, 1080, 1380]
  const first = (extra = []) => firstLog(clip, [...names.map((move, i) => [move, at[i]]), ...extra])
  const missed = stepsOf([
    ['R', 100],
    ['U', 700],
    ['L', 1000],
    ["D'", 1300],
  ])
  const trace = reading({ steps: missed, checks: [], blind: [] })
  const ended = (log, end) => shown(analysed(clip, log, end).log)
  const partly = (send, from = 1) => {
    send(from, { trace })
    send(from + 1, { covered: 0.8, trace })
  }
  const ways = {
    'stopped by the user': (send, analysis) => (partly(send), analysis.settle()),
    'time limit': (send, analysis) => (partly(send), analysis.settle(true)),
    'the backward search fails every time': (send) => {
      for (const from of [1, 3, 5]) {
        partly(send, from)
        send(from + 1, { error: 'x' })
      }
    },
  }
  for (const [name, end] of Object.entries(ways)) {
    assert.equal(ended(first(), end), "R F F' U L D' gap finish", name)
    // A further turn can be half of a pair that ends in the first reader's gap.
    assert.equal(ended(first([['B', 1450]]), end), "R F F' U L D' B gap finish", name)
  }
})

test('the first log does not change how many searches an undone turn needs', () => {
  const start = ["F'", 'U', "U'", "R'"].reduce(turn, SOLVED)
  const clip = { ...options, initialState: start, endMs: 2000, initialSource: 'scan' }
  const all = [
    ['R', 100],
    ['U', 400],
    ["U'", 700],
    ['F', 1000],
  ]
  const without = [all[0], all[3]]
  // The cube rests between the two, or no search could tell that they happened.
  const rest = { state: ['R', 'U'].reduce(turn, start), from: 490, to: 690, count: 6 }
  const log = (turns) =>
    firstLog(
      clip,
      turns.map(([move, from]) => [move, from + 80]),
    )
  const firsts = [log(all), log(without), log([['L', 100]])]
  // Three stages of two searches, and never more, where only one sees the pair.
  for (const [seen, searches, text] of [
    [[all, all], 2, "R U U' F"],
    [[all, without], 6, 'R gap at 1000 F'],
    [[without, all], 6, 'R gap at 1000 F'],
  ]) {
    for (const first of firsts) {
      const result = analysed(clip, first, (send, _, workers, results) => {
        for (let i = 1; i < workers.length && i < 50 && !results.length; i++) {
          const { backward, span } = workers[i].job.settings
          const steps = stepsOf(seen[+backward])
          const checks = seen[+backward] === all ? [rest] : []
          send(i, span ? { error: 'x' } : { trace: reading({ steps, checks, blind: [] }) })
        }
      })
      assert.equal(result.searches, searches, text)
      // The last first log ends before F, so its gap does not reach the end.
      const open = searches > 2 && first !== firsts[2]
      assert.equal(shown(result.log), text + (open ? ' gap finish' : ' finish'))
    }
  }
})

test('a pair that a search saw leaves a gap, and so does one that only the first reader saw', () => {
  // Both searches missed B B'. One also saw F F', or a pair hidden by U.
  const all = [
    ['R', 100],
    ['F', 250],
    ["F'", 400],
    ['U', 700],
    ['L', 1000],
    ['B', 1150],
    ["B'", 1300],
    ["D'", 1600],
  ]
  const without = (faces) => all.filter(([move]) => !faces.includes(move[0]))
  const hidden = without('FB').with(1, ['U**', 700])
  for (const [truth, seen, first, expected] of [
    ["R F F' U L B B' D'", without('B'), all, "R gap at 700 U L gap at 1600 D' gap finish"],
    ["R F F' U L B B' D'", without('B'), without('F'), "R gap at 700 U L gap at 1600 D' gap finish"],
    ["R F F' U L D'", without('B'), without('FB'), "R gap at 700 U L D' gap finish"],
    ["R U L B B' D'", hidden, without('F'), "R gap at 1000 L gap at 1600 D' gap finish"],
    ["R U L B B' D'", hidden, without('FU'), "R gap at 1000 L gap at 1600 D' gap finish"],
  ]) {
    const { r, merged } = coveredBefore(
      truth,
      [{ turns: seen }, { backward: true, progress: true, turns: without('FB') }],
      { endMs: 2300 },
    )
    for (const unfinished of [true, false]) {
      r.awaitingFinal = unfinished
      assert.equal(merged(seenBy(first)), expected)
    }
  }
})

test('a first reading that holds every agreed turn stays whole where the searches disagree', () => {
  // The searches disagree about the first two turns and agree on L D' B.
  const turns = (first, second) => [
    [first, 100],
    [second, 300],
    ['L', 600],
    ["D'", 900],
    ['B', 1200],
  ]
  const { merged } = coveredBefore("R F L D' B", [
    { turns: turns('R', 'F') },
    { backward: true, turns: turns('R', 'U') },
  ])
  assert.equal(merged(seenBy(turns('R', 'F'))), "R F L D' B gap finish")
  // From another state L D' B are other turns. D has no place in the log.
  assert.equal(merged(seenBy(turns('R', 'D'))), "gap at 600 L D' B gap finish")
})

test('a pair next to two layers that turned in one go leaves a gap', () => {
  const layers = [
    ['R', 100],
    ['L', 100],
  ]
  const turns = [...layers, ['U', 1000]]
  const pair = [
    ['F', 400],
    ["F'", 600],
  ]
  const { merged } = coveredBefore("R L F F' U", [
    { turns: [...layers, ...pair, turns[2]] },
    { backward: true, progress: true, turns },
  ])
  assert.equal(merged(seenBy([...layers, ...pair, turns[2]])), 'R L gap at 1000 U gap finish')
  assert.equal(merged(seenBy(turns)), 'R L gap at 1000 U gap finish')
  // No agreed state lies between R and L, so a pair there takes both along.
  const between = [
    ['R', 176],
    ['F', 177],
    ["F'", 178],
    ['L', 180],
    ['U', 1080],
  ]
  assert.equal(merged(between), 'gap at 1000 U gap finish')
})

test('a first reading must hold the left-out turns even where the log shows others', () => {
  const turns = [
    ['R', 100],
    ['F', 900],
    ['U**', 1050],
    ["R'", 1200],
  ]
  const { merged, log } = coveredBefore("R F U R'", [{ turns }, { backward: true, turns }], {
    blind: [{ from: 400, to: 700 }],
  })
  assert.equal(shown(log), 'R gap finish')
  // It took a turn for L before it lost the cube, and holds none after that.
  const first = [
    ['R', 180],
    ['L', 320],
  ]
  assert.equal(merged(first), 'R gap finish')
})

test('a late contradictory checkpoint from either direction vetoes a previously joined finish', () => {
  for (const backward of [false, true]) {
    const r = new Readings(options)
    const clear = reading({ blind: [], checks: [] })
    r.add(clear, false)
    r.add(clear, true)
    assert.equal(r.complete(), true)
    const other = turn(SOLVED, 'B')
    const evidence = (times) => checkpoints(times.map((ms) => view(ms, other)))
    r.add({ ...clear, checks: evidence([900, 900, 910]) }, backward)
    assert.equal(r.complete(), true)
    r.add({ ...clear, checks: evidence([900, 930, 960]) }, backward)
    r.add(clear, !backward)
    assert.equal(r.complete(), false)
    const log = read(r)
    assert.deepEqual(moves(log), ['R', 'F'])
    assert.deepEqual(
      log.events.slice(-2).map((e) => [e.type, e.atMs]),
      [
        ['gap', 850],
        ['finish', 1000],
      ],
    )
    assert.equal(replay(log).verified, false)
  }
})

test('a missing interval after the final turn remains a gap on either clock', () => {
  for (const backward of [false, true]) {
    const r = new Readings(options)
    const clear = reading({ blind: [], checks: [] })
    r.add(clear, false)
    r.add(clear, true)
    const blind = blindSpans([850, 990, 1005, 1020].map((atMs) => ({ atMs, seen: 12 })))
    r.add({ ...clear, blind }, backward)
    const log = read(r)
    assert.equal(replay(log).verified, false)
    assert.equal(log.events.at(-2).atMs, 850)
    assert.equal(log.elapsedMs, 1000)
  }
})

// Independent strip-cycle truth. Only these artificial observations and
// the initial scan go to the reader. Parentheses remain with the scorer.
function terminalExample(hidden = [], change = () => {}) {
  const actual = ['R', ...hidden]
  const initialState = reference(
    actual
      .toReversed()
      .map((m) => (m.endsWith("'") ? m[0] : m + "'"))
      .join(' '),
  )
  const clock = { ...options, initialState }
  const truth = actual.map((move, i) => ({ move, from: 80 + 200 * i, to: 190 + 200 * i }))
  const steps = truth.map(({ move, from, to }) => ({
    face: pose.indexOf(move[0]),
    prime: +move.endsWith("'"),
    from,
    to,
  }))
  const r = new Readings(clock)
  for (const backward of [false, true]) {
    const frames = [700, 730, 760, 790].map((ms) => ({
      atMs: backward ? -ms : ms,
      checkpoint: SOLVED,
      restPose: pose,
      sample: { observed: Array.from({ length: 27 }, (_, i) => i), rivals: [] },
      leaders: [], // An earlier leader can be pruned before the final trace.
    }))
    const obs = {
      frames,
      trace: { steps, poses: [{ pose, atMs: 0 }], blind: [gap], checks: [], endView: 'matched' },
    }
    change(obs, backward)
    const t = obs.trace
    if (backward) obs.frames.reverse()
    t.terminal = terminalRuns(obs.frames, backward, gap.to, clock.endMs)
    t.checks.push(...checkpoints(obs.frames, backward))
    r.add(t, backward)
    r.finish(t, backward)
  }
  const log = readLog({ initialState, ...r.events(clock) })
  return { log, r, clock, key: { initialState, truth, covers: [gap], fps: 30, transitionMs: null } }
}

test('terminal recovery restores a unique resting state without reconstructing empty, inverse or single covers', () => {
  for (const hidden of [[], ['B', "B'"], ['B']]) {
    const { log, key } = terminalExample(hidden)
    const restored = readLog(JSON.parse(JSON.stringify(log)))
    assert.deepEqual(restored, log)
    assert.deepEqual(moves(log), ['R'])
    assert.deepEqual(
      log.events.slice(2).map((e) => [e.type, e.atMs]),
      [
        ['gap', 190],
        ['recovery', 790],
        ['finish', 1000],
      ],
    )
    const scored = score(restored, key)
    assert.equal(scored.coverPass, true)
    assert.equal(scored.ordered.withheld, hidden.length)
    assert.equal(scored.spans[0].stateRight, true)
    assert.equal(replay(restored, 2).gap, true)
    assert.equal(replay(restored, 3).jump, true)
    assert.equal(replay(restored).state, reference(''))
    assert.equal(replay(restored).verified, false)
    assert.equal(replay(restored).complete, false)
  }
})

test('terminal recovery rejects a missing or ambiguous return, contradictory rest, renewed motion and late loss', () => {
  for (const change of [
    (obs) => {
      obs.frames = []
    },
    (obs) => {
      obs.frames[1].restPose = null
    },
    (obs) => {
      obs.frames.forEach((f) => (f.restPose = 'ULBDRF'))
    },
    (obs) => {
      obs.frames.forEach((f) => (f.checkpoint = state))
    },
    (obs) => {
      obs.frames.forEach((f) => (f.atMs -= 75))
    },
    (obs) => {
      obs.frames.forEach((f) => (f.atMs = -720))
    },
    (obs) => {
      obs.frames.forEach((f) => (f.atMs += 500))
    },
    (obs) => {
      obs.trace.endView = 'conflict'
    },
    (obs) => {
      obs.trace.endView = 'unknown'
    },
    (obs) => {
      obs.trace.blind = [gap, { from: 850, to: 1000 }]
    },
    (obs) => {
      obs.trace.steps = [...obs.trace.steps, { face: 1, prime: 0, from: 810, to: 930 }]
    },
  ]) {
    const { log } = terminalExample([], (obs, backward) => {
      if (backward) change(obs)
    })
    assert.equal(replay(log).gap, true, String(change))
    assert.equal(
      log.events.some((e) => e.type === 'recovery'),
      false,
    )
  }
})

test('terminal uniqueness vetoes a hidden turn and a retained state indistinguishable on sampled stickers', () => {
  const encode = (text) => ({ text, cells: Uint8Array.from(text, (c) => pose.indexOf(c)) })
  const solved = encode(SOLVED)
  const candidate = encode(reference("R U R' U'"))
  const shared = [...SOLVED].flatMap((c, i) => (candidate.text[i] === c ? [i] : []))
  const search = { states: [solved, candidate], rows: [{ id: 0 }] }
  const face = restSample(solved, [0, 1, 2, 4, 6, 7, 8], search)
  assert.equal(uniqueRest(SOLVED, face, face), false)
  const forward = restSample(solved, shared, search)
  assert.equal(uniqueRest(SOLVED, forward, forward), true)
  search.rows.push({ id: 1 })
  const reverse = restSample(solved, shared, search)
  assert.equal(uniqueRest(SOLVED, forward, reverse), false)
  const index = candidate.cells.findIndex((v, i) => v !== solved.cells[i])
  const extra = restSample(solved, [...shared, index], search)
  assert.equal(uniqueRest(SOLVED, extra, reverse), true)
  assert.equal(uniqueRest(SOLVED, reverse, extra), true)
})

test('both directions must exclude rivals at three shared timestamps before recovery', () => {
  const rival = reference("R U R' U'")
  const shared = [...SOLVED].flatMap((c, i) => (rival[i] === c ? [i] : []))
  const extra = [...SOLVED].findIndex((c, i) => rival[i] !== c)
  const trial = (count) =>
    terminalExample([], ({ frames }, backward) => {
      for (const [i, frame] of frames.entries()) {
        const distinguished = !backward && i < count
        frame.sample = {
          observed: distinguished ? [...shared, extra] : shared,
          rivals: backward ? [rival] : [],
        }
      }
    })
  assert.equal(replay(trial(2).log).gap, true)
  assert.equal(trial(3).log.events.at(-2).atMs, 760)
  const shifted = terminalExample([], ({ frames }, backward) => {
    if (backward) frames.forEach((frame) => frame.atMs++)
  })
  assert.equal(replay(shifted.log).gap, true)
})

test('a crowded search keeps all rivals or withholds the entire sample', () => {
  const state = { text: SOLVED, cells: SOLVED }
  const states = []
  for (const first of pose)
    for (const second of pose)
      for (const suffix of ['', '2']) {
        const text = reference(first + ' ' + second + suffix)
        if (text !== SOLVED && !states.some((r) => r.text === text)) states.push({ text, cells: text })
      }
  const sample = (n) =>
    restSample(state, [4, 13, 22], { states, rows: states.slice(0, n).map((_, id) => ({ id })) })
  assert.equal(sample(42).rivals.length, 42)
  assert.equal(sample(64).rivals.length, 64)
  assert.equal(sample(65), null)
})

test('a tied first reading is not kept without a turn that hides a pair', () => {
  const traces = []
  const { clock } = terminalExample(['U', 'F'], ({ trace }) => {
    trace.steps = [...trace.steps.slice(0, 2), ...hiding(trace.steps[2])]
    traces.push(trace)
  })
  // A cover before the start and a disputed first span leave no joined start.
  // F hides a pair, so nothing proves the resume at R either.
  const losses = [
    { from: -300, to: -100 },
    { from: 680, to: 695 },
  ]
  const r = new Readings(clock)
  for (const [side, trace] of traces.entries()) {
    r.observe({ ...trace, blind: losses }, !!side)
    r.add({ ...trace, blind: [...losses, { from: 0, to: 60 }] }, !!side, true)
    r.finish(trace, !!side)
  }
  r.noteEndView('matched')
  assert.equal(
    shown(readLog({ ...r.events(clock), initialState: clock.initialState })),
    'gap at 790 finish',
  )
  // The first reader has R and U right, but not F. Its gap does not say why, so
  // the two right moves are lost with it. The terminal jump stays.
  const log = firstLog(clock, [
    ['R', 190],
    ['U', 390],
  ])
  const { log: merged } = merge({ options: clock, log, stats: {} }, r, 2)
  assert.equal(shown(merged), 'gap at 790 finish')
  assert.equal(merged.events[1].reason, 'Turns not seen from both directions')
})

test('a tied first reading preserves its open boundary and accepts only the supported terminal jump', () => {
  const { r, log, clock } = terminalExample()
  const first = structuredClone(log)
  first.events.splice(-2, 1)
  first.events[2].reason = 'First reader loss'
  const base = { options: clock, log: first, stats: { moves: 1, gaps: 1, recoveries: 0 } }
  const result = merge(base, r, 2)
  assert.equal(result.stats.recoveries, 1)
  assert.equal(result.log.events[2].reason, 'First reader loss')
  assert.equal(result.log.events.at(-2).type, 'recovery')
  assert.equal(replay(result.log).verified, false)
  assert.equal(replay(first).gap, true)
  first.events[1].atMs--
  assert.equal(replay(merge(base, r, 2).log).gap, true)
})
