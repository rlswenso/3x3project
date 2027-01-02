// What the analysis leaves out without a word: turns that a loss of the cube rules
// out, and a turn and its undoing that folding takes for wobble. These statistics
// decide nothing. The readings are made up, the coordinator and the join are real.
import test from 'node:test'
import assert from 'node:assert/strict'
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
