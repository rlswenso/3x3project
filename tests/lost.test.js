// What the analysis leaves out without a word: turns that a loss of the cube rules
// out, and a turn and its undoing that folding takes for wobble. These statistics
// decide nothing. The readings are made up, the coordinator and the join are real.
import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { merge } from '../src/offline/analysis.js'
import { Readings } from '../src/offline/decoder/readings.js'
import { layers } from '../src/offline/decoder/turns.js'
import { AttemptMetrics, diagnostics } from '../src/offline/diagnostics.js'
import { drive, inTurn, LOST, report, startOf } from './fixtures/stages.js'

const TEXT = "R U F' L D' B"
const NONE = { total: 0, list: [] }
const play = (text, reports, pick = inTurn) => {
  const script = (name) => {
    const one = reports[name] ?? (name.startsWith('span') && reports.span)
    return one ? [report(one.text ?? text, one)] : [LOST]
  }
  const { outcome } = drive({ text, script }, pick)
  const { join, joins } = outcome.stats.decoder
  const log = outcome.log.events.filter((e) => e.type === 'move').map((e) => e.move)
  return { outcome, log, verified: outcome.log.events.at(-1).verified, lost: join.lost, joins }
}

// Covered after three turns, then seen at rest: the log has a gap, so stage 2 starts.
const cover = {
  blind: [{ from: 610, to: 650 }],
  checks: [{ from: 655, to: 695, count: 3, state: startOf("L D' B") }],
}
const later = { ...cover, blind: [...cover.blind, { from: 690, to: 720 }] }
const overL = { moves: 'L', fromMs: 700, toMs: 800, reason: 'covered' }

test('a turn that stage 2 takes back from stage 1 is listed with the search that did it', () => {
  for (const [name, by] of [
    ['2F', 'forward'],
    ['2B', 'backward'],
  ]) {
    const reports = { '1F': cover, '1B': cover, '2F': cover, '2B': cover, [name]: later }
    const { lost, joins } = play(TEXT, reports)
    assert.deepEqual(lost.voided, { total: 1, list: [{ ...overL, stage: 1, lostBy: { stage: 2, by } }] })
    assert.deepEqual(lost.unpaired, NONE)
    assert.deepEqual(
      joins.map((j) => [j.stage, j.lost.voided, j.lost.unpaired, j.dropped.voided]),
      [
        [1, 0, 0, 0],
        [2, 1, 0, 1],
        [3, 1, 0, 1],
      ],
    )
  }
  const { lost } = play(TEXT, { '1F': cover, '1B': cover })
  assert.deepEqual(lost, { voided: NONE, unpaired: NONE, pairs: { ...NONE, guessed: 0 } })
})

test('a turn that both read under a loss known before is counted apart', () => {
  const last = (ready) => ready.at(-1)
  for (const [reports, pick, by] of [
    [{ '1F': later, '1B': later }, inTurn, 'forward'],
    [{ '1F': later, '1B': cover }, inTurn, 'forward'],
    [{ '1F': cover, '1B': later }, last, 'backward'],
    [{ '1F': later, '1B': later }, last, 'backward'],
  ]) {
    const { lost, joins } = play(TEXT, reports, pick)
    assert.deepEqual(lost.voided, NONE)
    assert.deepEqual(lost.unpaired, { total: 1, list: [{ ...overL, stage: 1, lostBy: { stage: 1, by } }] })
    assert.deepEqual([joins[0].lost.voided, joins[0].lost.unpaired], [0, 1])
  }
})

test('a turn both read after a loss at times too far apart says so', () => {
  const late = { ...cover, late: 90, checks: [], blind: [{ from: 610, to: 690 }] }
  const { lost } = play(TEXT, { '1F': cover, '1B': late })
  assert.deepEqual(
    lost.unpaired.list.map((t) => [t.moves, t.reason]),
    [["F'", 'covered'], ...['L', "D'", 'B'].map((m) => [m, 'times apart'])],
  )
})

test('a loss that a search of one span found is named after that search', () => {
  const only = (s) => s.from >= 500 && s.to <= 1000
  const { lost } = play(TEXT, {
    '1F': { text: "R U F' R D' B" },
    '1B': { text: "R U F' L' D' B", late: 5 },
    span: { only, idle: 450, blind: [{ from: 690, to: 720 }] },
  })
  assert.deepEqual(
    [...lost.voided.list, ...lost.unpaired.list],
    [{ ...overL, stage: 1, lostBy: { stage: 1, by: 'forward span' } }],
  )
})

test('a span that only one direction could read again holds no turn that both read', () => {
  for (const blind of [[], [{ from: 690, to: 720 }]]) {
    const { lost, log } = play(TEXT, {
      '1F': { text: "R U F' R D' B" },
      '1B': { text: "R U F' L' D' B", late: 5 },
      'spanB 450-1100': { only: (s) => s.from >= 500 && s.to <= 1000, idle: 450, blind },
    })
    assert.deepEqual([log, lost.voided, lost.unpaired], [['R', 'U'], NONE, NONE])
  }
})

const PAIR = "R U U' F"
const seen = { checks: [{ from: 410, to: 490, count: 3, state: startOf("U' F") }] }
const dropped = { moves: "U U'", fromMs: 300, toMs: 600, guessed: false }

test('a dropped turn and its undoing say which search dropped them and who saw the rest', () => {
  const forward = { stage: 1, by: 'forward' }
  const backward = { stage: 1, by: 'backward' }
  for (const [f, b, lostBy] of [
    [{}, {}, [forward, backward]],
    [{}, seen, [forward]],
    [seen, {}, [backward]],
  ]) {
    const { log, verified, lost, joins } = play(PAIR, { '1F': f, '1B': b })
    // What the join does today, not what it should do: see CUBE-74 and CUBE-80.
    assert.deepEqual([log, verified], [['R', 'F'], true])
    const rest = { forward: f === seen, backward: b === seen }
    assert.deepEqual(lost.pairs, { total: 1, guessed: 0, list: [{ ...dropped, lostBy, rest }] })
    assert.equal(joins[0].lost.pairs, 1)
  }
  const both = play(PAIR, { '1F': seen, '1B': seen })
  assert.deepEqual([both.log, both.lost.pairs.total], [['R', 'U', "U'", 'F'], 0])
})

test('a pair dropped by every stage is one pair, and none once the log holds it', () => {
  // F' is covered, so all three stages run.
  const text = "R U U' F' L"
  const hidden = { blind: [{ from: 710, to: 750 }] }
  const all = { '1F': hidden, '1B': hidden, '2F': hidden, '2B': hidden, '3F': hidden, '3B': hidden }
  const { lost, joins } = play(text, all)
  assert.equal(lost.pairs.total, 1)
  assert.deepEqual(
    lost.pairs.list[0].lostBy.map((l) => l.stage + ' ' + l.by),
    ['1 forward', '2 forward', '3 forward', '1 backward', '2 backward', '3 backward'],
  )
  assert.deepEqual(
    joins.map((j) => j.lost.pairs),
    [1, 1, 1],
  )
  const rested = { ...hidden, checks: [{ from: 410, to: 490, count: 3, state: startOf("U' F' L") }] }
  const found = play(text, { ...all, '2F': rested, '2B': rested })
  assert.deepEqual(found.log.slice(0, 3), ['R', 'U', "U'"])
  assert.deepEqual(
    found.joins.map((j) => j.lost.pairs),
    [1, 0, 0],
  )
  assert.equal(found.lost.pairs.total, 0)
})

test('two pairs in a row are two, and a pair under a cover is a guess', () => {
  const twice = play("R U U' U U' F", { '1F': {}, '1B': { late: 5 } })
  assert.deepEqual(
    twice.lost.pairs.list.map((p) => [p.moves, p.fromMs]),
    [
      ["U U'", 300],
      ["U U'", 700],
    ],
  )
  // The second one is near the first, but only one search read both. The other way
  // round, two searches read one pair each, at times too far apart to be the same.
  const more = play(PAIR, { '1F': {}, '1B': { text: "R U U' U U' F" } })
  const far = play(PAIR, { '1F': {}, '1B': { late: 1300 } })
  assert.deepEqual([more.lost.pairs.total, far.lost.pairs.total], [2, 2])
  const under = play(PAIR, { '1F': { blind: [{ from: 290, to: 610 }] }, '1B': {} })
  assert.deepEqual([under.lost.pairs.total, under.lost.pairs.guessed], [1, 1])
})

test('long lists are cut, and the totals say how many there were', () => {
  const text = 'R ' + "U U' ".repeat(120) + 'F'
  const script = (name) => (/1[FB]/.test(name) ? [report(text)] : [LOST])
  const { pairs } = drive({ text, script, options: { endMs: 60000 } }, inTurn).outcome.stats.decoder.join
    .lost
  assert.deepEqual([pairs.total, pairs.list.length], [120, 100])
})

test('the saved diagnostics hold both lists, with names, times and searches only', () => {
  const { outcome } = play(TEXT, { '1F': cover, '1B': cover, '2F': later, '2B': cover })
  const s = {
    ...{ initial: { state: startOf(TEXT) }, metrics: new AttemptMetrics(), timer: { stats: {} } },
    ...{ log: outcome.log, stats: outcome.stats },
  }
  const { join, joins } = JSON.parse(JSON.stringify(diagnostics(s))).analysis.decoder
  assert.deepEqual(join.lost, outcome.stats.decoder.join.lost)
  assert.deepEqual(joins.at(-1).lost, { voided: 1, unpaired: 0, pairs: 0 })
  assert.doesNotMatch(JSON.stringify(join.lost), /state|[URFDLB]{9}/)
})

// Finished searches without the coordinator, for times that it cannot script.
// Quarter turns such as "U 300-400". M is the slice of R and L'. A report is
// [direction, turns, { stage, blind, checks }], in the order they arrive.
const steps = (text) =>
  text.split(', ').map((one) => {
    const [name, time] = one.split(' ')
    const [from, to] = time.split('-').map(Number)
    return { face: name[0] === 'M' ? 7 : FACES.indexOf(name[0]), prime: +name.endsWith("'"), from, to }
  })
const after = (state, text) =>
  steps(text)
    .flatMap(({ face, prime }) => layers(face, prime))
    .reduce((s, { face, q }) => turn(s, FACES[face] + ['', '2', "'"][q - 1]), state)
const before = (text) =>
  steps(text)
    .toReversed()
    .flatMap(({ face, prime }) => layers(face, 1 - prime))
    .reduce((s, { face, q }) => turn(s, FACES[face] + ['', '2', "'"][q - 1]), SOLVED)
// A search with `cut` was stopped before its end, so its trace is not kept.
const hear = (made, reports, startMs = 0) => {
  const options = { initialState: before(made), startMs, endMs: 60000, source: 'manual' }
  const readings = new Readings(options)
  for (const [side, text, { stage = 1, cut = false, ...rest } = {}] of reports) {
    const trace = { steps: steps(text), poses: [{ atMs: 0, pose: FACES }], ...rest }
    readings.stage = stage
    readings.add(trace, !!side)
    if (!cut) readings.finish(trace, !!side)
  }
  const { events, join } = readings.replay(options)
  const log = events.filter((e) => e.type === 'move').map((e) => e.move)
  const { lost } = join
  return { ...{ options, readings, log, verified: events.at(-1).verified, lost } }
}
const both = (made, text = made, rest) =>
  hear(made, [
    [0, text, rest],
    [1, text, rest],
  ])
const rest = (made, turns, from, to) => ({ from, to, count: 3, state: after(before(made), turns) })
const names = ({ list }) => list.map((t) => [t.moves, t.fromMs, t.toMs])

test('a slice and its undoing are one pair, though two layers moved', () => {
  const slice = "U 100-200, M 300-400, M' 500-600, F 700-800"
  const outer = "U 100-200, R 300-350, L' 350-400, R' 500-550, L 550-600, F 700-800"
  const one = both(slice)
  assert.deepEqual([one.log, one.verified], [['U', 'F'], true])
  assert.deepEqual([one.lost.pairs.total, names(one.lost.pairs)], [1, [["R L' R' L", 300, 600]]])
  assert.deepEqual(
    one.lost.pairs.list[0].lostBy.map((l) => l.by),
    ['forward', 'backward'],
  )
  // Undone by two outer turns it is still one. One search that saw the slice will do.
  assert.equal(both("U 100-200, M 300-400, R' 500-550, L 550-600, F 700-800").lost.pairs.total, 1)
  for (const reports of [
    [
      [0, slice],
      [1, outer],
    ],
    [
      [0, outer],
      [1, slice],
    ],
  ])
    assert.equal(hear(slice, reports).lost.pairs.total, 1)
  // Two outer layers that nobody read as a slice were turned by themselves.
  assert.equal(both(outer).lost.pairs.total, 2)
  const twice = "U 100-200, M 300-400, M' 500-600, M 700-800, M' 900-1000, F 1100-1200"
  assert.deepEqual(names(both(twice).lost.pairs), [
    ["R L' R' L", 300, 600],
    ["R L' R' L", 700, 1000],
  ])
})

const QUICK = "R 0-50, U 100-150, U' 210-260, U 290-340, U' 350-400, F 700-800"
const firstRest = rest(QUICK, 'R 0-50, U 100-150', 150, 210)

test('loops that share a slice are one pair, however they are linked', () => {
  // The four quarter turns of R share a slice with each of the two loops of L.
  const made = 'U 100-200, M 300-340, L 350-390, M 400-440, L 450-490, R 500-540, R 550-590, F 700-800'
  const { log, lost } = both(made)
  assert.deepEqual([log, lost.pairs.total], [['U', 'F'], 1])
  // A cover over one of its layers makes it a guess, and a rest before the last turn counts.
  const apart = "U 100-200, M 300-400, R' 500-550, L 650-700, F 900-1000"
  const turns = "U 100-200, M 300-400, R' 500-550"
  const other = (more) => [1, 'U 100-200, F 900-1000', more]
  const covered = hear(apart, [other({ blind: [{ from: 560, to: 640 }] }), [0, apart]]).lost.pairs
  assert.deepEqual([covered.total, covered.guessed], [1, 1])
  const rested = hear(apart, [other({ checks: [rest(apart, turns, 560, 640)] }), [0, apart]]).lost.pairs
  assert.deepEqual([rested.total, rested.guessed], [1, 0])
  assert.deepEqual(rested.list[0].rest, { forward: false, backward: true })
})

test('a pair beside equal turns that the log does hold is still listed', () => {
  const { log, verified, lost } = both(QUICK, QUICK, { checks: [firstRest] })
  // What the join does today: two of the four turns are missing (CUBE-80).
  assert.deepEqual([log, verified], [['R', 'U', "U'", 'F'], true])
  assert.deepEqual([lost.pairs.total, names(lost.pairs)], [1, [["U' U", 210, 340]]])
  // Here the last two are the dropped ones. A search that read only them changes nothing.
  const checks = [firstRest, rest(QUICK, "R 0-50, U 100-150, U' 210-260", 260, 290)]
  const last = hear(QUICK, [
    [0, QUICK, { checks }],
    [1, QUICK, { checks }],
    [1, "R 0-50, U 290-340, U' 350-400, F 700-800", { stage: 2 }],
  ])
  assert.deepEqual([last.log, names(last.lost.pairs)], [['R', 'U', "U'", 'F'], [["U U'", 290, 400]]])
  // The turn can also be read the long way by the other search.
  const made = 'R 100-200, U 300-440, F 700-800'
  const around = hear(made, [
    [0, "R 100-200, U 300-340, U' 350-390, U 400-440, F 700-800"],
    [1, "R 100-200, U' 300-340, U' 350-390, U' 400-440, F 700-800"],
  ])
  assert.deepEqual([around.log, names(around.lost.pairs)], [['R', 'U', 'F'], [["U U'", 300, 390]]])
})

test('a pair is not listed once the log holds all of it, at other times or not', () => {
  const made = "R 100-200, U 300-400, U' 700-800, U 1100-1200, U' 1500-1600, F 1900-2000"
  const late = "R 100-200, U 350-450, U' 750-850, U 1150-1250, U' 1550-1650, F 1900-2000"
  const rests = [450, 850, 1250].map((ms, i) => {
    const turns = made.split(', ').slice(0, i + 2)
    return rest(made, turns.join(', '), ms, ms + 200)
  })
  const { log, lost } = hear(made, [
    [0, made, { checks: [rests[0]] }],
    [0, late, { stage: 2, checks: rests }],
    [1, late, { stage: 2, checks: rests }],
  ])
  assert.deepEqual([log, lost.pairs.total], [['R', 'U', "U'", 'U', "U'", 'F'], 0])
  // Nor do other turns in the log stand for it, at the same time or not.
  // Of U' U in the log and U U' as misread, one turn can be the same. That leaves no pair.
  for (const [a, b, left] of [
    ['D', "D'", [["U U'", 300, 600]]],
    ["U'", 'U', []],
  ]) {
    const kept = `R 100-200, ${a} 300-400, ${b} 500-600, F 700-800`
    const seen = { checks: [rest(kept, `R 100-200, ${a} 300-400`, 400, 500)] }
    const { log, lost } = hear(kept, [
      [0, kept, seen],
      [1, kept, seen],
      [0, "R 100-200, U 300-400, U' 500-600, F 700-800", { stage: 2 }],
    ])
    assert.deepEqual([log, names(lost.pairs)], [['R', a, b, 'F'], left])
  }
  // Only one search read U U', and it misread the next U' as D'. The U' of the log
  // starts from another state, so it is not the one of the pair.
  const real = "R 100-200, U 300-400, U' 420-500, F' 660-690, U' 700-800, B 900-1000"
  const short = "R 100-200, F' 660-690, U' 700-800, B 900-1000"
  const other = hear(real, [
    [0, short],
    [1, short],
    [0, real.replace("U' 700", "D' 700"), { stage: 2 }],
  ])
  assert.deepEqual([other.log.length, names(other.lost.pairs)], [4, [["U U'", 300, 500]]])
  // An equal pair at quite another time is another one.
  const second = "R 100-200, U 1500-1600, U' 1700-1800, F 1900-2000"
  const checks = [rest(second, 'R 100-200, U 1500-1600', 1600, 1700)]
  const far = hear(second, [
    [0, second, { checks }],
    [1, second, { checks }],
    [0, "R 100-200, U 300-400, U' 500-600, F 1900-2000", { stage: 2 }],
  ])
  assert.deepEqual([far.log, names(far.lost.pairs)], [['R', 'U', "U'", 'F'], [["U U'", 300, 600]]])
})

// Stage 1 reads the turns of two layers in one run. Stage 2 sees a loss and a rest
// after it. With `known`, another search had reported the loss before stage 1 ended.
const split = (made, loss, turns, [from, to], known = []) => {
  const two = { stage: 2, blind: [loss], checks: [rest(made, turns, from, to)] }
  return hear(made, [...known, [0, made], [1, made], [0, made, two], [1, made, two]])
}

test('only the turns that the log lacks count as voided, and only once', () => {
  const made = 'R 100-200, U 300-400, D 500-600, F 700-800'
  const between = split(made, { from: 410, to: 450 }, 'R 100-200, U 300-400', [455, 495])
  assert.deepEqual(between.log, ['R', 'U', 'D', 'F'])
  assert.deepEqual([between.lost.voided, between.lost.unpaired], [NONE, NONE])
  const over = split(made, { from: 550, to: 590 }, made.slice(0, -11), [605, 695])
  assert.deepEqual(over.log, ['R', 'U', 'F'])
  assert.deepEqual([over.lost.voided.total, names(over.lost.voided)], [1, [['D', 500, 600]]])
  assert.deepEqual(over.lost.voided.list[0].lostBy, { stage: 2, by: 'forward' })
  assert.deepEqual(over.lost.unpaired, NONE)
  // Without a rest after the loss, D stays confirmed and counts as a dropped run.
  const blind = [{ from: 410, to: 450 }]
  const open = hear(made, [
    [0, made],
    [1, made],
    [0, made, { stage: 2, blind }],
    [1, made, { stage: 2, blind }],
  ])
  assert.deepEqual([open.log, open.lost.voided, open.lost.unpaired], [['R', 'U'], NONE, NONE])
  assert.equal(open.readings.standing().dropped.turns, 2)
  // The same turn from the same state much later is another one.
  const again = "R 100-200, U 300-400, U' 900-1000, U 1500-1600, F 1700-1800"
  const two = { stage: 2, blind: [{ from: 310, to: 390 }] }
  const checks = [
    rest(again, 'R 100-200, U 300-400', 800, 900),
    rest(again, "R 100-200, U 300-400, U' 900-1000", 1100, 1400),
  ]
  const early = hear(again, [
    [0, again, { checks }],
    [1, again, { checks }],
    [0, again, { ...two, checks }],
  ])
  assert.deepEqual([early.log, names(early.lost.voided)], [['R', "U'", 'U', 'F'], [['U', 300, 400]]])
  // The same with the loss known before both had read the turns.
  const known = (loss) => [[0, made, { blind: [loss] }]]
  const args = [
    [{ from: 410, to: 450 }, 'R 100-200, U 300-400', [455, 495], []],
    [{ from: 550, to: 590 }, made.slice(0, -11), [605, 695], [['D', 500, 600]]],
  ]
  for (const [loss, turns, at, missing] of args) {
    const { lost } = split(made, loss, turns, at, known(loss))
    assert.deepEqual(
      [lost.voided, lost.unpaired.total, names(lost.unpaired)],
      [NONE, missing.length, missing],
    )
  }
})

test('a half turn split by a loss counts only for the quarter turn that is missing', () => {
  for (const q of ['', "'"]) {
    const made = `R 100-200, U${q} 300-400, U${q} 500-600, F 700-800`
    const first = `R 100-200, U${q} 300-400`
    const between = split(made, { from: 410, to: 450 }, first, [455, 495])
    assert.deepEqual(between.log, ['R', 'U' + q, 'U' + q, 'F'])
    assert.deepEqual([between.lost.voided, between.lost.unpaired], [NONE, NONE])
    const over = split(made, { from: 550, to: 590 }, made.slice(0, -11), [605, 695])
    assert.deepEqual([over.log, over.lost.unpaired], [['R', 'U' + q, 'F'], NONE])
    assert.deepEqual([over.lost.voided.total, over.lost.voided.list[0].moves], [1, 'U' + q])
  }
  // With all of it missing it is one turn, as in the log.
  const made = 'R 100-200, U 300-350, U 350-400, F 700-800'
  const { voided } = split(made, { from: 310, to: 390 }, made.slice(0, -11), [500, 600]).lost
  assert.deepEqual([voided.total, names(voided)], [1, [['U2', 300, 400]]])
})

test('with the log of the first reader kept, only what that log lacks is listed', () => {
  const made = "R 5100-5200, U 5300-5400, U' 5500-5600, F 5700-5800"
  const blind = [{ from: 5690, to: 60000 }]
  const reports = [0, 1].map((side) => [side, made, { blind }])
  const found = hear(made, reports, 5000)
  assert.equal(found.lost.pairs.total, 1)
  const keep = ({ options, readings }, ...moves) => {
    const events = [
      { type: 'pose', pose: FACES, rotation: null, atMs: 0 },
      ...moves.map(([move, atMs]) => ({ type: 'move', move, atMs })),
      { type: 'gap', reason: 'Lost', lastConfirmedIndex: moves.length, atMs: 650 },
      { type: 'finish', source: 'manual', verified: false, atMs: 55000 },
    ]
    const log = { initialState: options.initialState, elapsedMs: 55000, events }
    const { join } = merge({ log, stats: {}, options }, readings, 2).stats.decoder
    assert.equal(join.firstReader.kept, true)
    return join.lost
  }
  const kept = (...moves) => keep(found, ...moves)
  const all = kept(['R', 200], ['U', 400], ["U'", 600])
  assert.deepEqual([all.pairs.total, names(all.unpaired)], [0, [['F', 700, 800]]])
  assert.equal(kept(['R', 200]).pairs.total, 1)
  // With U in that log only U' is missing, and that is not a pair.
  assert.equal(kept(['R', 200], ['U', 400]).pairs.total, 0)
  // That reader can also time a turn a little differently.
  assert.deepEqual(kept(['R', 100], ['U', 200], ["U'", 300], ['F', 400]).unpaired, NONE)
  // Its half turn can be either way round, so the other two quarter turns are no pair.
  for (const q of ['', "'"]) {
    const four = `R 5100-5200, U${q} 5300-5350, U${q} 5350-5400, U${q} 5500-5550, U${q} 5550-5600, F 5700-5800`
    const half = hear(
      four,
      [0, 1].map((side) => [side, four, { blind }]),
      5000,
    )
    assert.equal(half.lost.pairs.total, 1)
    assert.equal(keep(half, ['R', 200], ['U2', 400]).pairs.total, 0)
  }
  assert.deepEqual(kept(['R', 200], ['U', 400], ["U'", 600], ['F', 640]).unpaired, NONE)
  // A turn the other way is that turn. With U' in the log, U alone is no pair.
  const back = "R 5100-5200, U' 5300-5400, U 6800-6900, F 7000-7100"
  const late = { blind: [{ from: 6990, to: 60000 }] }
  const turned = hear(
    back,
    [0, 1].map((side) => [side, back, late]),
    5000,
  )
  assert.equal(turned.lost.pairs.total, 1)
  assert.equal(keep(turned, ['R', 200], ["U'", 400]).pairs.total, 0)
})

test('a rest inside a pair is one seen between its two turns', () => {
  const seen = (made, turns, from, to, text = made) => {
    const { lost } = hear(made, [
      [0, text],
      [1, 'R 100-200, F 1100-1200', { checks: [rest(made, turns, from, to)] }],
    ])
    assert.equal(lost.pairs.total, 1)
    return lost.pairs.list[0].rest
  }
  const four = 'R 100-200, U 300-400, U 500-600, U 700-800, U 900-1000, F 1100-1200'
  const first = (n) => four.split(', ').slice(0, n).join(', ')
  const no = { forward: false, backward: false }
  const yes = { forward: false, backward: true }
  // Two equal quarter turns make a half turn, with or without a rest between them.
  assert.deepEqual(seen(four, first(2), 400, 500), no)
  assert.deepEqual(seen(four, first(3), 600, 700), yes)
  assert.deepEqual(seen(four, first(4), 800, 900), yes)
  // The layer on the other side can turn in between. The rest counts before and after it.
  const pair = "R 100-200, U 300-400, D 500-600, U' 700-800, F 1100-1200"
  assert.deepEqual(seen(pair, 'R 100-200, U 300-400', 400, 500), yes)
  assert.deepEqual(seen(pair, 'R 100-200, U 300-400, D 500-600', 600, 700), yes)
  // It must last as long as the join asks, inside the time between the two turns.
  const short = "R 100-200, U 300-400, U' 500-600, F 1100-1200"
  for (const [from, to, rested] of [
    [420, 450, yes],
    [420, 449, no],
    [300, 430, yes],
    [300, 429, no],
    [470, 600, yes],
    [471, 600, no],
  ])
    assert.deepEqual(seen(short, 'R 100-200, U 300-400', from, to), rested)
  assert.deepEqual(seen(short, 'R 100-200', 400, 500), no)
})

test('a pair keeps the rest that any search makes of it, and a guess needs all of them', () => {
  const made = "R 100-200, U 300-400, U' 500-600, F 1100-1200"
  const later = "R 100-200, U 340-440, U' 460-560, F 1100-1200"
  const other = [1, 'R 100-200, F 1100-1200', { checks: [rest(made, 'R 100-200, U 300-400', 400, 445)] }]
  // A local veto of a bridge is no loss of the cube, so only its own trace holds it.
  const open = { blind: [{ from: 410, to: 490 }] }
  const find = (...reports) => {
    const options = { initialState: before(made), startMs: 0, endMs: 60000, source: 'manual' }
    const readings = new Readings(options)
    for (const [side, text, more = {}] of reports) {
      const trace = { steps: steps(text), poses: [{ atMs: 0, pose: FACES }], ...more }
      readings.add(trace, !!side, !!more.blind)
      readings.finish(trace, !!side)
    }
    const { total, guessed, list } = readings.replay(options).join.lost.pairs
    assert.equal(total, 1)
    assert.equal(guessed, +list[0].guessed)
    return [list[0].rest.backward, list[0].guessed]
  }
  const hidden = { blind: [{ from: 290, to: 610 }] }
  assert.deepEqual(find(other, [0, made]), [true, false])
  assert.deepEqual(find(other, [0, later]), [false, false])
  for (const order of [
    [made, later],
    [later, made],
  ])
    assert.deepEqual(find(other, ...order.map((text) => [0, text])), [true, false])
  assert.deepEqual(find([0, made, hidden]), [false, true])
  assert.deepEqual(find([0, made, hidden], [0, made]), [false, false])
  assert.deepEqual(find([0, made], [0, made, hidden]), [false, false])
  // The veto between the two turns keeps them apart, so nothing is dropped there.
  assert.equal(hear(made, [[0, made, open]]).lost.pairs.total, 0)
})

test('of two equal pairs, another search means the nearest one', () => {
  const made = "R 100-200, U 300-350, U' 400-450, F 500-550, F' 600-650, U 700-750, U' 800-850, F 1900-2000"
  const by = (text) => {
    const { list } = hear(made, [
      [0, made],
      [1, text],
    ]).lost.pairs
    return list.filter((p) => p.moves === "U U'").map((p) => [p.fromMs, p.lostBy.length])
  }
  const one = (from) => `R 100-200, U ${from}-${from + 50}, U' ${from + 100}-${from + 150}, F 1900-2000`
  assert.deepEqual(by(one(340)), [
    [300, 2],
    [700, 1],
  ])
  assert.deepEqual(by(one(660)), [
    [300, 1],
    [700, 2],
  ])
})

test('pairs are listed in the order of the solve, whichever search dropped them', () => {
  const made = "R 100-200, U 300-400, U' 500-600, B 700-800, D 900-1000, D' 1100-1200, F 1900-2000"
  const { pairs } = hear(made, [
    [0, "R 100-200, B 700-800, D 900-1000, D' 1100-1200, F 1900-2000"],
    [1, "R 100-200, U 300-400, U' 500-600, B 700-800, F 1900-2000"],
  ]).lost
  assert.deepEqual(names(pairs), [
    ["U U'", 300, 600],
    ["D D'", 900, 1200],
  ])
})

test('a turn read by several searches under a known loss is listed once, and long lists are cut', () => {
  const made = 'R 100-200, U 300-400, F 700-800'
  const blind = [{ from: 350, to: 380 }]
  // The join takes the same turn up to 600 ms later for the same one. So does this.
  for (const again of ['R 100-200, U 310-410, F 700-800', 'R 100-200, U 600-690, F 700-800']) {
    const late = { stage: 2, blind: [...blind, { from: 610, to: 640 }] }
    const { unpaired } = hear(made, [
      [0, made, { blind }],
      [1, made, { blind }],
      [0, again, late],
      [1, again, late],
    ]).lost
    assert.deepEqual([unpaired.total, unpaired.list.length, unpaired.list[0].stage], [1, 1, 1])
  }
  const many = Array.from({ length: 120 }, (_, i) => `${'RUF'[i % 3]} ${i * 200}-${i * 200 + 100}`).join(
    ', ',
  )
  const { lost } = both(many, many, { blind: [{ from: 0, to: 30000 }] })
  assert.deepEqual([lost.unpaired.total, lost.unpaired.list.length], [120, 100])
})

test('an unpaired turn has the stage in which the second direction read it', () => {
  const made = 'R 100-200, U 300-400, F 700-800'
  const blind = [{ from: 350, to: 380 }]
  const { unpaired } = hear(made, [
    [0, made, { blind }],
    [1, made.replace('U', 'D'), { blind }],
    [1, made, { stage: 2, blind }],
  ]).lost
  assert.deepEqual([names(unpaired), unpaired.list[0].stage], [[['U', 300, 400]], 2])
})

test('a loss over only one of the two readings of a turn covers it', () => {
  const made = 'R 100-200, U 400-500, F 900-1000'
  const early = made.replace('400-500', '300-400')
  for (const texts of [
    [made, early],
    [early, made],
  ]) {
    const { unpaired } = hear(
      made,
      texts.map((text, side) => [side, text, { blind: [{ from: 310, to: 330 }] }]),
    ).lost
    assert.deepEqual([unpaired.total, unpaired.list[0].moves], [1, 'U'])
    assert.equal(unpaired.list[0].reason, 'covered')
    assert.deepEqual(unpaired.list[0].lostBy, { stage: 1, by: 'forward' })
  }
})

test('voided turns are listed in the order of the solve, whichever was confirmed first', () => {
  const made = 'R 100-200, U 300-400, F 500-600'
  const { voided } = hear(made, [
    [0, made],
    // This one has another turn before F at first, so only F is confirmed.
    [1, 'R 100-200, D 300-400, F 500-600'],
    [1, made],
    [0, made, { stage: 2, blind: [{ from: 310, to: 590 }] }],
  ]).lost
  assert.deepEqual(names(voided), [
    ['U', 300, 400],
    ['F', 500, 600],
  ])
})

test('each loss is noted once, by the search that first saw all of it', () => {
  const made = 'R 100-200, U 300-400, F 500-600'
  const loss = (from, to) => ({ blind: [{ from, to }] })
  const { readings } = hear(made, [
    [0, made, loss(310, 390)],
    [1, made, loss(310, 390)],
    [1, made, loss(320, 380)],
    [1, made, { stage: 2, ...loss(310, 395) }],
    [0, made, { stage: 2, ...loss(305, 395) }],
  ])
  assert.deepEqual(
    readings.lossReports.map((b) => [b.from, b.to, b.stage, b.by]),
    [
      [310, 390, 1, 'forward'],
      [310, 395, 2, 'backward'],
      [305, 395, 2, 'forward'],
    ],
  )
})

// Evenly spaced quarter turns that both directions read alike. Each direction sees a
// rest after the turns whose numbers it is given, counted from 0.
const spaced = (text, rests, every = 150) => {
  const made = text
    .split(' ')
    .map((m, i) => `${m} ${100 + i * every}-${190 + i * every}`)
    .join(', ')
  const turns = made.split(', ')
  const checks = (i) => rest(made, turns.slice(0, i + 1).join(', '), 190 + i * every, 100 + (i + 1) * every)
  const found = hear(
    made,
    rests.map((list, side) => [side, made, { checks: list.map(checks) }]),
  )
  const pairs = found.lost.pairs.list.map((p) => [p.moves, +p.rest.forward, +p.rest.backward])
  return { ...found, pairs, by: found.lost.pairs.list.map((p) => p.lostBy.map((l) => l.by)) }
}

test('a rest between the turns of a pair counts, however many equal turns came before it', () => {
  for (const every of [150, 790])
    for (const [text, log, pair] of [
      ["R U U U U' F", ['R', 'U2', 'F'], "U U'"],
      ["R U' U' U' U F", ['R', 'U2', 'F'], "U' U"],
    ])
      for (const rests of [
        [[3], [3]],
        [[], [3]],
        [[3], []],
      ]) {
        const one = spaced(text, rests, every)
        assert.deepEqual([one.log, one.verified], [log, true])
        assert.deepEqual(one.pairs, [[pair, rests[0].length, rests[1].length]])
      }
})

test('a pair that the two directions see in other turns of one layer is one pair', () => {
  // One direction keeps the first U and the other the last. Two of the three are missing.
  // The log has the U that forward kept.
  for (const [rests, pair, seen] of [
    [[[1], []], "U' U", [0, 0]],
    [[[4], [1]], "U U'", [0, 1]],
  ]) {
    const one = spaced("R U U' U F", rests)
    assert.deepEqual([one.log, one.verified], [['R', 'U', 'F'], true])
    assert.deepEqual([one.pairs, one.by], [[[pair, ...seen]], [['forward', 'backward']]])
  }
  const two = spaced("R U U' U U' F", [[], [1]])
  assert.deepEqual([two.log, two.pairs.length], [['R', 'F'], 2])
})

test('turns that no search dropped are listed too, if the log lacks them without a gap', () => {
  const four = spaced('R U U U U F', [[3], [2]], 790)
  assert.deepEqual([four.log, four.verified], [['R', 'F'], true])
  assert.deepEqual([four.pairs, four.by], [[['U U U U', 1, 1]], [[]]])
  const all = [1, 2, 3]
  const quick = spaced("R U U' U U' F", [all, all])
  assert.deepEqual([quick.log, quick.verified], [['R', 'U', "U'", 'F'], true])
  assert.deepEqual([quick.pairs, quick.by], [[["U U'", 1, 1]], [[]]])
})

test('a pair that every search kept is not taken for an equal one that they dropped', () => {
  const all = [1, 2, 3]
  const { pairs, by, log } = spaced("R U U' U U' F U U' L", [all, all])
  assert.deepEqual(log, ['R', 'U', "U'", 'F', 'L'])
  assert.deepEqual(pairs, [
    ["U U'", 1, 1],
    ["U U'", 0, 0],
  ])
  assert.deepEqual(by, [[], ['forward', 'backward']])
})

test('searches that each read only some of the pairs of a layer still mean the same ones', () => {
  const pairs = ["U 300-400, U' 420-520", "U 1100-1200, U' 1220-1320", "D 1900-2000, D' 2020-2120"]
  const made = ['R 100-200', ...pairs, 'F 2700-2800'].join(', ')
  const only = (...list) => ['R 100-200', ...list.map((i) => pairs[i]), 'F 2700-2800'].join(', ')
  // No search read all three. The second reads an earlier pair than the first.
  for (const order of [
    [only(1, 2), only(0, 2), only(0, 1)],
    [only(0, 2), only(1, 2), only(0, 1)],
  ]) {
    const reports = order.map((text, i) => [+(i === 2), text])
    const { list } = hear(made, reports).lost.pairs
    assert.deepEqual(
      list.map((p) => [p.moves, p.fromMs, p.lostBy.length]),
      [
        ["U U'", 300, 2],
        ["U U'", 1100, 2],
        ["D D'", 1900, 1],
      ],
    )
  }
  // Searches of one stage that dropped the same pair are named once.
  const same = hear(made, [
    [0, made],
    [0, made],
    [1, made],
  ]).lost.pairs.list
  assert.deepEqual(
    same.map((p) => p.lostBy.map((l) => l.by)),
    Array(3).fill(['forward', 'backward']),
  )
})

test('another turn at the same time is not the one of a pair', () => {
  // Only forward read the pair, in a stretch that stayed open for it.
  const made = "R 100-200, U 300-400, U' 500-600, F 1100-1200"
  const readings = new Readings({ initialState: before(made), startMs: 0, endMs: 60000, source: 'manual' })
  const poses = [{ atMs: 0, pose: FACES }]
  const open = { steps: steps(made), poses, blind: [{ from: 290, to: 610 }] }
  const other = { steps: steps(made.replace('U 300', "U' 300")), poses }
  for (const [trace, side] of [
    [open, false],
    [other, true],
  ]) {
    readings.add(trace, side, true)
    readings.finish(trace, side)
  }
  const { list } = readings.replay({ source: 'manual' }).join.lost.pairs
  assert.deepEqual([list.length, list[0].guessed, list[0].lostBy.length], [1, true, 1])
})

test('a turn that no search dropped is listed only where the log has no gap', () => {
  const made = "R 100-200, U 300-400, U' 500-600, F 700-800, L 900-1000, B 1100-1200"
  const kept = (blind) => {
    const checks = [rest(made, 'R 100-200, U 300-400', 410, 490)]
    const text = made.replace("U 300-400, U' 500-600, ", '')
    const { log, verified, lost } = hear(made, [
      [0, made, { checks, blind }],
      [1, text],
    ])
    return [log.length, verified, lost.pairs.list.map((p) => [p.moves, p.lostBy.length, p.rest.forward])]
  }
  assert.deepEqual(kept([]), [4, true, [["U U'", 0, true]]])
  // A gap elsewhere changes nothing. One at the pair stands for it.
  const [, verified, pairs] = kept([{ from: 910, to: 950 }])
  assert.deepEqual([verified, pairs], [false, [["U U'", 0, true]]])
  const [, , none] = kept([{ from: 410, to: 405 + 10 }])
  assert.deepEqual(none, [])
})

test('a turn of the log keeps the turns on either side of it apart', () => {
  // Backward misread the first U, so the log has a gap there and that U is in no list.
  const made = "F 100-200, U 300-400, R 500-600, U' 700-800, U 900-1000, B 1100-1200"
  const checks = [rest(made, 'F 100-200, U 300-400', 405, 495)]
  const { log, lost } = hear(made, [
    [0, made, { checks }],
    [1, made.replace('U 300', 'D 300'), { checks }],
  ])
  assert.deepEqual(log, ['R', 'B'])
  assert.deepEqual(names(lost.pairs), [["U' U", 700, 1000]])
})

test('a turn is compared with the log as each direction read and timed it', () => {
  const long = "R 100-200, U' 300-400, U' 500-600, U' 700-800, F 1100-1200"
  // Stage 1 read all three as one U. The log then has the first U', so U2 is missing.
  const two = { stage: 2, blind: [{ from: 510, to: 790 }] }
  const checks = [rest(long, "R 100-200, U' 300-400", 410, 490)]
  const part = hear(long, [
    [0, long],
    [1, long],
    [0, long, { ...two, checks }],
    [1, long, { ...two, checks }],
  ])
  assert.deepEqual([part.log.slice(0, 2), names(part.lost.voided)], [['R', "U'"], [['U2', 500, 800]]])
  // Both read U again 350 ms later, now under a loss. The log has it already.
  const made = 'R 100-200, U 300-400, F 1900-2000'
  const late = [made.replace('300-400', '650-750'), { stage: 2, blind: [{ from: 690, to: 710 }] }]
  const again = hear(made, [
    [0, made],
    [1, made],
    [0, ...late],
    [1, ...late],
  ])
  assert.deepEqual([again.log.includes('U'), again.lost.voided, again.lost.unpaired], [true, NONE, NONE])
})

test('a half turn across a loss is in the log as two turns, if either direction timed it so', () => {
  // The loss reaches neither turn, so stage 1 has both. Stage 2 read over it, as one U2.
  const cut = { blind: [{ from: 1150, to: 1170 }] }
  const made = 'R 100-200, U 1020-1120, U 1270-1370, F 2900-3000'
  const seen = { ...cut, checks: [rest(made, 'R 100-200, U 1020-1120', 1180, 1260)] }
  // At most 600 ms from each other, but one of them is further from the time in stage 2.
  const first = ['U 300-400', 'U 1000-1100'].map((u) => made.replace('U 1020-1120', u))
  const late = made.replace('1270-1370', '1990-2090')
  for (const [one, two] of [
    [first, [made, made]],
    [first.toReversed(), [made, made]],
    [
      [made, made],
      [late, made],
    ],
    [
      [made, made],
      [made, late],
    ],
  ]) {
    const { log, lost } = hear(made, [
      ...one.map((text, side) => [side, text, seen]),
      ...two.map((text, side) => [side, text, { stage: 2 }]),
    ])
    assert.deepEqual([log, lost.voided, lost.unpaired], [['R', 'U', 'U', 'F'], NONE, NONE])
  }
  // The log has a half turn from searches cut short. Stage 2 read it the other way round.
  const half = 'R 100-200, U 300-400, U 500-600, F 1900-2000'
  const other = half.replace('U 300-400, U 500-600', "U' 800-900, U' 1000-1100")
  const two = { stage: 2, blind: [{ from: 810, to: 1090 }] }
  const again = hear(half, [
    [0, half, { cut: true }],
    [1, half, { cut: true }],
    [0, other, two],
    [1, other, two],
  ])
  assert.deepEqual([again.log.includes('U2'), again.lost.voided, again.lost.unpaired], [true, NONE, NONE])
})

test('a turn read the other way later is another turn', () => {
  const blind = [
    { from: 310, to: 320 },
    { from: 410, to: 420 },
  ]
  const made = 'R 100-200, U 300-400, F 1700-1800'
  const back = "R 100-200, U' 300-400, U 1200-1300, U 1300-1400, F 1700-1800"
  const { lost } = hear(made, [
    [0, made, { blind }],
    [1, made, { blind }],
    [0, back, { stage: 2, blind }],
    [1, back, { stage: 2, blind }],
  ])
  assert.deepEqual(names(lost.unpaired), [
    ['U', 300, 400],
    ["U'", 300, 400],
  ])
})

test('a pair around another pair is one too', () => {
  const made = "F 100-200, U 300-400, R 500-600, R' 700-800, U' 900-1000, B 1100-1200"
  const { log, lost } = both(made)
  assert.deepEqual(
    [log, names(lost.pairs)],
    [
      ['F', 'B'],
      [
        ["U U'", 300, 1000],
        ["R R'", 500, 800],
      ],
    ],
  )
})
