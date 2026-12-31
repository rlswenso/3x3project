// What each turn keeps through the join: when either direction read it, which
// search did, and the steps it was folded from. No rule uses this yet.
import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { merge } from '../src/offline/analysis.js'
import { Readings, turnsOf } from '../src/offline/decoder/readings.js'
import { readLog } from '../src/offline/record.js'

// Quarter turns such as "R 100-180, U' 400-480".
const steps = (text) =>
  text.split(', ').map((one) => {
    const [name, time] = one.split(' ')
    const [from, to] = time.split('-').map(Number)
    return { face: FACES.indexOf(name[0]), prime: +name.endsWith("'"), from, to }
  })
const trace = (text, rest) => ({ steps: steps(text), poses: [{ atMs: 0, pose: FACES }], ...rest })
const start = (text) =>
  steps(text).reduceRight((s, { face, prime }) => turn(s, FACES[face] + (prime ? '' : "'")), SOLVED)
const clip = (text) => ({ initialState: start(text), startMs: 0, endMs: 3000, source: 'manual' })
const by = (source, text) => steps(text).map((s) => ({ source, ...s }))
const both = (forward, backward) => {
  const options = clip(forward)
  const readings = new Readings(options)
  for (const [side, text] of [forward, backward].entries()) {
    readings.add(trace(text), !!side)
    readings.finish(trace(text), !!side)
  }
  return { options, readings }
}

test('a turn paired from two directions keeps the span and the source of each', () => {
  const { readings } = both('R 100-180, U 400-480', 'R 130-240, U 390-450')
  const [first, second] = readings.chain()
  const own = (source, from, to, text) => ({
    ...{ from, to, sources: [source], steps: by(source, text), folded: [] },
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

test('a half turn and a turn with a hidden pair keep the steps they were folded from', () => {
  const forward = 'R 100-150, R 150-200, U 400-430, U 430-460, U 460-490'
  const backward = 'R 110-160, R 160-210, U 400-430, U 430-460, U 460-490'
  const [half, inverse] = both(forward, backward).readings.chain()
  assert.deepEqual(
    [half, inverse].map((t) => t.moves[0].move),
    ['R2', "U'"],
  )
  assert.deepEqual(half.read[0].steps, by('forward', 'R 100-150, R 150-200'))
  assert.deepEqual(half.read[1].steps, by('backward', 'R 110-160, R 160-210'))
  assert.equal(inverse.read[0].steps.length, 3)
})

test('a pair that cancels stays with the turn beside it', () => {
  const pair = "U 400-450, U' 450-500"
  // After the turn before it, or with the first turn if none came before.
  const last = turnsOf(trace(`R 100-180, ${pair}, F 700-780`), SOLVED)
  assert.deepEqual(
    last.map((t) => t.folded),
    [steps(pair), []],
  )
  const [only] = turnsOf(trace(`${pair}, F 700-780`), SOLVED)
  assert.deepEqual(only.folded, steps(pair))
  assert.deepEqual(only.steps, steps('F 700-780'))
  // Only one direction read this pair, and a later report was the first to show it.
  const options = clip('R 100-180, F 700-780')
  const readings = new Readings(options)
  readings.add(trace('R 100-180, F 700-780'), true)
  readings.add(trace('R 100-180, F 700-780'), false)
  for (let i = 0; i < 2; i++) readings.add(trace(`R 100-180, ${pair}, F 700-780`), false)
  const [turnBefore] = readings.chain()
  assert.deepEqual(turnBefore.read[0].folded, by('forward', pair))
  assert.deepEqual(turnBefore.read[1].folded, [])
})

test('a turn that one direction read is marked as such', () => {
  const { options, readings } = both('R 100-180, U 400-480, F 700-780', 'R 100-180, F 700-780')
  const [, once] = readings.latest[0].at(-1)
  assert.deepEqual(once.read, [{ ...once.read[0], from: 400, to: 480, sources: ['forward'] }, null])
  assert.equal(readings.latest[1].at(-1)[0].read[0], null)
  assert.ok(readings.chain().every((t) => t.read.every(Boolean)))
  // The backward reading holds other states before F, so only F is confirmed.
  const { turns } = readings.events(options).join
  assert.deepEqual(turns.once, [2, 1])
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
  // Reading the same turn at the same times once more adds the search to it.
  readings.add(trace('R 100-180, U 410-470, F 700-780'), false)
  assert.deepEqual(readings.chain()[1].read[0].sources, ['forward span', 'forward'])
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
    folded: [0, 0],
  })

  const names = Array.from({ length: 80 }, (_, i) => `${'RUF'[i % 3]} ${100 + i * 30}-${120 + i * 30}`)
  const long = both(names.join(', '), names.join(', '))
  const { turns } = long.readings.events(long.options).join
  assert.equal(turns.total, 80)
  assert.equal(turns.list.length, 40)
})
