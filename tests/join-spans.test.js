// What each turn keeps through the join: when either direction read it, which
// search did, and the quarter turns it was made of. Those that led nowhere are
// kept apart, per direction. No rule uses this yet.
import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { merge } from '../src/offline/analysis.js'
import { Readings } from '../src/offline/decoder/readings.js'
import { readLog } from '../src/offline/record.js'
import { layers } from '../src/offline/decoder/turns.js'

// Quarter turns such as "R 100-180, U' 400-480". M is the slice of R and L'.
const steps = (text) =>
  text
    ? text.split(', ').map((one) => {
        const [name, time] = one.split(' ')
        const [from, to] = time.split('-').map(Number)
        return { face: name[0] === 'M' ? 7 : FACES.indexOf(name[0]), prime: +name.endsWith("'"), from, to }
      })
    : []
const trace = (text, rest) => ({ steps: steps(text), poses: [{ atMs: 0, pose: FACES }], ...rest })
const quarters = (text, source) =>
  steps(text).flatMap(({ face, prime, from, to }) =>
    layers(face, prime).map((l) => ({ ...l, from, to, source, slice: face > 5 })),
  )
const start = (text) =>
  quarters(text).reduceRight((s, { face, q }) => turn(s, FACES[face] + (q === 3 ? '' : "'")), SOLVED)
const clip = (text) => ({ initialState: start(text), startMs: 0, endMs: 3000, source: 'manual' })
// Reports are [direction, text, finished, rest], in the order they arrive.
const hear = (text, reports) => {
  const options = clip(text)
  const readings = new Readings(options)
  for (const [side, steps, finished, rest] of reports) {
    readings.add(trace(steps, rest), !!side)
    if (finished) readings.finish(trace(steps, rest), !!side)
  }
  const { events, join } = readings.events(options)
  const log = events.filter((e) => e.type === 'move').map((e) => e.move)
  return { options, readings, log, verified: events.at(-1).verified, turns: join.turns }
}
const both = (forward, backward) =>
  hear(forward, [
    [0, forward, true],
    [1, backward, true],
  ])

test('a turn paired from two directions keeps the span and the source of each', () => {
  const { readings } = both('R 100-180, U 400-480', 'R 130-240, U 390-450')
  const [first, second] = readings.chain()
  const own = (source, from, to, text) => ({
    ...{ from, to, sources: [source], steps: quarters(text, source) },
  })
  assert.deepEqual(first.read, [
    own('forward', 100, 180, 'R 100-180'),
    own('backward', 130, 240, 'R 130-240'),
  ])
  assert.deepEqual(second.read, [
    own('forward', 400, 480, 'U 400-480'),
    own('backward', 390, 450, 'U 390-450'),
  ])
})

const RF = 'R 100-180, F 700-780'
const PAIR = "U 400-450, U' 450-500"
const listed = (moves, fromMs, toMs, guessed = false, by = ['forward']) => ({
  ...{ moves, fromMs, toMs, by, guessed },
})

test('a half turn keeps the two quarter turns it was folded from', () => {
  const [half] = both('R 100-150, R 150-200', 'R 110-160, R 160-210').readings.chain()
  assert.equal(half.moves[0].move, 'R2')
  assert.deepEqual(half.read[0].steps, quarters('R 100-150, R 150-200', 'forward'))
  assert.deepEqual(half.read[1].steps, quarters('R 110-160, R 160-210', 'backward'))
})

// This records what the join does today, not what it should do: the log verifies
// although one direction read a pair that it lacks. Only the summary shows it.
test('today a log still verifies without a pair one direction read, and the summary lists it', () => {
  for (const at of ['100-180', '100-185']) {
    const { log, verified, turns, readings } = hear(RF, [
      [0, RF],
      [1, RF, true],
      [0, `R ${at}, ${PAIR}, F 700-780`, true],
    ])
    assert.deepEqual(log, ['R', 'F'])
    assert.equal(verified, true)
    assert.deepEqual(turns.canceled, [
      { total: 1, guessed: 0, list: [listed("U U'", 400, 500)] },
      { total: 0, guessed: 0, list: [] },
    ])
    assert.deepEqual(readings.canceled(0)[0].steps, quarters(PAIR, 'forward'))
  }
})

test('a pair inside a turn is told apart from the turn itself', () => {
  const report = [0, "U 400-430, U 430-460, U' 460-490", true]
  const other = [1, 'U 400-490', true]
  for (const reports of [
    [other, report],
    [[0, 'U 400-490'], other, report],
  ]) {
    const { readings, verified, turns } = hear('U 400-490', reports)
    assert.equal(verified, true)
    assert.deepEqual(turns.canceled[0].list, [listed("U U'", 430, 490)])
    // The logged time still includes the pair. The steps say what is left.
    const [{ from, to, steps }] = readings.chain()[0].read
    assert.deepEqual([from, to, steps], [400, 490, quarters('U 400-430', 'forward')])
  }
})

test('only the last finished reading of a direction says what canceled', () => {
  const early = [0, `R 100-180, ${PAIR}, F 700-780`]
  const canceled = (...reports) => hear(RF, [[1, RF, true], ...reports]).turns.canceled[0]
  assert.equal(canceled(early), null)
  // The same pair a little later is still one, and it can also be withdrawn.
  const late = [0, "R 100-180, U 405-455, U' 455-505, F 700-780", true]
  assert.deepEqual(canceled(early, late).list, [listed("U U'", 405, 505)])
  assert.equal(canceled(early, [0, RF, true]).total, 0)
})

test('a slice that takes back one layer leaves the other as a turn', () => {
  const { readings, log } = both("R 100-140, M' 140-200", "R 100-140, M' 140-200")
  assert.deepEqual(log, ['L'])
  const [back, left] = quarters("M' 140-200", 'forward')
  assert.deepEqual(readings.chain()[0].read[0].steps, [left])
  const [{ steps, ...pair }] = readings.canceled(0)
  assert.deepEqual(steps, [...quarters('R 100-140', 'forward'), back])
  assert.deepEqual(pair, { from: 100, to: 200, sources: ['forward'], guessed: false })
})

test('a canceled pair says whether the cube was in sight, whatever turn is beside it', () => {
  const rest = { blind: [{ from: 300, to: 600 }] }
  const clear = "R 100-180, U 400-450, F 900-950, F' 950-1000, L 1300-1380"
  const seen = hear('R 100-180, U 400-450, L 1300-1380', [
    [0, clear, true, rest],
    [1, clear, true, rest],
  ])
  assert.deepEqual(seen.turns.canceled[0].list, [listed("F F'", 900, 1000)])
  // Only the other direction knows of the cover here.
  const hidden = hear(RF, [
    [0, `R 100-180, ${PAIR}, F 900-980`, true],
    [1, 'R 100-180, F 900-980', true, rest],
  ])
  assert.deepEqual(hidden.turns.canceled[0], {
    ...{ total: 1, guessed: 1, list: [listed("U U'", 400, 500, true)] },
  })
  // A reading in which everything cancels has no turn at all.
  assert.equal(hear('', [[0, PAIR, true]]).turns.canceled[0].total, 1)
})

test('a turn that one direction read is marked as such', () => {
  const { readings, turns } = both('R 100-180, U 400-480, F 700-780', 'R 100-180, F 700-780')
  const [, once] = readings.latest[0].at(-1)
  const steps = quarters('U 400-480', 'forward')
  assert.deepEqual(once.read, [{ from: 400, to: 480, sources: ['forward'], steps }, null])
  assert.equal(readings.latest[1].at(-1)[0].read[0], null)
  assert.ok(readings.chain().every((t) => t.read.every(Boolean)))
  // The backward reading holds other states before F, so only F is confirmed.
  assert.deepEqual(turns.once, [2, 1])
})

test('one confirmed turn answers for one reading of it, and an open search for none', () => {
  // R, R' and R again with rests between, while the other direction read one R.
  const { initialState } = clip('R 100-180')
  const checks = [
    { state: SOLVED, from: 180, to: 240, count: 4 },
    { state: initialState, from: 300, to: 360, count: 4 },
  ]
  const back = [1, 'R 100-180', true]
  const again = hear('R 100-180', [[0, "R 100-180, R' 240-300, R 360-420", true, { checks }], back])
  assert.deepEqual(again.turns.once, [2, 0])
  const open = hear('R 100-180', [[0, 'R 100-180, U 400-450, D 700-750'], back])
  assert.deepEqual(open.turns.once, [null, 0])
  assert.deepEqual(open.turns.unlogged, [null, 0])
  assert.deepEqual(open.turns.longWay, [null, 0])
})

test('the summary shows a turn that both read but the log lacks, and one made the long way', () => {
  const both3 = hear("U' 100-280", [
    [0, 'U 100-160, U 160-220, U 220-280', true],
    [1, "U' 100-280", true],
  ])
  assert.deepEqual(both3.log, ["U'"])
  assert.deepEqual(both3.turns.longWay, [1, 0])
  // The log is the best chain of confirmed turns. It need not hold all of them.
  const { readings } = both('R 100-180, U 400-480', 'R 100-180, U 400-480')
  const [first] = readings.chain()
  assert.equal(readings.unmatched(0, [first]), 1)
  assert.deepEqual(readings.spans([first]).unlogged, [1, 1])
  assert.deepEqual(readings.spans([first]).once, [0, 0])
})

test('a turn read again in a span names the search that read it there', () => {
  const text = 'R 100-180, U 400-480, F 700-780'
  const options = clip(text)
  const readings = new Readings(options)
  const [forward, backward] = [trace(text), trace('R 100-180, F 700-780')].map((t) => ({ trace: t }))
  const state = turn(options.initialState, 'R')
  const span = {
    ...{ forward, backward, fromMs: 300, toMs: 600, states: [state, turn(state, 'U')] },
    cuts: [
      [1, 2],
      [1, 1],
    ],
  }
  const inside = (u) => trace(u, { blind: [] })
  assert.equal(readings.bridge(span, [inside('U 410-470'), inside('U 420-490')]), true)
  const middle = readings.chain()[1]
  assert.deepEqual(
    middle.read.map((r) => [r.from, r.to, r.sources]),
    [
      [410, 470, ['forward span']],
      [420, 490, ['backward span']],
    ],
  )
  assert.deepEqual(readings.chain()[0].read[0].sources, ['forward'])

  // When only one search joins the span, both readings take its turns over.
  const single = new Readings(options)
  assert.equal(single.bridge(span, [null, inside('U 420-490')]), true)
  assert.deepEqual(single.latest[0][0][1].read[0].sources, ['backward span'])
  // A search that reads the same turn at the same times takes it over, with its
  // own steps, once it has finished.
  const again = trace("R 100-180, U' 410-430, U' 430-450, U' 450-470, F 700-780")
  const read = () => readings.chain()[1].read[0]
  readings.add(again, false)
  assert.deepEqual(read().steps, quarters('U 410-470', 'forward span'))
  assert.deepEqual(read().sources, ['forward span'])
  readings.finish(again, false)
  assert.deepEqual(read().steps, quarters("U' 410-430, U' 430-450, U' 450-470", 'forward'))
  assert.deepEqual(read().sources, ['forward'])
  const { list } = readings.events(options).join.turns
  assert.deepEqual(list[1].forward.by, ['forward'])
  // A summary that was handed out does not change with a later report.
  read().sources.push('later')
  assert.equal(list[1].forward.by.length, 1)
})

test('an unfinished report does not replace the steps of a finished reading', () => {
  const pair = "U 400-430, U 430-460, U' 460-490"
  const reports = [
    [0, 'U 400-490', true],
    [1, 'U 400-490', true],
    [0, pair],
  ]
  const steps = (...more) => {
    const { readings, turns } = hear('U 400-490', [...reports, ...more])
    return [readings.chain()[0].read[0].steps, turns.canceled[0].total]
  }
  assert.deepEqual(steps(), [quarters('U 400-490', 'forward'), 0])
  assert.deepEqual(steps([0, pair, true]), [quarters('U 400-430', 'forward'), 1])
})

test('a confirmed turn answers for the backward reading that formed it', () => {
  const once = (forward, backward, [one, two] = []) =>
    hear(forward, [
      [0, forward, true, one],
      [1, backward, true, two],
    ]).turns
  // Opposite layers in the other order, another cover and another pose.
  const poses = [
    { atMs: 0, pose: FACES },
    { atMs: 125, pose: 'RFDLBU' },
  ]
  for (const turns of [
    once('R 100-140, L 140-180', 'L 105-145, R 145-185'),
    once('R 100-120', 'R 130-240', [{ blind: [{ from: 250, to: 300 }] }]),
    once('R 100-120', 'R 130-240', [{ poses }]),
  ])
    assert.deepEqual(
      [turns.once, turns.unlogged],
      [
        [0, 0],
        [0, 0],
      ],
    )
})

test('a canceled loop spans all of its steps, whichever ends last', () => {
  const { turns } = hear('', [
    [0, "U 100-200, U' 150-180", true],
    [1, '', true, { blind: [{ from: 185, to: 195 }] }],
  ])
  assert.deepEqual(turns.canceled[0].list, [listed("U U'", 100, 200, true)])
})

test('only the four known names can be the source of a step', () => {
  const options = clip(RF)
  const readings = new Readings(options)
  const named = (source) => ({ ...trace(RF), steps: steps(RF).map((s) => ({ ...s, source })) })
  for (const side of [false, true]) {
    readings.add(named('private-camera-input'), side)
    readings.finish(named('private-camera-input'), side)
  }
  const { join } = readings.events(options)
  assert.doesNotMatch(JSON.stringify(join), /private/)
  assert.deepEqual(join.turns.list[0].forward.by, ['forward'])
  assert.deepEqual(join.turns.list[0].backward.by, ['backward'])
})

test('the join summary lists a limited number of turns with their times and sources', () => {
  const { options, readings } = both('R 100-180, U 400-480', 'R 130-240, U 390-450')
  options.initialSource = 'scan'
  const log = readLog({
    initialState: options.initialState,
    elapsedMs: 3000,
    events: [
      { type: 'pose', atMs: 0, pose: FACES, rotation: null },
      { type: 'gap', atMs: 0, reason: 'Lost', lastConfirmedIndex: 0 },
      { type: 'finish', atMs: 3000, verified: false },
    ],
  })
  const { join } = merge({ options, log, stats: {} }, readings, 2).stats.decoder
  assert.deepEqual(join.firstReader, { moves: 0, kept: false })
  assert.equal(join.turns.total, 2)
  assert.deepEqual(join.turns.once, [0, 0])
  assert.deepEqual(join.turns.list[0], {
    moves: 'R',
    forward: { fromMs: 100, toMs: 180, by: ['forward'] },
    backward: { fromMs: 130, toMs: 240, by: ['backward'] },
  })

  const names = Array.from({ length: 80 }, (_, i) => `${'RUF'[i % 3]} ${100 + i * 30}-${120 + i * 30}`)
  const long = both(names.join(', '), names.join(', '))
  const { turns } = long.readings.events(long.options).join
  assert.equal(turns.total, 80)
  assert.equal(turns.list.length, 40)
  const pairs = names.map(
    (n, i) => `${n}, D ${120 + i * 30}-${125 + i * 30}, D' ${125 + i * 30}-${130 + i * 30}`,
  )
  const { canceled } = both(pairs.join(', '), names.join(', ')).turns
  assert.equal(canceled[0].total, 80)
  assert.equal(canceled[0].list.length, 10)
})
