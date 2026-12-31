import test from 'node:test'
import assert from 'node:assert/strict'
import { drive, everyOrder, inTurn, LOST, report, startOf, UNSEEN } from './fixtures/stages.js'

const TEXT = "R U F' L D' B"
const right = (rest) => [report(TEXT, rest)]
const wrong = (text, rest) => [report(text, rest)]
// Both name the same turns around one that they read differently.
const SPLIT = { '1F': wrong("R U F' R D' B"), '1B': wrong("R U F' L' D' B", { late: 5 }) }
const inside = (name) => {
  const [from, to] = name.split(' ')[1].split('-').map(Number)
  return right({ only: (s) => s.from + 50 > from && s.from + 50 < to })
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
for (const lost of Object.keys(THIRD)) SCENES[lost + ' fails'] = scene({ ...THIRD, [lost]: [LOST] })

const result = ({ outcome: { log }, trail }) => [
  log.events.filter((e) => e.type === 'move').length,
  log.events.at(-1).verified,
  trail
    .filter((t) => t.startsWith('+'))
    .map((t) => t.slice(1))
    .join(' '),
]

// The turns logged, whether that is verified, and the searches in order.
const PAIRS = '1F 1B 2F 2B 3F 3B'
const SPAN = 'spanF 450-1100 spanB 450-1100'
const EXPECTED = {
  'closed by the first pair': [6, true, '1F 1B'],
  'closed by a span of stage 1': [6, true, '1F 1B ' + SPAN],
  'closed in stage 2': [6, true, '1F 1B 2F 2B'],
  'closed by a span of stage 2': [6, true, '1F 1B 2F 2B ' + SPAN],
  'closed in stage 3': [6, true, PAIRS],
  'never closed': [0, false, PAIRS],
  'span lost, closed in stage 3': [6, true, `1F 1B ${SPAN} 2F 2B 3F 3B`],
  'blank tail': [6, false, '1F 1B'],
  'ends unsolved': [3, true, '1F 1B 1K'],
  'ends unsolved, closed in stage 2': [3, true, '1F 1B 1K 2F 2K'],
  'ends unsolved, first known in stage 2': [3, true, '1F 1B 2F 2K'],
  '1F fails': [6, true, PAIRS],
  '1B fails': [0, false, '1F 1B 1K 2F 2K 3F 3K'],
  '2F fails': [6, true, PAIRS],
  '2B fails': [6, true, PAIRS],
  '3F fails': [0, false, PAIRS],
  '3B fails': [0, false, PAIRS],
}

test('one pair after another gives a fixed result, whichever direction ends first', () => {
  assert.deepEqual(Object.keys(EXPECTED), Object.keys(SCENES))
  for (const [name, one] of Object.entries(SCENES)) {
    const first = drive(one, inTurn)
    assert.deepEqual(result(first), EXPECTED[name], name)
    assert.ok(first.peak <= 2)
    everyOrder((pick) => assert.deepEqual(drive(one, pick).outcome, first.outcome, name))
  }
})

test('the time limit counts only the searches that had started', () => {
  for (let reports = 0; reports < 6; reports++) {
    const { outcome } = drive(SCENES['closed in stage 3'], (ready, n) => (n < reports ? ready[0] : null))
    const { runs, interruption } = outcome.stats.decoder
    assert.equal(interruption, 'timeout')
    assert.equal(runs.length, 2 * Math.floor(reports / 2) + 2)
    assert.deepEqual(
      runs.map((r) => r.status),
      runs.map((_, i) => (i < reports ? 'finished' : 'timeout')),
    )
    assert.equal(outcome.log.events.at(-1).verified, false)
  }
})

test('checkpoints from the person need no search', () => {
  const one = { ...SCENES['closed in stage 3'], options: { checkpoints: [{ state: startOf(TEXT) }] } }
  const { outcome, trail } = drive(one, inTurn)
  assert.deepEqual(trail, [])
  assert.equal(outcome.stats.decoder, undefined)
})
