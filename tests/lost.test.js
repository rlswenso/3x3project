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
const hear = (made, reports, startMs = 0) => {
  const options = { initialState: before(made), startMs, endMs: 60000, source: 'manual' }
  const readings = new Readings(options)
  for (const [side, text, { stage = 1, ...rest } = {}] of reports) {
    const trace = { steps: steps(text), poses: [{ atMs: 0, pose: FACES }], ...rest }
    readings.stage = stage
    readings.add(trace, !!side)
    readings.finish(trace, !!side)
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
  for (const [a, b] of [
    ['D', "D'"],
    ["U'", 'U'],
  ]) {
    const kept = `R 100-200, ${a} 300-400, ${b} 500-600, F 700-800`
    const seen = { checks: [rest(kept, `R 100-200, ${a} 300-400`, 400, 500)] }
    const { log, lost } = hear(kept, [
      [0, kept, seen],
      [1, kept, seen],
      [0, "R 100-200, U 300-400, U' 500-600, F 700-800", { stage: 2 }],
    ])
    assert.deepEqual([log, names(lost.pairs)], [['R', a, b, 'F'], [["U U'", 300, 600]]])
  }
  // A misread U' F' D' of the turns F' U' drops a pair. The U' of the log is another turn.
  const real = "R 100-200, U 300-400, F' 660-690, U' 700-800, B 900-1000"
  const misread = "R 100-200, U 300-400, U' 420-500, F' 660-690, D' 700-800, B 900-1000"
  const other = hear(real, [
    [0, real],
    [1, real],
    [0, misread, { stage: 2 }],
  ])
  assert.deepEqual([other.log.length, names(other.lost.pairs)], [5, [["U U'", 300, 500]]])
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
  const { options, readings, lost } = hear(made, reports, 5000)
  assert.equal(lost.pairs.total, 1)
  const kept = (...moves) => {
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
  const all = kept(['R', 200], ['U', 400], ["U'", 600])
  assert.deepEqual([all.pairs.total, names(all.unpaired)], [0, [['F', 700, 800]]])
  assert.equal(kept(['R', 200]).pairs.total, 1)
  assert.equal(kept(['R', 200], ['U', 400]).pairs.total, 1)
  assert.deepEqual(kept(['R', 200], ['U', 400], ["U'", 600], ['F', 640]).unpaired, NONE)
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
