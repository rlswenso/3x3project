import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, regrip, turn } from '../src/cube.js'
import { layers, moves, runs } from '../src/offline/decoder/turns.js'
import { endEvidence, Readings, turnsOf } from '../src/offline/decoder/readings.js'
import { endView } from '../src/offline/decoder/video.js'
import { disputed } from '../src/offline/decoder/bridge.js'
import { restingCamera } from '../src/offline/decoder/resting.js'
import { blindSpans, trace } from '../src/offline/decoder/trace.js'
import { Search } from '../src/offline/decoder/search.js'
import { Decoder } from '../src/offline/decoder/decoder.js'
import { Analysis, STAGES, limitMs, merge } from '../src/offline/analysis.js'
import { readLog } from '../src/offline/record.js'
import { replay } from '../src/trial.js'
import { acquire } from '../src/tracking/acquire.js'
import { detect } from '../src/vision/detect.js'
import { solveClip } from './fixtures/solve-clip.js'

const FACE = 'URFDLB'
const quarters = (text) =>
  text.split(' ').map((m, i) => ({
    face: FACE.indexOf(m[0]),
    q: { '': 1, 2: 2, "'": 3 }[m.slice(1)],
    from: i * 100,
    to: i * 100 + 80,
  }))
const fold = (text) => moves(runs(quarters(text))).map((m) => m.move)

test('quarter turns fold into standard moves across cancellations and opposite layers', () => {
  assert.deepEqual(fold('R R'), ['R2'])
  assert.deepEqual(fold("R' R'"), ['R2'])
  assert.deepEqual(fold("F F U U' F"), ["F'"])
  assert.deepEqual(fold("R L' R L'"), ['R2', 'L2'])
  assert.deepEqual(fold("R L R'"), ['L'])
  assert.deepEqual(fold('U R U'), ['U', 'R', 'U'])
})

test('a slice turns both outer layers and matches the cube', () => {
  const slice = layers(7, 0).map((l) => ({ ...l, from: 0, to: 50 }))
  assert.deepEqual(
    moves(runs(slice)).map((m) => m.move),
    ['R', "L'"],
  )
  assert.deepEqual(layers(4, 1), [{ face: 4, q: 3 }])
})

const inverse = (text) =>
  text
    .split(' ')
    .reverse()
    .map((m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'"))
const before = (text) => inverse(text).reduce(turn, SOLVED)
// Model three consistent pictures of the checkpoint before a visible suffix.
const checksBefore = (suffix, at) => [{ state: before(suffix), from: at - 60, to: at, count: 3 }]
// A trace as one search would report it, with evenly spaced turns.
const reading = (text, { at = 100, every = 200, late = 0, poses } = {}) => ({
  steps: text
    .split(' ')
    .filter(Boolean)
    .flatMap((m, i) => {
      const from = at + i * every + late
      const one = { face: FACE.indexOf(m[0]), prime: +m.endsWith("'") }
      return m.endsWith('2')
        ? [
            { ...one, from, to: from + 50 },
            { ...one, from: from + 50, to: from + 100 },
          ]
        : [{ ...one, from, to: from + 100 }]
    }),
  poses: poses ?? [{ atMs: 0, pose: FACE }],
})
const clip = (text, rest) => ({
  initialState: before(text),
  startMs: 0,
  endMs: 3000,
  source: 'manual',
  ...rest,
})
const log = (readings, options) => {
  const { events, suggestions, elapsedMs } = readings.events(options)
  return { ...readLog({ initialState: options.initialState, events, elapsedMs }), suggestions }
}
const list = (events, type) => events.filter((e) => e.type === type)
const named = (events) => list(events, 'move').map((e) => e.move)

test('turns read the same in both directions make a complete log', () => {
  const text = "R U2 L' R D F'"
  const options = clip(text)
  const readings = new Readings(options)
  const poses = [
    { atMs: 0, pose: FACE },
    { atMs: 450, pose: regrip(FACE, 'y') },
  ]
  assert.equal(readings.add(reading(text, { poses }), false), false)
  assert.equal(readings.complete(), false)
  assert.equal(readings.add(reading(text, { late: 40 }), true), true)
  const read = log(readings, options)
  assert.deepEqual(named(read.events).sort(), text.split(' ').sort())
  assert.equal(list(read.events, 'pose')[1].rotation, 'y')
  const end = replay(read)
  assert.ok(end.complete && end.verified)
  assert.equal(end.state, SOLVED)
})

// The same trace with every pause between turns seen at rest, except those left out.
const paused = (text, { unseen = [], start = before(text), ...options } = {}) => {
  const trace = reading(text, options)
  const names = text.split(' ')
  let state = start
  trace.checks = names.slice(0, -1).flatMap((move, i) => {
    state = turn(state, move)
    const at = (options.at ?? 100) + i * (options.every ?? 200) + (options.late ?? 0)
    return unseen.includes(i) ? [] : [{ state, from: at + 100, to: at + (options.every ?? 200), count: 4 }]
  })
  return trace
}
const both = (text, options) => {
  const settings = clip(text)
  const readings = new Readings(settings)
  readings.add(paused(text, options), false)
  readings.add(paused(text, { ...options, late: 10 }), true)
  const read = log(readings, settings)
  return { moves: named(read.events), gaps: list(read.events, 'gap').length, end: replay(read) }
}

test('a turn taken back after a visible rest stays in the log', () => {
  for (const text of [
    "R U U' F",
    "R U U' R'",
    "U U' F",
    "R F U U'",
    'R U2 U2 F',
    "R U2 U' F",
    "R U D U' F",
  ]) {
    const { moves, gaps, end } = both(text)
    assert.deepEqual(moves, text.split(' '), text)
    assert.equal(gaps, 0, text)
    assert.ok(end.complete && end.verified, text)
    assert.equal(end.state, SOLVED, text)
  }
})

test('turns still fold without a visible rest, or when they add up', () => {
  // With no rest in between, the pair may be a layer springing back.
  assert.deepEqual(both("R U U' F", { unseen: [1] }).moves, ['R', 'F'])
  // Two quarter turns the same way are a half turn, with or without a pause.
  assert.deepEqual(both('R U U F').moves, ['R', 'U2', 'F'])
  assert.deepEqual(both("R U' U' F").moves, ['R', 'U2', 'F'])
  assert.deepEqual(both('R U2 F', { every: 100 }).moves, ['R', 'U2', 'F'])
  // Folding a third one the same way would turn it into its inverse.
  assert.deepEqual(both('R U U U F').moves, ['R', 'U2', 'U', 'F'])
  // U U' folds without a rest, but the rest after R still keeps R and R' apart.
  assert.deepEqual(both("R U U' R'", { unseen: [1, 2] }).moves, ['R', "R'"])
})

// What two searches of the same clip make of it, turn names and gaps in order.
const judged = (options, forward, backward) => {
  const readings = new Readings(options)
  for (const [i, one] of [forward, backward].entries()) {
    readings.add(one, !!i)
    readings.finish(one, !!i)
  }
  const read = log(readings, options)
  const { events, suggestions } = read
  assert.equal(readings.complete(), events.at(-1).verified)
  return {
    readings,
    read,
    turns: events
      .flatMap((e) => (e.type === 'move' ? [e.move] : e.type === 'gap' ? ['gap'] : []))
      .join(' '),
    verified: events.at(-1).verified,
    suggested: suggestions.flatMap((s) => s.moves),
  }
}
const without = (trace, ...skip) => ({ ...trace, steps: trace.steps.filter((_, i) => !skip.includes(i)) })

test('a pair dropped without a visible rest leaves a gap', () => {
  for (const [text, shown] of [
    ["R U U' F", 'R gap F'],
    ["R U U' R'", 'gap'],
    ["U U' F", 'gap F'],
    ["R F U U'", 'R F gap'],
    ["R D' D F", 'R gap F'],
    // The state after U2 U' is known, but not that a single U led there.
    ["R U2 U' F", 'R gap F'],
    ['R U U2 F', 'R gap F'],
  ]) {
    const unseen = [0, 1, 2]
    const { turns, verified, read } = judged(
      clip(text),
      paused(text, { unseen }),
      paused(text, { unseen, late: 10 }),
    )
    assert.equal(turns, shown, text)
    assert.equal(verified, false, text)
    const end = replay(read)
    assert.equal(end.verified, false, text)
    if (!shown.endsWith('gap')) assert.equal(end.state, SOLVED, text)
  }
})

test('a pair that only one search read, or only one kept, leaves a gap', () => {
  const text = "R U U' F"
  const options = clip(text)
  const kept = paused(text)
  const folded = paused(text, { unseen: [1], late: 10 })
  for (const [forward, backward] of [
    [kept, without(folded, 1, 2)],
    [without(folded, 1, 2), kept],
    [folded, without(kept, 1, 2)],
    [kept, folded],
    [folded, kept],
  ]) {
    const { turns, verified, suggested } = judged(options, forward, backward)
    assert.equal(turns, 'R gap F')
    assert.equal(verified, false)
    // The turn after the gap is in the log and must not be proposed again.
    assert.ok(!suggested.includes('F'), suggested.join(' '))
  }
})

test('a gap for a dropped pair closes only when both searches confirm the pair', () => {
  const text = "R U U' F"
  const { readings } = judged(
    clip(text),
    paused(text, { unseen: [1] }),
    paused(text, { unseen: [1], late: 10 }),
  )
  // A later search that sees no pair does not disprove it.
  const blank = without(paused(text), 1, 2)
  for (const side of [false, true]) {
    readings.add(blank, side)
    readings.finish(blank, side)
  }
  assert.equal(readings.complete(), false)
  for (const side of [false, true]) {
    readings.add(paused(text), side)
    readings.finish(paused(text), side)
  }
  assert.equal(readings.complete(), true)
  assert.deepEqual(named(log(readings, clip(text)).events), text.split(' '))
})

test('one half turn stays whole when a search fits it with a slice', () => {
  const text = 'R U2 F'
  const plain = paused(text)
  const wobble = paused(text, { late: 10 })
  // U, D and a slice that takes D back again, as saved clips show it.
  const [first] = wobble.steps.splice(1, 2)
  wobble.steps.splice(
    1,
    0,
    { ...first, to: first.from + 40 },
    { face: 3, prime: 0, from: first.from + 40, to: first.from + 70 },
    { face: 6, prime: 0, from: first.from + 70, to: first.from + 100 },
  )
  for (const pair of [
    [plain, plain],
    [plain, wobble],
    [wobble, plain],
    [wobble, wobble],
  ]) {
    const { turns, verified } = judged(clip(text), ...pair)
    assert.equal(turns, text)
    assert.equal(verified, true)
  }
})

test('a rest ends a run only in the state and at the time it was seen', () => {
  const read = (change) => {
    const trace = paused("R U U' F")
    change(trace.checks[1])
    return turnsOf(trace, before("R U U' F")).flatMap((t) => t.moves.map((m) => m.move))
  }
  assert.deepEqual(
    read(() => {}),
    ['R', 'U', "U'", 'F'],
  )
  assert.deepEqual(
    read((c) => (c.state = SOLVED)),
    ['R', 'F'],
  )
  assert.deepEqual(
    read((c) => Object.assign(c, { from: 900, to: 1000 })),
    ['R', 'F'],
  )
  // At least 30 ms has to lie between the two turns.
  assert.deepEqual(
    read((c) => (c.to = c.from + 29)),
    ['R', 'F'],
  )
  assert.deepEqual(
    read((c) => (c.to = c.from + 30)),
    ['R', 'U', "U'", 'F'],
  )
})

test('a slice taken back after a visible rest keeps both of its layers together', () => {
  const slice = (face, prime, from) => ({ face, prime, from, to: from + 100 })
  const read = (steps, seen) => {
    const layer = ({ face, prime }) => layers(face, prime).map((l) => FACE[l.face] + (l.q === 3 ? "'" : ''))
    const state = layer(steps[0]).reduce(turn, SOLVED)
    const checks = seen ? [{ state, from: 200, to: 400, count: 5 }] : []
    return turnsOf({ steps, checks }, SOLVED).map((t) => t.moves.map((m) => m.move).join(' '))
  }
  const back = [slice(7, 0, 100), slice(7, 1, 400)]
  assert.deepEqual(read(back, true), ["R L'", "R' L"])
  assert.deepEqual(read(back, false), [])
  // Only the second layer of this slice undoes the turn before it.
  const second = [slice(4, 1, 100), slice(7, 1, 400)]
  assert.deepEqual(read(second, true), ["L'", "R' L"])
  assert.deepEqual(read([slice(7, 0, 100), slice(7, 0, 400)], true), ['R2 L2'])
})

test('a reverse reading splits at the same rest', () => {
  const text = "R U U' F"
  const trace = paused(text)
  const forward = turnsOf(trace, before(text))
  const reverse = turnsOf(trace, SOLVED, true)
  assert.deepEqual(reverse, forward)
  assert.deepEqual(
    reverse.map((t) => t.first),
    [0, 1, 2, 3],
  )
})

// Six times R2 U2 is no change, so R2 U2 and five times U2 R2 join the same
// states. Meeting afterwards proves nothing about which route the cube took.
test('a wrong route between two true states never fills the log', () => {
  const options = clip("F R2 U2 B'", { endMs: 6000 })
  const right = reading("F R2 U2 B'", { every: 1000 })
  const wrong = reading("F R2 U2 B'", { every: 1000 })
  right.checks = wrong.checks = checksBefore("B'", 3100)
  wrong.steps.splice(1, 4, ...reading('U2 R2 U2 R2 U2 R2 U2 R2 U2 R2', { at: 1100, every: 110 }).steps)
  const readings = new Readings(options)
  readings.add(right, false)
  readings.finish(right, false)
  readings.add(wrong, true)
  assert.equal(readings.complete(), false)
  const read = log(readings, options)
  const end = replay(read)
  assert.equal(end.state, SOLVED)
  assert.equal(end.complete, false)
  assert.equal(end.verified, false)
  assert.deepEqual(named(read.events), ['F', "B'"])
  assert.equal(list(read.events, 'recovery').length, 1)
  assert.deepEqual(
    read.suggestions.flatMap((s) => s.moves),
    ['R2', 'U2'],
  )
})

test('the same confirmed turns explain a clear finish, a bad endpoint and a late reverse loss', () => {
  const options = clip('U2 R2', { startMs: 1000, endMs: 4000 })
  const r = new Readings(options)
  const empty = { reason: 'empty-chain', index: 0, fromMs: 0, toMs: 3000 }
  assert.deepEqual(r.explain([]), { firstRejected: empty, lastRejected: empty, final: empty })
  const trace = reading('U2 R2', { at: 1100 })
  r.add(trace, false)
  r.add(trace, true)
  const chain = r.chain()
  const saved = structuredClone(chain)
  const window = { index: 2, fromMs: 300, toMs: 3000 }
  const clear = { firstRejected: null, lastRejected: null, final: { ...window, reason: 'joined' } }
  assert.deepEqual(r.explain(chain), clear)
  assert.deepEqual(chain, saved)
  const prefix = [
    { type: 'pose', atMs: 0, source: 'scan', rotation: null, pose: FACE },
    { type: 'move', atMs: 200, source: 'offline', move: 'U2' },
    { type: 'move', atMs: 400, source: 'offline', move: 'R2' },
  ]
  const finish = { type: 'finish', atMs: 3000, source: 'manual', verified: true }
  const open = [
    ...prefix,
    { type: 'gap', atMs: 400, reason: 'Turns not seen from both directions', lastConfirmedIndex: 2 },
    { ...finish, verified: false },
  ]
  assert.deepEqual(log(r, options).events, [...prefix, finish])
  r.finalState = turn(SOLVED, 'F')
  assert.deepEqual(r.explain(chain).final, { ...window, reason: 'state-mismatch' })
  assert.deepEqual(log(r, options).events, open)
  r.finalState = SOLVED
  assert.equal(r.complete(), true)

  // No new turn. The reverse report still invalidates the previous join.
  const blind = [
    { from: 2700, to: 4100 },
    { from: 1600.2, to: 1999.9 },
  ]
  assert.equal(r.add({ ...trace, blind }, true), false)
  const rejected = { ...window, reason: 'visibility-loss', firstLoss: { fromMs: 600, toMs: 1000 } }
  assert.deepEqual(r.explain(chain), { firstRejected: rejected, lastRejected: rejected, final: rejected })
  assert.deepEqual(chain, saved)
  assert.deepEqual(log(r, options).events, open)
  assert.equal(r.complete(), false)
})

test('a final join can succeed after a rejected middle boundary, or fail independently', () => {
  const options = clip("R U F'")
  const r = new Readings(options)
  const trace = {
    ...reading("R U F'"),
    blind: [{ from: 280, to: 420 }],
    checks: checksBefore("F'", 500),
  }
  for (const backward of [false, true]) r.add(trace, backward)
  const first = {
    reason: 'state-mismatch',
    index: 1,
    fromMs: 100,
    toMs: 600,
    firstLoss: { fromMs: 280, toMs: 420 },
  }
  const result = r.events(options)
  assert.deepEqual(result.join.firstRejected, first)
  assert.deepEqual(result.join.lastRejected, first)
  assert.equal(result.join.final.reason, 'joined')
  assert.equal(result.events.at(-1).verified, false)
  assert.equal(result.events.at(-2).move, "F'")
  r.observe({ blind: [{ from: 800, to: 3300 }] }, true)
  const { join, events } = r.events(options)
  assert.deepEqual(join.firstRejected, first)
  assert.deepEqual(join.lastRejected, join.final)
  assert.deepEqual(join.final, {
    reason: 'visibility-loss',
    index: 2,
    fromMs: 500,
    toMs: 3000,
    firstLoss: { fromMs: 800, toMs: 3000 },
  })
  assert.equal(events.at(-2).type, 'gap')
})

test('a search that loses the cube leaves only the span it missed', () => {
  const text = "R U F D' L B"
  const options = clip(text)
  const readings = new Readings(options)
  readings.add(reading("R U F L' B"), false)
  readings.add(reading(text), true)
  const read = log(readings, options)
  assert.deepEqual(named(read.events), ['R', 'U', 'F'])
  assert.equal(read.events.at(-2).type, 'gap')
  assert.equal(replay(read).verified, false)
})

test('turns inferred across a cover are never confirmed, even when both directions agree', () => {
  const text = "R U F'"
  const options = clip(text)
  const read = (blind) => {
    const readings = new Readings(options)
    for (const backward of [false, true]) {
      const one = { ...reading(text, { late: 5 * backward }), blind, checks: checksBefore("F'", 500) }
      readings.add(one, backward)
      readings.finish(one, backward)
    }
    return { ...log(readings, options), complete: readings.complete() }
  }
  assert.equal(read([]).complete, true)
  // Over the second turn.
  const over = read([{ from: 280, to: 420 }])
  assert.equal(over.complete, false)
  assert.deepEqual(named(over.events), ['R', "F'"])
  assert.deepEqual(
    over.suggestions.flatMap((s) => s.moves),
    ['U'],
  )
  assert.equal(replay(over).verified, false)
  // While nothing seemed to change, at the end. The state agrees, the route may not.
  const after = read([{ from: 1500, to: 1800 }])
  assert.equal(after.complete, false)
  assert.deepEqual(named(after.events), ['R', 'U', "F'"])
  assert.equal(after.events.at(-2).type, 'gap')
})

test('a covered cube and missing pictures are both blind stretches', () => {
  const at = (atMs, seen) => ({ atMs, seen })
  assert.deepEqual(blindSpans([at(0, 20), at(20, 2), at(60, 1), at(100, 12), at(120, 12)]), [])
  assert.deepEqual(blindSpans([at(0, 20), at(20, 2), at(160, 0), at(200, 12)]), [{ from: 0, to: 200 }])
  assert.deepEqual(blindSpans([at(0, 20), at(300, 20)]), [{ from: 0, to: 300 }])
  assert.deepEqual(blindSpans([at(0, 20), at(100, 0), at(300, 0)]), [{ from: 0, to: 300 }])
})

test('uncertain times never reorder two turns', () => {
  const text = 'U2 R B'
  const options = clip(text)
  const readings = new Readings(options)
  const early = reading(text)
  early.steps[2].to = 120
  readings.add(early, false)
  readings.add(reading(text), true)
  const read = log(readings, options)
  assert.deepEqual(named(read.events), ['U2', 'R', 'B'])
  assert.equal(replay(read).state, SOLVED)
})

test('one direction alone, or silence, confirms nothing', () => {
  const options = clip('R U')
  const readings = new Readings(options)
  readings.add(reading('R U'), false)
  readings.add(reading('R U', { at: 100, late: 5 }), false)
  assert.equal(readings.complete(), false)
  assert.equal(log(readings, options).events.length, 3)
  const still = new Readings({ ...options, initialState: SOLVED })
  still.add(reading(''), false)
  still.add(reading(''), true)
  assert.equal(still.complete(), false)
})

test('a rival resting on an earlier turn does not date the real one', () => {
  const camera = { r: [1, 0, 0], d: [0, 1, 0], z: [0, 0, 1] }
  const nodes = [
    { parent: -1, to: 0 },
    { parent: 0, face: 1, prime: 0, to: 100 },
  ]
  const frame = (atMs, ...leaders) => ({ atMs, cameras: [{ camera }], leaders })
  const at = (node, slot = 0) => ({ node, slot, camera: 0 })
  const search = {
    nodes,
    frames: [
      frame(20, at(0)),
      frame(60, at(0, 9)),
      frame(100, at(1)),
      frame(400, at(0)),
      frame(420, at(1)),
    ],
    at: 420,
    path: () => [1],
    along: Search.prototype.along,
  }
  assert.deepEqual(trace(search).steps, [{ face: 1, prime: 0, from: 20, to: 100 }])
  const reverse = trace(search, true)
  assert.deepEqual(reverse.steps, [{ face: 1, prime: 1, from: -100, to: -20 }])
})

test('a search starts where the cube rested closest to the solve', () => {
  const camera = (x) => ({
    r: [1, 0, 0],
    d: [0, 1, 0],
    z: [0, 0, 1],
    x,
    y: 200,
    s: 30,
    f: 900,
    w: 640,
    h: 360,
  })
  const start = (...counts) => {
    const decoder = new Decoder({
      initialState: SOLVED,
      colors: [...'URFDLB'].map((_, i) => [40 * i, 120, 200 - 30 * i]),
      options: { states: 10, width: 5, cameras: 4 },
    })
    decoder.camera = camera(0)
    decoder.places = counts.map((count, i) => ({ camera: camera(100 + 200 * i), count, last: i + 1 }))
    decoder.begin(0)
    return [decoder.camera, ...decoder.elsewhere].map((c) => c.x)
  }
  // Moved after resting equally long in two places.
  assert.deepEqual(start(7, 7), [300, 100])
  // The last place was only matched a few times.
  assert.deepEqual(start(45, 3), [100])
})

// Two searches that agree on every name but lost the state in one short span.
const rested = (one) => ({
  ...one,
  rests: [...one.steps, null].map((s, i) => ({ atMs: s ? s.from : one.steps[i - 1].to + 50, camera: i })),
  learned: 'cube',
})
const split = () => {
  const text = "R U F' L D2 B"
  const options = clip(text)
  const readings = new Readings(options)
  const forward = rested(reading("R U F' R D2 B"))
  const backward = rested(reading("R U F' L' D2 B", { late: 5 }))
  forward.checks = backward.checks = checksBefore('B', forward.steps.at(-1).from)
  for (const [i, one] of [forward, backward].entries()) {
    readings.add(one, !!i)
    readings.finish(one, !!i)
  }
  return { text, options, readings }
}

test('a short span in dispute is found and joins both readings once it is read', () => {
  const { text, options, readings } = split()
  assert.equal(readings.complete(), false)
  const span = readings.dispute()
  // One agreed turn on each side, F' and D2, is read again.
  assert.ok(span.fromMs > 400 && span.fromMs < 500, String(span.fromMs))
  assert.ok(span.toMs > 1000 && span.toMs < 1200, String(span.toMs))
  assert.equal(span.states[0], ['R', 'U'].reduce(turn, options.initialState))
  assert.equal(span.states[1], "B'".split(' ').reduce(turn, SOLVED))
  const inside = reading("F' L D2", { at: 500 })
  assert.equal(readings.bridge(span, [inside, inside]), true)
  assert.equal(readings.complete(), true)
  assert.deepEqual(named(log(readings, options).events), text.split(' '))
  // The same span is never searched twice.
  assert.equal(readings.dispute(), null)
})

test('a span read from one side only stays a gap, and a wrong reading changes nothing', () => {
  const one = split()
  const inside = reading("F' L D2", { at: 500 })
  assert.equal(one.readings.bridge(one.readings.dispute(), [inside, null]), true)
  assert.equal(one.readings.complete(), false)
  const read = log(one.readings, one.options)
  assert.deepEqual(named(read.events), ['R', 'U', 'B'])
  assert.equal(replay(read).verified, false)
  assert.deepEqual(
    read.suggestions.flatMap((s) => s.moves),
    ["F'", 'L', 'D2'],
  )

  const other = split()
  const wrong = reading("F' R D2", { at: 500 })
  assert.equal(other.readings.bridge(other.readings.dispute(), [wrong, null]), false)
  assert.equal(other.readings.complete(), false)
  assert.equal(list(log(other.readings, other.options).events, 'move').length, 0)
})

test('a rested pair stays in the log when a span beside it or around it is read again', () => {
  for (const [place, text, forward, backward, again, at] of [
    ['before the span', "R U U' F L B D", "R U U' F R B D", "R U U' F L' B D", 'F L B', 700],
    ['across its start', "R U F F' L B D", "R U F F' R B D", "R U F F' L' B D", "F' L B", 700],
    ['inside the span', "R U F L L' B D", 'R U F L L B D', "R U F L' L B D", "F L L' B", 500],
    ['across its end', "R U F L B B' D", "R U F R B B' D", "R U F L' B B' D", 'F L B', 500],
    ['after the span', "R U F L B D D' R", "R U F R B D D' R", "R U F L' B D D' R", 'F L B', 500],
  ]) {
    const options = clip(text)
    const readings = new Readings(options)
    // Past the misread turn, each direction saw every rest in its own wrong states.
    const sides = [
      rested(paused(forward, { start: options.initialState })),
      rested(paused(backward, { late: 5 })),
    ]
    for (const [i, one] of sides.entries()) {
      readings.add(one, !!i)
      readings.finish(one, !!i)
    }
    assert.equal(readings.complete(), false, place)
    const span = readings.dispute()
    const start = text
      .split(' ')
      .slice(0, (at - 100) / 200)
      .reduce(turn, options.initialState)
    assert.equal(span.states[0], start, place)
    const inside = paused(again, { at, start })
    assert.equal(readings.bridge(span, [inside, inside]), true, place)
    const read = log(readings, options)
    assert.deepEqual(named(read.events), text.split(' '), place)
    assert.equal(list(read.events, 'gap').length, 0, place)
    assert.equal(replay(read).verified, true, place)
  }
})

test('a pair without a rest keeps the span open, unless any search saw one', () => {
  const text = "R U F L L' U R"
  // Whether each search saw the cube at rest between L and L'.
  const read = (first, again) => {
    const options = clip(text)
    const readings = new Readings(options)
    const sides = [
      rested(paused('R U F L L U R', { start: options.initialState, unseen: first[0] ? [] : [3] })),
      rested(paused("R U F L' L U R", { late: 5, unseen: first[1] ? [] : [3] })),
    ]
    for (const [i, one] of sides.entries()) {
      readings.add(one, !!i)
      readings.finish(one, !!i)
    }
    const span = readings.dispute()
    const start = span.states[0]
    const inside = again.map((seen) => paused("F L L' U", { at: 500, start, unseen: seen ? [] : [1] }))
    assert.equal(readings.bridge(span, inside), true)
    const { events } = log(readings, options)
    return [named(events).join(' '), list(events, 'gap').length, events.at(-1).verified]
  }
  // A layer may have sprung back. Both new readings drop L L', so their
  // agreement does not prove that nothing happened.
  const open = ['R U F', 1, false]
  assert.deepEqual(read([false, false], [false, false]), open)
  // One sighting is enough, whichever search made it.
  assert.deepEqual(read([false, false], [true, false]), [text, 0, true])
  assert.deepEqual(read([false, false], [false, true]), [text, 0, true])
  assert.deepEqual(read([true, false], [false, false]), [text, 0, true])
  // The backward search misread L as L', so it saw a rest in another state.
  assert.deepEqual(read([false, true], [false, false]), open)
})

test('readings that differ everywhere, or over a long stretch, are not bridged', () => {
  const options = clip('R U', { endMs: 30000 })
  const side = (text, rest) => {
    const trace = rested(reading(text, rest))
    return { trace, list: new Readings(options).read(trace, false) }
  }
  assert.equal(disputed(side('R U F'), side('R U F'), options), null)
  assert.equal(disputed(side('R U F', { every: 9000 }), side('R L F', { every: 9000 }), options), null)
})

test('a held-out end view checks visible stickers only, independently of the solved flag', () => {
  const clip = solveClip({
    seed: 801,
    moves: 'U2 R2',
    finalHold: 'visible',
    fps: 60,
    width: 480,
    height: 270,
    samples: 2,
  })
  const { times, width, height, colors } = clip
  const i = times.findIndex((ms) => ms > clip.endMs)
  const after = { data: clip.render(i), width, height }
  after.faces = detect(after.data, width, height)
  const camera = restingCamera(after, SOLVED, colors)
  const frame = { data: clip.render(i - 1), width, height }
  const check = (state, pts = times[i]) => endView(frame, { camera, pts }, times[i - 1], state, colors)
  assert.equal(check(SOLVED), 'matched')
  assert.equal(check(turn(SOLVED, 'U')), 'conflict')
  assert.equal(check(SOLVED, times[i - 1]), 'unknown')
  assert.equal(check(SOLVED, times[i] + 100), 'unknown')
  frame.data.fill(100)
  assert.equal(check(SOLVED), 'unknown')
  assert.deepEqual(endEvidence({ solved: true }), { origin: 'unknown', view: 'unknown' })
  const r = new Readings(clip)
  r.add({ ...reading(''), endView: 'matched' }, true)
  assert.equal(r.complete(), false)
  r.noteEndView('conflict')
  r.noteEndView('matched')
  assert.deepEqual(endEvidence(r), { origin: 'assumed-solved', view: 'conflict' })
  r.retryFrom(SOLVED)
  assert.deepEqual(endEvidence(r), { origin: 'forward', view: 'unknown' })
})

test('a shaded side does not hide the resting cube, and a wrong scan is never located', () => {
  const generated = solveClip({
    seed: 602,
    turns: 50,
    wide: false,
    yaw: -27,
    pitch: 54,
    scale: 24.54,
    grip: 1.1,
    noise: 2.32,
  })
  const { width, height, colors, initialState } = generated
  const frame = { data: generated.render(0), width, height }
  frame.faces = detect(frame.data, width, height)
  assert.equal(acquire(frame, initialState, colors), null)
  assert.ok(restingCamera(frame, initialState, colors))
  for (const face of FACE)
    for (const amount of ['', "'", '2'])
      assert.equal(restingCamera(frame, turn(initialState, face + amount), colors), null)
})

const gapped = (options) => ({
  log: {
    initialState: options.initialState,
    elapsedMs: 3000,
    events: [
      { type: 'pose', pose: FACE, rotation: null, atMs: 0 },
      { type: 'gap', reason: 'Lost', lastConfirmedIndex: 0, atMs: 40 },
      { type: 'finish', source: 'manual', verified: false, atMs: 3000 },
    ],
  },
  stats: { moves: 0, gaps: 1, analyzed: 3 },
  media: { codec: 'vp8' },
  wallMs: 1,
})

function race(options) {
  const opened = []
  const results = []
  const analysis = new Analysis(() => {
    const worker = { postMessage: (m) => (worker.sent = m), terminate: () => (worker.ended = true) }
    opened.push(worker)
    return worker
  })
  analysis.onmessage = ({ data }) => data.progress == null && results.push(data)
  analysis.postMessage({ blob: null, options })
  const send = (i, data) => opened[i].onmessage({ data })
  return { opened, results, analysis, send }
}

test('a gap starts two searches and only final agreement ends both', () => {
  const options = clip("R U F'")
  const { opened, results, send } = race(options)
  assert.equal(opened.length, 1)
  send(0, gapped(options))
  assert.deepEqual(
    opened.slice(1).map((w) => w.sent.settings.backward),
    [false, true],
  )
  send(1, { covered: 1, trace: reading("R U F'") })
  assert.equal(results.length, 0)
  send(2, { covered: 1, trace: reading("R U F'") })
  assert.equal(results.length, 0)
  send(2, { trace: reading("R U F'") })
  assert.equal(results.length, 0)
  send(1, { trace: reading("R U F'") })
  assert.equal(results.length, 1)
  assert.ok(replay(results[0].log).verified)
  assert.equal(results[0].stats.moves, 3)
  assert.equal(results[0].stats.decoder.join.firstRejected, null)
  assert.equal(results[0].stats.decoder.interruption, null)
  assert.equal(results[0].media.codec, 'vp8')
  assert.ok(opened.every((w) => w.ended))
})

test('matching progress cannot hide a trailing loss or verify an interrupted search', () => {
  const options = clip("R U F'")
  for (const stop of ['loss', 'timeout', 'failure']) {
    const { opened, results, send, analysis } = race(options)
    send(0, gapped(options))
    for (const i of [1, 2]) send(i, { covered: 1, trace: reading("R U F'") })
    assert.equal(results.length, 0)
    send(1, { trace: reading("R U F'") })
    if (stop === 'timeout') analysis.settle(true)
    else {
      send(
        2,
        stop === 'loss'
          ? { trace: { ...reading("R U F'"), blind: [{ from: 1500, to: 1800 }] } }
          : { error: 'Lost' },
      )
      for (let i = 3; i < opened.length; i++) send(i, { error: 'Lost' })
    }
    assert.equal(results.length, 1)
    assert.equal(replay(results[0].log).verified, false)
    assert.equal(results[0].stats.gaps, 1)
    assert.deepEqual(named(results[0].log.events), ['R', 'U', "F'"])
  }
})

test('an interrupted search still shows the gap for a pair it dropped', () => {
  const text = "R U U' F"
  const options = clip(text)
  const { results, send, analysis } = race(options)
  send(0, gapped(options))
  for (const i of [1, 2]) send(i, { covered: 0.9, trace: paused(text, { unseen: [1] }) })
  analysis.settle(true)
  const { events } = results[0].log
  // The end stays open too, as the last search did not finish.
  assert.deepEqual(
    events.filter((e) => ['move', 'gap'].includes(e.type)).map((e) => e.move ?? 'gap'),
    ['R', 'gap', 'F', 'gap'],
  )
  assert.equal(replay(results[0].log).verified, false)
})

// A first pass that read these turns, evenly spaced, before it lost the cube.
const partly = (options, text, { at = 200, every = 200 } = {}) => {
  const first = gapped(options)
  const turns = text.split(' ').map((move, i) => ({ type: 'move', move, atMs: at + every * i }))
  const [start, gap, finish] = first.log.events
  const open = { ...gap, atMs: turns.at(-1).atMs + 100, lastConfirmedIndex: turns.length }
  first.log.events = [start, ...turns, open, finish]
  first.stats.moves = turns.length
  return first
}

test('confirmed turns replace a first reading that disagrees, however the search ends', () => {
  const options = clip("R U F'")
  for (const stop of ['timeout', 'cancelled', 'failure'])
    // As many turns with a wrong one, more turns, and a turn too many in front.
    for (const first of ['R U B', 'R U B D L', "D D' R U B"]) {
      const { opened, results, send, analysis } = race(options)
      send(0, partly(options, first))
      for (const i of [1, 2]) send(i, { covered: 0.9, trace: reading("R U F'") })
      assert.equal(results.length, 0)
      if (stop !== 'failure') analysis.settle(stop === 'timeout')
      else for (let i = 1; i < opened.length; i++) send(i, { error: 'Lost' })
      assert.equal(results.length, 1)
      const [{ log, stats }] = results
      assert.deepEqual(named(log.events), ['R', 'U', "F'"], stop + ' after ' + first)
      assert.equal(stats.decoder.interruption, stop === 'failure' ? null : stop)
      assert.equal(log.events.at(-2).type, 'gap')
      assert.equal(replay(log).verified, false)
      // D D' may be true, so it leaves gaps around the R that it was read at.
      assert.deepEqual([stats.moves, stats.gaps], [3, first.startsWith('D') ? 3 : 1])
    }
})

test('a first reading stays only when it holds every confirmed turn in order, state and time', () => {
  const options = clip("R U F' D")
  const kept = (first, confirmed, at) => {
    const { results, send, analysis } = race(options)
    send(0, partly(options, first, at))
    send(1, { covered: 0.5, trace: reading(confirmed) })
    send(2, { covered: 0.9, trace: reading("R U F' D") })
    analysis.settle(true)
    return named(results[0].log.events).join(' ')
  }
  // One more turn than the searches confirmed is still worth showing.
  assert.equal(kept("R U F'", 'R U'), "R U F'")
  assert.equal(kept("R U F'", 'R'), "R U F'")
  // So is a turn that was taken back between two confirmed ones.
  assert.equal(kept("R D D' U F'", 'R U'), "R D D' U F'")
  // The same names in another order, or from another state, are other turns.
  assert.equal(kept("U R F'", 'R U'), 'R U')
  assert.equal(kept("D R U F'", 'R U', { at: 0 }), 'R U')
  // The same turn from the same state, but long after the confirmed one.
  assert.equal(kept("R U F'", 'R U', { at: 1100 }), 'R U')
})

const shown = ({ events }) =>
  events
    .filter((e) => !['pose', 'finish'].includes(e.type))
    .map((e) => e.move ?? e.type)
    .join(' ')

test('a loss outside the solve does not discard the first reading', () => {
  const options = clip('R U', { startMs: 1000, endMs: 4000 })
  const kept = (...blind) => {
    const readings = new Readings(options)
    readings.add({ ...reading(''), blind }, false)
    const { log } = merge({ ...partly(options, 'R'), options }, readings, 2)
    return [shown(log), log.events.find((e) => e.type === 'gap').atMs]
  }
  const first = ['R gap', 300]
  assert.deepEqual(kept(), first)
  // Before the solve starts, and after it ends.
  assert.deepEqual(kept({ from: 700, to: 960 }), first)
  assert.deepEqual(kept({ from: 4000, to: 4200 }), first)
  // A loss that reaches into the solve before the first gap still counts.
  assert.deepEqual(kept({ from: 700, to: 1100 }), ['gap', 0])
  assert.deepEqual(kept({ from: 1100, to: 1200 }), ['gap', 0])
})

test('a final regrip appears only on a joined visible tail', () => {
  const options = clip('R')
  const pose = regrip(FACE, 'y')
  for (const lost of [false, true]) {
    const r = new Readings(options)
    r.add(reading('R'), false)
    r.add(reading('R'), true)
    const final = reading('R')
    final.poses.push({ atMs: 500, pose }, { atMs: 3100, pose: FACE })
    if (lost) final.blind = [{ from: 300, to: 550 }]
    r.add(final, false)
    r.finish(final, false)
    const result = log(r, options)
    assert.deepEqual(named(result.events), ['R'])
    assert.equal(replay(result).pose, lost ? FACE : pose)
    assert.deepEqual(
      list(result.events, 'pose').map((p) => p.atMs),
      lost ? [0] : [0, 500],
    )
  }
})

test('disagreement runs the deeper searches, then keeps what was confirmed', () => {
  const options = clip("R U F'")
  const { opened, results, send } = race(options)
  send(0, gapped(options))
  send(1, { trace: reading('R U B') })
  send(2, { trace: reading("R U F'") })
  // One broader pair at a time.
  assert.equal(opened.length, 5)
  for (let i = 3; i < opened.length; i++) send(i, { error: 'Lost' })
  assert.equal(opened.length, 1 + 2 * STAGES.length)
  assert.equal(results.length, 1)
  assert.deepEqual(named(results[0].log.events), ['R', 'U'])
  assert.equal(replay(results[0].log).complete, false)
  assert.equal(results[0].stats.gaps, 1)
})

test('a repeated reverse candidate gets one lookback and reports only aggregate evidence', () => {
  const options = clip('R')
  const { opened, results, send } = race(options)
  send(0, gapped(options))
  assert.equal(opened[2].sent.settings.allowLookback, true)
  send(1, { trace: reading('R') })
  const info = { attempts: 1, reads: 9, outcome: 'found', observedMs: 2010 }
  send(2, {
    trace: { ...reading('R'), blind: [{ from: 2010, to: 3000 }] },
    lookback: { ...info, pixels: 'private' },
  })
  for (let i = 3; i < opened.length; i++) {
    const { settings } = opened[i].sent
    if (settings.backward) assert.equal(settings.allowLookback, false)
    send(i, { error: 'Lost' })
  }
  const { stats, log } = results[0]
  assert.deepEqual(stats.decoder.runs[1].lookback, info)
  assert.equal(replay(log).verified, false)
  assert.equal(stats.gaps, 1)
})

test('a clip that ends unsolved is checked back from where the forward search ended', () => {
  const options = { ...clip('R'), initialState: SOLVED }
  const { opened, results, send } = race(options)
  send(0, gapped(options))
  send(2, {
    error: 'The resting cube was never located',
    lookback: { attempts: 1, reads: 31, outcome: 'missed' },
  })
  assert.equal(opened.length, 3)
  send(1, { trace: reading('R U') })
  assert.equal(opened.length, 4)
  const { settings } = opened[3].sent
  assert.equal(settings.backward, true)
  assert.equal(settings.allowLookback, true)
  assert.equal(settings.finalState, ['R', 'U'].reduce(turn, SOLVED))
  send(3, { trace: { ...reading('R U'), endView: 'matched' } })
  assert.deepEqual(named(results[0].log.events), ['R', 'U'])
  assert.equal(results[0].stats.decoder.solved, false)
  const decoder = results[0].stats.decoder
  assert.deepEqual(endEvidence(decoder), { origin: 'forward', view: 'matched' })
  assert.equal(decoder.runs[1].origin, 'assumed-solved')
  assert.equal(decoder.runs[1].view, 'not-located')
  assert.deepEqual(decoder.runs[1].lookback, { attempts: 1, reads: 31, outcome: 'missed' })
  assert.equal(decoder.runs[2].origin, 'forward')
  assert.deepEqual(
    results[0].stats.decoder.runs.map((r) => [r.direction, r.status]),
    [
      ['forward', 'finished'],
      ['backward', 'no resting view'],
      ['backward', 'finished'],
    ],
  )
  assert.ok(replay(results[0].log).verified)
})

function coveredEnd() {
  const forward = {
    ...reading('R U'),
    blankFrom: 2250,
    blind: [{ from: 2250, to: 3150 }],
    checks: [{ from: 2090, to: 2250, count: 6, state: SOLVED }],
  }
  const reverse = { ...reading('R U'), to: 2200, blind: [{ from: 2200, to: 3000 }] }
  return { forward, reverse }
}

test('only two finished readings with the same prefix and a blank suffix stop after one pair', () => {
  for (const first of [1, 2]) {
    const options = clip('R U')
    const { forward, reverse } = coveredEnd()
    const { opened, results, send } = race(options)
    const traces = [null, forward, reverse]
    send(0, gapped(options))
    send(first, { trace: traces[first] })
    send(3 - first, { covered: 1, trace: traces[3 - first] })
    assert.equal(results.length, 0)
    assert.equal(opened.length, 3)
    send(3 - first, { trace: traces[3 - first] })
    assert.equal(opened.length, 3)
    const { log, stats } = results[0]
    assert.equal(stats.decoder.stopReason, 'blank-tail')
    assert.equal(stats.decoder.interruption, null)
    assert.equal(stats.decoder.stopped, false)
    assert.equal(stats.decoder.searches, 2)
    assert.deepEqual(
      log.events.map((e) => [e.move ?? e.type, e.atMs]),
      [
        ['pose', 0],
        ['R', 200],
        ['U', 400],
        ['gap', 400],
        ['finish', 3000],
      ],
    )
    assert.equal(replay(log).verified, false)
    assert.equal(replay(log).gap, true)
  }
})

test('a returning view, stale checkpoint, extra motion or mismatched timings keep wider search available', () => {
  for (const change of [
    (f) => delete f.blankFrom,
    (f) => (f.checks = []),
    (f) => (f.checks[0].to = 2120),
    (f) => (f.blind[0].to = 2600),
    (f, b) => (b.to = 2100),
    (f, b) => (b.steps[1].to += 120),
    (f) => f.steps.push(...reading("F F'", { at: 650 }).steps),
    (f) => f.checks.push({ state: turn(SOLVED, 'F'), from: 1200, to: 1500, count: 5 }),
  ]) {
    const options = clip('R U')
    const { forward, reverse } = coveredEnd()
    change(forward, reverse)
    const { opened, send, analysis } = race(options)
    send(0, gapped(options))
    send(1, { trace: forward })
    send(2, { trace: reverse })
    analysis.terminate()
    assert.equal(opened.length, 5)
  }
})

test('an unresolved visible turn can still be confirmed only by a deeper pass', () => {
  const options = clip('R U')
  const { opened, results, send } = race(options)
  send(0, gapped(options))
  send(1, { trace: reading('R F') })
  send(2, { trace: reading('R U') })
  assert.equal(opened.length, 5)
  send(4, { trace: reading('R U') })
  send(3, { trace: reading('R U') })
  assert.equal(results[0].stats.decoder.searches, 4)
  assert.equal(results[0].stats.decoder.stopReason, undefined)
  assert.equal(replay(results[0].log).verified, true)
})

function profileFor(steps) {
  return {
    steps,
    held: 0,
    candidates: steps * 4,
    retained: steps * 2,
    cameras: steps * 3,
    comparisons: steps * 12,
    fitMs: steps,
    prepareMs: steps,
    expandMs: steps,
    scoreMs: steps,
    pruneMs: steps,
    mediaWaitMs: steps,
  }
}

test('worker profiles stay optional, cumulative and separate across retries and interruptions', () => {
  for (const profileSearch of [false, true]) {
    const options = clip('R U', { profileSearch })
    const { opened, results, send, analysis } = race(options)
    send(0, gapped(options))
    send(1, {
      covered: 0.2,
      frames: 4,
      profile: { ...profileFor(4), pixels: 'private' },
      trace: reading('R'),
    })
    send(1, { error: 'Lost' })
    send(2, { trace: reading('R U'), frames: 8, profile: profileFor(8) })
    assert.equal(opened.length, 5)
    send(3, { covered: 0.5, frames: 5, profile: profileFor(5), trace: reading('R') })
    send(3, {
      covered: 0.6,
      frames: 6,
      profile: { ...profileFor(6), scoreMs: Infinity },
      trace: reading('R'),
    })
    analysis.settle(true)
    const { runs } = results[0].stats.decoder
    assert.deepEqual(
      runs.map((r) => r.status),
      ['failed', 'finished', 'timeout', 'timeout'],
    )
    assert.deepEqual(
      runs.map((r) => r.profile),
      profileSearch ? [profileFor(4), profileFor(8), profileFor(5), undefined] : Array(4).fill(undefined),
    )
  }
})

test('worker totals survive immediate agreement without changing the replay log', () => {
  const run = (profileSearch) => {
    const options = clip('R U', { profileSearch })
    const { results, send } = race(options)
    send(0, gapped(options))
    for (const i of [1, 2]) send(i, { trace: reading('R U'), frames: i, profile: profileFor(i) })
    const { log, stats } = results[0]
    assert.deepEqual(
      stats.decoder.runs.map((r) => r.profile),
      profileSearch ? [profileFor(1), profileFor(2)] : [undefined, undefined],
    )
    return log
  }
  assert.deepEqual(run(true), run(false))
})

test('only the disputed span is searched again before the broader searches', () => {
  const { options } = split()
  options.profileSearch = true
  const { opened, results, send } = race(options)
  send(0, gapped(options))
  const { learned, ...forward } = rested(reading("R U F' R D2 B"))
  send(1, { trace: forward, learned })
  send(2, { trace: rested(reading("R U F' L' D2 B", { late: 5 })), learned })
  assert.equal(opened.length, 5)
  const jobs = opened.slice(3).map((w) => w.sent.settings)
  assert.deepEqual(
    jobs.map((j) => [j.backward, j.span.learned]),
    [
      [false, 'cube'],
      [true, 'cube'],
    ],
  )
  send(3, { covered: 0.5, frames: 3, profile: profileFor(3) })
  const inside = reading("F' L D2", { at: 500 })
  send(3, { trace: inside })
  send(4, { trace: inside, frames: 7, profile: profileFor(7) })
  assert.deepEqual(
    results[0].stats.decoder.runs.map((r) => r.profile),
    [undefined, undefined, profileFor(3), profileFor(7)],
  )
  assert.equal(opened.length, 5)
  assert.ok(replay(results[0].log).verified)
  assert.equal(results[0].stats.decoder.bridged, 1)
  assert.equal(results[0].stats.decoder.stopReason, undefined)
  assert.deepEqual(
    results[0].stats.decoder.runs.map((r) => r.span),
    [false, false, true, true],
  )
})

test('failed searches keep the first result and always finish', () => {
  const options = clip('R U')
  const { opened, results, send } = race(options)
  send(0, gapped(options))
  for (let i = 1; i < opened.length; i++) send(i, { error: 'No cube' })
  assert.equal(results.length, 1)
  assert.equal(results[0].log.events[1].type, 'gap')
  assert.equal(results[0].stats.moves, 0)
  assert.equal(results[0].stats.decoder.join.final.reason, 'empty-chain')
  assert.equal(results[0].stats.decoder.interruption, null)
  assert.ok(results[0].stats.decoder.runs.every((r) => r.status === 'failed'))
  assert.doesNotMatch(JSON.stringify(results[0].stats.decoder.runs), /No cube/)
})

test('a complete first pass needs no search', () => {
  const options = clip('R U')
  const { opened, results, send } = race(options)
  const events = gapped(options).log.events.filter((e) => e.type !== 'gap')
  const complete = { ...gapped(options), log: { ...gapped(options).log, events } }
  send(0, complete)
  assert.equal(opened.length, 1)
  assert.equal(results[0], complete)
  assert.equal(results[0].stats.decoder, undefined)
})

test('cancelling early stops everything and cancelling late keeps confirmed turns', () => {
  const options = clip("R U F'")
  const early = race(options)
  assert.equal(early.analysis.settle(), false)
  early.send(0, gapped(options))
  early.analysis.terminate()
  early.send(1, { trace: reading("R U F'") })
  assert.equal(early.results.length, 0)
  assert.ok(early.opened.every((w) => w.ended))

  const late = race(options)
  late.send(0, gapped(options))
  late.send(1, { covered: 0.5, trace: reading('R U') })
  late.send(2, { covered: 1, trace: reading("R U F'") })
  assert.equal(late.analysis.settle(), true)
  assert.equal(late.results[0].stats.decoder.interruption, 'cancelled')
  assert.equal(late.results[0].stats.decoder.stopped, false)
  assert.equal(late.results[0].stats.decoder.join.final.reason, 'state-mismatch')
  assert.deepEqual(named(late.results[0].log.events), ['R', 'U'])
  assert.ok(late.opened.every((w) => w.ended))
})

test('the time limit ends the search with the confirmed turns', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { opened, results, send } = race(clip("R U F'"))
  send(0, gapped(clip("R U F'")))
  send(1, { covered: 0.3, frames: 33, trace: reading('R') })
  send(1, { covered: 0.5, frames: 55, trace: reading('R U') })
  send(2, { covered: 0.9, frames: 99, trace: reading("R U F'") })
  t.mock.timers.tick(limitMs(clip('R')) - 1)
  assert.equal(results.length, 0)
  t.mock.timers.tick(1)
  assert.deepEqual(named(results[0].log.events), ['R', 'U'])
  assert.equal(results[0].stats.decoder.stopped, true)
  assert.equal(results[0].stats.decoder.interruption, 'timeout')
  assert.equal(results[0].stats.decoder.join.final.reason, 'state-mismatch')
  const { runs } = results[0].stats.decoder
  assert.deepEqual(
    runs.map((r) => [r.stage, r.direction, r.frames, r.covered, r.status]),
    [
      [1, 'forward', 55, 0.5, 'timeout'],
      [1, 'backward', 99, 0.9, 'timeout'],
    ],
  )
  assert.ok(runs.every((r) => r.wallMs >= r.lastReportMs && r.startMs >= 0))
  assert.doesNotMatch(JSON.stringify(runs), /trace|poses|steps|state|camera|learned/)
  // A longer solve gets more time.
  assert.equal(limitMs({ startMs: 1000, endMs: 61000 }), 30 * 60 * 1000)
  assert.equal(replay(results[0].log).verified, false)
  assert.ok(opened.every((w) => w.ended))
})

// Hands, blur and compression are rendered. Each search sees only pixels, the
// scanned colors and the state at its own end. Neither knows the turns.
test('a short generated solve reads the same blind from both ends', { timeout: 240000 }, () => {
  const generated = solveClip({ seed: 101, turns: 6 })
  const { width, height, times, colors, initialState, endMs } = generated
  const search = (backward) => {
    const origin = backward ? SOLVED : initialState
    const settings = { states: 700, width: 60, cameras: 32 }
    const decoder = new Decoder({ initialState: origin, colors, options: settings })
    const start = backward ? -endMs : 0
    const order = times.map((at, i) => ({ i, at: backward ? -at : at })).sort((a, b) => a.at - b.at)
    for (const { i, at } of order) {
      if (at < start && i % 4 && decoder.camera) continue
      if (at > (backward ? 0 : endMs) + 300) break
      const frame = { data: generated.render(i), width, height }
      if (at < start) {
        frame.faces = detect(frame.data, width, height)
        const camera = acquire(frame, origin, colors)?.camera
        if (camera) decoder.learn(frame, camera)
        continue
      }
      if (!decoder.search) decoder.begin(start)
      decoder.step(frame, at)
    }
    return trace(decoder.search, backward)
  }
  const options = { initialState, startMs: 0, endMs, source: 'automatic' }
  const readings = new Readings(options)
  readings.add(search(false), false)
  readings.add(search(true), true)
  assert.equal(readings.complete(), true)
  const quartered = generated.truth.map(({ move, from, to }) => ({
    face: FACE.indexOf(move[0]),
    q: { '': 1, 2: 2, "'": 3 }[move.slice(1)],
    from,
    to,
  }))
  // Two opposite layers can finish in either order.
  const sorted = (l) =>
    l.toSorted((a, b) => (FACE.indexOf(a[0]) % 3 === FACE.indexOf(b[0]) % 3 ? a.localeCompare(b) : 0))
  assert.deepEqual(
    sorted(named(readings.events(options).events)),
    sorted(moves(runs(quartered)).map((m) => m.move)),
  )
})
