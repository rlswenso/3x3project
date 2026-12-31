import test from 'node:test'
import assert from 'node:assert/strict'
import { Analysis } from '../src/offline/analysis.js'
import { layers, moves, runs } from '../src/offline/decoder/turns.js'
import { byClock, drive, everyOrder, inTurn, LOST, report, startOf, UNSEEN } from './fixtures/stages.js'

const TEXT = "R U F' L D' B"
const right = (rest) => [report(TEXT, rest)]
const wrong = (text, rest) => [report(text, rest)]
// Both name the same turns around one that they read differently.
const SPLIT = { '1F': wrong("R U F' R D' B"), '1B': wrong("R U F' L' D' B", { late: 5 }) }
const inside = (name) => {
  const [from, to] = name.split(' ')[1].split('-').map(Number)
  const only = (s) => s.from + s.to > 2 * from && s.from + s.to < 2 * to
  return right({ only, idle: from })
}
const scene = (reports, options) => ({
  text: TEXT,
  options,
  script: (name) => reports[name] ?? (name.startsWith('span') ? inside(name) : [LOST]),
})
// No turn agrees with the other direction, and no rest lets a span start.
const bare = (text) => wrong(text, { rests: [] })
const OPEN = {
  ...{ '1F': bare('F'), '1B': bare('B') },
  ...{ '2F': bare("F'"), '2B': bare("B'") },
  ...{ '3F': bare('L'), '3B': bare('D') },
}
const THIRD = { ...OPEN, '3F': right(), '3B': right({ late: 5 }) }
const blankTail = {
  '1F': wrong(TEXT, {
    blankFrom: 2250,
    blind: [{ from: 2250, to: 3150 }],
    checks: [
      { from: 2090, to: 2250, count: 6, state: 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB' },
    ],
  }),
  '1B': wrong(TEXT, { to: 2200, blind: [{ from: 2200, to: 3000 }] }),
}

const SCENES = {
  'closed by the first pair': scene({ '1F': right(), '1B': right() }),
  'closed by a span of stage 1': scene(SPLIT),
  'closed in stage 2': scene({ ...OPEN, '2F': right(), '2B': right({ late: 5 }) }),
  'closed by a span of stage 2': scene({ ...OPEN, '2F': SPLIT['1F'], '2B': SPLIT['1B'] }),
  'closed in stage 3': scene(THIRD),
  'never closed': scene(OPEN),
  'span lost, closed in stage 3': scene({
    ...{ ...THIRD, ...SPLIT },
    ...{ 'spanF 450-1100': [LOST], 'spanB 450-1100': [LOST] },
  }),
  'blank tail': scene(blankTail),
  'ends unsolved': scene({ '1F': bare("R U F'"), '1B': [UNSEEN], '1K': bare("R U F'") }),
  'ends unsolved, closed in stage 2': scene({
    ...{ '1F': bare("R U F'"), '1B': [UNSEEN], '1K': bare("B L F'") },
    ...{ '2F': bare("R U F'"), '2B': [UNSEEN], '2K': bare("R U F'") },
  }),
  'ends unsolved, first known in stage 2': scene({
    ...{ '1B': [UNSEEN], '2B': [UNSEEN], '2F': bare("R U F'"), '2K': bare("R U F'") },
  }),
}
// A backward search from a known end or one side of a span can fail alone.
const KNOWN = { ...{ '1F': bare("R U F'"), '1B': [UNSEEN], '1K': bare("B L F'") } }
for (const stage of [2, 3]) Object.assign(KNOWN, { [stage + 'F']: KNOWN['1F'], [stage + 'K']: KNOWN['1F'] })
Object.assign(SCENES, {
  '1K fails': scene({ ...KNOWN, '1K': [LOST] }),
  '2K fails': scene({ ...KNOWN, '2K': [LOST] }),
  '3K fails': scene({ ...KNOWN, '2K': KNOWN['1K'], '3K': [LOST] }),
  'spanF fails': scene({ ...THIRD, ...SPLIT, 'spanF 450-1100': [LOST] }),
  'spanB fails': scene({ ...THIRD, ...SPLIT, 'spanB 450-1100': [LOST] }),
})
for (const lost of Object.keys(THIRD)) SCENES[lost + ' fails'] = scene({ ...THIRD, [lost]: [LOST] })

const result = ({ outcome: { log } }) => [
  log.events.filter((e) => e.type === 'move').length,
  log.events.at(-1).verified,
]
const named = (trail, sign) => trail.filter((t) => t.startsWith(sign)).map((t) => t.slice(1))
const everyStop = ({ trail, left }, name) => {
  assert.deepEqual(left, [], name)
  assert.deepEqual(named(trail, '-').sort(), named(trail, '+').sort(), name)
}

// The turns logged, whether that is verified, and the searches. Those in one
// group start together, and all of them stop before the next group starts.
const STAGE_1 = ['1F', '1B']
const STAGE_2 = ['2F', '2B']
const PAIRS = [STAGE_1, STAGE_2, ['3F', '3B']]
const SPAN = ['spanF 450-1100', 'spanB 450-1100']
const SPAN_AND_ALL = [STAGE_1, SPAN, ...PAIRS.slice(1)]
const EXPECTED = {
  'closed by the first pair': [6, true, [STAGE_1]],
  'closed by a span of stage 1': [6, true, [STAGE_1, SPAN]],
  'closed in stage 2': [6, true, [STAGE_1, STAGE_2]],
  'closed by a span of stage 2': [6, true, [STAGE_1, STAGE_2, SPAN]],
  'closed in stage 3': [6, true, PAIRS],
  'never closed': [0, false, PAIRS],
  'span lost, closed in stage 3': [6, true, SPAN_AND_ALL],
  'blank tail': [6, false, [STAGE_1]],
  'ends unsolved': [3, true, [STAGE_1, ['1K']]],
  'ends unsolved, closed in stage 2': [3, true, [STAGE_1, ['1K'], ['2F', '2K']]],
  'ends unsolved, first known in stage 2': [3, true, [STAGE_1, ['2F'], ['2K']]],
  '1K fails': [3, true, [STAGE_1, ['1K'], ['2F', '2K']]],
  '2K fails': [3, true, [STAGE_1, ['1K'], ['2F', '2K'], ['3F', '3K']]],
  '3K fails': [0, false, [STAGE_1, ['1K'], ['2F', '2K'], ['3F', '3K']]],
  // What one side read narrows the span, and both sides read that.
  'spanF fails': [6, true, [STAGE_1, SPAN, ['spanF 450-1078', 'spanB 450-1078']]],
  'spanB fails': [6, true, [STAGE_1, SPAN, ['spanF 450-1078', 'spanB 450-1078']]],
  '1F fails': [6, true, PAIRS],
  '1B fails': [0, false, [STAGE_1, ['1K'], ['2F', '2K'], ['3F', '3K']]],
  '2F fails': [6, true, PAIRS],
  '2B fails': [6, true, PAIRS],
  '3F fails': [0, false, PAIRS],
  '3B fails': [0, false, PAIRS],
}

test('one pair after another gives a fixed result, whichever direction ends first', () => {
  assert.deepEqual(Object.keys(EXPECTED), Object.keys(SCENES))
  for (const [name, one] of Object.entries(SCENES)) {
    const [turns, verified, groups] = EXPECTED[name]
    const first = drive(one, inTurn)
    assert.deepEqual(result(first), [turns, verified], name)
    const inOrder = groups.flatMap((g) => [...g.map((n) => '+' + n), ...g.map((n) => '-' + n)])
    assert.deepEqual(first.trail, inOrder, name)
    everyOrder((pick) => {
      const other = drive(one, pick)
      assert.deepEqual(other.outcome, first.outcome, name)
      assert.deepEqual(named(other.trail, '+'), groups.flat(), name)
      everyStop(other, name)
      assert.equal(other.peak, 2, name)
    })
  }
})

test('the time limit counts only the searches that had started', () => {
  const interrupt = (name, reports, statuses) => {
    const run = drive(SCENES[name], (ready, n) => (n < reports ? ready[0] : null))
    const { runs, interruption } = run.outcome.stats.decoder
    assert.equal(interruption, 'timeout')
    assert.deepEqual(
      runs.map((r) => r.status),
      statuses,
    )
    assert.equal(run.outcome.log.events.at(-1).verified, false)
    everyStop(run, name)
  }
  for (let reports = 0; reports < 6; reports++) {
    const started = 2 * Math.floor(reports / 2) + 2
    const statuses = Array.from({ length: started }, (_, i) => (i < reports ? 'finished' : 'timeout'))
    interrupt('closed in stage 3', reports, statuses)
  }
  interrupt('ends unsolved', 2, ['finished', 'no resting view', 'timeout'])
  interrupt('closed by a span of stage 1', 2, ['finished', 'finished', 'timeout', 'timeout'])
  interrupt('closed by a span of stage 1', 3, ['finished', 'finished', 'finished', 'timeout'])
})

test('checkpoints from the person need no search', () => {
  const one = { ...SCENES['closed in stage 3'], options: { checkpoints: [{ state: startOf(TEXT) }] } }
  const { outcome, trail } = drive(one, inTurn)
  assert.deepEqual(trail, [])
  assert.equal(outcome.stats.decoder, undefined)
})

test('the script reports a search that settling left running', (t) => {
  const { terminate } = Analysis.prototype
  let calls = 0
  t.mock.method(Analysis.prototype, 'terminate', function () {
    if (!calls++) for (const worker of [...this.workers].slice(1)) this.workers.delete(worker)
    terminate.call(this)
  })
  const { left, trail } = drive(SCENES['never closed'], () => null)
  assert.deepEqual([left, trail], [['1B'], ['+1F', '+1B', '-1F']])
})

test('scripted time ends at the limit, and a repeated search takes as long as before', () => {
  const pace = { '1F': 10, '1B': 20, '2F': 10, '2B': 20, '3F': 10, '3B': 20 }
  const again = scene({ '1F': right({ rests: [] }), '1B': [UNSEEN] })
  const { outcome, trail } = drive(
    again,
    byClock((name) => pace[name]),
  )
  assert.ok(trail.includes('+1B again'))
  assert.equal(outcome.stats.decoder.interruption, null)
  const at = (script, limit) =>
    drive(
      { text: TEXT, script },
      byClock(() => 500, limit),
    )
  assert.equal(at(SCENES['never closed'].script, 300).wallMs, 300)
  assert.equal(at(SCENES['never closed'].script, 700).wallMs, 700)
  // Nobody left to report also ends the run.
  assert.equal(at(() => [], 300).outcome.stats.decoder.interruption, 'timeout')
  assert.equal(at(() => []).outcome.stats.decoder.interruption, 'timeout')
})

test('a scripted report names the turns it was given and always has a rest', () => {
  const { steps, rests } = report("R2 U F'").trace
  const read = steps.flatMap((s) => layers(s.face, s.prime).map((l) => ({ ...s, ...l })))
  assert.deepEqual(
    moves(runs(read)).map((m) => [m.move, m.from, m.to]),
    [
      ['R2', 100, 200],
      ['U', 300, 400],
      ["F'", 500, 600],
    ],
  )
  assert.deepEqual(
    rests.map((r) => r?.atMs),
    [100, undefined, 300, 500, 650],
  )
  const none = report('R U', { only: () => false, idle: 700 }).trace
  assert.deepEqual([none.steps, none.rests], [[], [{ atMs: 700, camera: 0 }]])
})
