import test from 'node:test'
import assert from 'node:assert/strict'
import { SOLVED, turn } from '../src/cube.js'
import { Analysis } from '../src/offline/analysis.js'
import { Readings } from '../src/offline/decoder/readings.js'
import { layers, moves, runs } from '../src/offline/decoder/turns.js'
import {
  byClock,
  drive,
  everyOrder,
  firstReader,
  inTurn,
  LOST,
  report,
  startOf,
  UNSEEN,
} from './fixtures/stages.js'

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

// Covered after three turns, then seen at rest before the fourth.
const cover = {
  blind: [{ from: 610, to: 650 }],
  checks: [{ from: 655, to: 695, count: 3, state: startOf("L D' B") }],
}
const partly = [{ ...report(TEXT), covered: 0.5 }, report(TEXT)]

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
  'covered in the middle': scene({ '1F': right(cover), '1B': right(cover) }),
  'agreed before the end': scene({ '1F': partly, '1B': partly }),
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
// A search stops at its last report, before anything else starts. Those still
// running when the result is given stop then, in the order they started.
const trailOf = (one, heard) => {
  const trail = []
  const open = new Set()
  for (const { name, next } of heard) {
    if (next < 0) {
      trail.push('+' + name)
      open.add(name)
    } else if (next === one.script(name).length - 1) {
      trail.push('-' + name)
      open.delete(name)
    }
  }
  return [...trail, ...[...open].map((name) => '-' + name)]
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
  'covered in the middle': [6, false, PAIRS],
  'agreed before the end': [6, true, [STAGE_1]],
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

// The turns in TEXT and when each ends, written out. Nothing here is read back
// from the coordinator.
const TRUTH = Object.entries({ 200: 'R', 400: 'U', 600: "F'", 800: 'L', 1000: "D'", 1200: 'B' }).map(
  ([ms, move]) => ({ type: 'move', source: 'offline', move, atMs: +ms }),
)
const logOf = (events, verified, elapsedMs = 3000) => ({
  initialState: startOf(TEXT),
  elapsedMs,
  events: [
    { type: 'pose', atMs: 0, source: 'scan', rotation: null, pose: 'URFDLB' },
    ...events,
    { type: 'finish', atMs: elapsedMs, source: 'manual', verified },
  ],
})
const UNREAD = 'Turns not seen from both directions'
const gapAfter = (turns, reason = UNREAD) => {
  const atMs = turns ? TRUTH[turns - 1].atMs : 0
  return { type: 'gap', atMs, reason, lastConfirmedIndex: turns }
}
const logged = (turns, verified, reason) =>
  logOf([...TRUTH.slice(0, turns), ...(verified ? [] : [gapAfter(turns, reason)])], verified)
const recovery = {
  type: 'recovery',
  atMs: 695,
  source: 'offline',
  pose: 'URFDLB',
  state: startOf("L D' B"),
}
const COVERED = logOf([...TRUTH.slice(0, 3), gapAfter(3), recovery, ...TRUTH.slice(3)], false)
const EMPTY = logged(0, false)
const LIMIT = 20 * 60 * 1000

test('one pair after another gives a fixed result, whichever direction ends first', () => {
  assert.deepEqual(Object.keys(EXPECTED), Object.keys(SCENES))
  assert.equal(TRUTH.map((e) => e.move).reduce(turn, startOf(TEXT)), SOLVED)
  for (const [name, one] of Object.entries(SCENES)) {
    const [turns, verified, groups] = EXPECTED[name]
    const first = drive(one, inTurn)
    assert.deepEqual(result(first), [turns, verified], name)
    const log = name === 'covered in the middle' ? COVERED : logged(turns, verified)
    assert.deepEqual(first.outcome.log, log, name)
    assert.deepEqual(first.limits, [LIMIT], name)
    const inOrder = groups.flatMap((g) => [...g.map((n) => '+' + n), ...g.map((n) => '-' + n)])
    assert.deepEqual(first.trail, inOrder, name)
    everyOrder((pick) => {
      const other = drive(one, pick)
      assert.deepEqual(other.outcome, first.outcome, name)
      assert.deepEqual(named(other.trail, '+'), groups.flat(), name)
      assert.deepEqual(other.trail, trailOf(one, other.heard), name)
      everyStop(other, name)
      assert.equal(other.peak, 2, name)
    })
  }
})

// What the time limit leaves once these two have reported. Before that, and in
// every other scene, no turn has been read from both directions.
const AT_LIMIT = {
  'covered in the middle': [STAGE_1, COVERED],
  'agreed before the end': [STAGE_1, logged(6, false, 'Search did not finish')],
  // Every turn is read both ways while the other search of the stage still runs.
  'ends unsolved, closed in stage 2': [['1F', '2K'], logged(3, false, 'Search did not finish')],
  '1K fails': [['1F', '2K'], logged(3, false, 'Search did not finish')],
  '2K fails': [['1F', '3K'], logged(3, false, 'Search did not finish')],
  // Only one side read turns three to five. The two before them are certain.
  'spanF fails': [SPAN, logged(2, false)],
  'spanB fails': [SPAN, logged(2, false)],
  // 1F misread the fourth turn, so only the three before it are certain.
  'span lost, closed in stage 3': [['1F', '3B'], logged(3, false)],
}
const statusOf = ({ error }) =>
  error ? (error === UNSEEN.error ? 'no resting view' : 'failed') : 'finished'

test('the time limit after any reports in any order keeps only what both directions read', () => {
  for (const [name, one] of Object.entries(SCENES)) {
    const whole = drive(one, inTurn).outcome
    for (let reports = 0, cut = true; cut; reports++) {
      cut = false
      everyOrder((pick) => {
        const run = drive(one, (ready, n) => (n < reports ? pick(ready) : null))
        const { log, stats } = run.outcome
        const started = named(run.trail, '+')
        const heard = run.heard.filter((h) => h.next >= 0)
        const statuses = started.map((search) => {
          const all = one.script(search)
          const ended = heard.some((h) => h.name === search && h.next === all.length - 1)
          return ended ? statusOf(all.at(-1)) : 'timeout'
        })
        assert.deepEqual(
          stats.decoder.runs.map((r) => r.status),
          statuses,
          name,
        )
        assert.deepEqual(started, EXPECTED[name][2].flat().slice(0, started.length), name)
        assert.deepEqual(run.trail, trailOf(one, run.heard), name)
        everyStop(run, name)
        if (!statuses.includes('timeout')) return assert.deepEqual(run.outcome, whole, name)
        cut = true
        assert.deepEqual([stats.decoder.interruption, stats.decoder.stopped], ['timeout', true], name)
        const [needed, left] = AT_LIMIT[name] ?? [[], EMPTY]
        const both = needed.every((search) => heard.some((h) => h.name === search))
        assert.deepEqual(log, both ? left : EMPTY, name)
      })
    }
  }
})

test('the backward search alone proves nothing at the time limit', () => {
  const { outcome } = drive(SCENES['closed in stage 3'], (ready, n) => (n ? null : ready.at(-1)))
  assert.deepEqual(
    outcome.stats.decoder.runs.map((r) => r.status),
    ['timeout', 'finished'],
  )
  assert.deepEqual(outcome.log, EMPTY)
})

test('the timer of the coordinator ends searches that stay silent', () => {
  for (const [endMs, limit] of [
    [3000, LIMIT],
    [3_600_000, 30 * 3_600_000],
  ]) {
    const run = drive({ text: TEXT, script: () => [], options: { endMs } }, inTurn)
    assert.deepEqual(run.limits, [limit])
    assert.equal(run.outcome.stats.decoder.interruption, 'timeout')
    assert.deepEqual(run.outcome.log, logOf([gapAfter(0)], false, endMs))
    assert.deepEqual(run.trail, ['+1F', '+1B', '-1F', '-1B'])
    everyStop(run)
  }
})

test('the statistics of the join decide nothing and end with what was logged', () => {
  const { standing } = Readings.prototype
  const without = (play) => {
    Readings.prototype.standing = () => null
    try {
      return play()
    } finally {
      Readings.prototype.standing = standing
    }
  }
  const labels = (joins) => joins.map((j) => j.stage + ' ' + j.after)
  for (const [name, one] of Object.entries(SCENES)) {
    // Every point at which the time limit can fall, and no limit at all.
    for (let reports = 0, cut = true; cut; reports++) {
      const pick = (ready, n) => (n < reports ? ready.at(-1) : null)
      const [run, plain] = [drive(one, pick), without(() => drive(one, pick))]
      const [{ joins }, { joins: none }] = [run, plain].map((r) => r.outcome.stats.decoder)
      assert.deepEqual(labels(joins), labels(none), name)
      delete run.outcome.stats.decoder.joins
      delete plain.outcome.stats.decoder.joins
      assert.deepEqual(run, plain, name)
      const { events } = run.outcome.log
      const { confirmed, gaps, verified, firstRejected } = joins.at(-1)
      assert.deepEqual(
        [confirmed, gaps, verified],
        [
          ...['move', 'gap'].map((type) => events.filter((e) => e.type === type).length),
          events.at(-1).verified,
        ],
        name,
      )
      assert.deepEqual(firstRejected, run.outcome.stats.decoder.join.firstRejected, name)
      cut = run.outcome.stats.decoder.interruption === 'timeout'
      assert.equal(joins.at(-1).after === 'interruption', cut, name)
    }
  }
  const joins = (name) => labels(drive(SCENES[name], inTurn).outcome.stats.decoder.joins)
  assert.deepEqual(joins('closed by the first pair'), ['1 searches'])
  assert.deepEqual(joins('closed by a span of stage 2'), ['1 searches', '2 searches', '2 span'])
  assert.deepEqual(joins('never closed'), ['1 searches', '2 searches', '3 searches'])
})

test('the statistics count the turns both directions read that the log leaves out', () => {
  const read = (forward, backward, later) => {
    const readings = new Readings({ initialState: startOf(TEXT), startMs: 0, endMs: 3000 })
    readings.add(forward.trace, false)
    readings.add(backward.trace, true)
    if (later) readings.add(later.trace, false)
    return readings.standing()
  }
  // Backward missed the first two turns, so nothing joins the other four to the start.
  const late = report(TEXT, { only: (s) => s.from >= 500 })
  const { confirmed, gaps, verified, dropped } = read(report(TEXT), late)
  assert.deepEqual([confirmed, gaps, verified], [0, 1, false])
  const run = { turns: 4, fromMs: 500, toMs: 1200, rival: false }
  assert.deepEqual(dropped, { runs: 1, turns: 4, voided: 0, fromMs: 500, toMs: 1200, list: [run] })
  // Covered after three turns without a rest: the last three are read by both, but float.
  const { checks: none, ...blind } = { ...cover }
  const covered = read(report(TEXT, blind), report(TEXT, blind))
  assert.ok(none)
  assert.deepEqual([covered.confirmed, covered.firstRejected.reason], [3, 'state-mismatch'])
  assert.deepEqual([covered.dropped.runs, covered.dropped.turns], [1, 3])
  assert.equal(read(report(TEXT, cover), report(TEXT, cover)).dropped.runs, 0)
  // A loss over the fourth turn that only a later report shows takes it back.
  const lost = read(report(TEXT), report(TEXT), report(TEXT, { blind: [{ from: 690, to: 720 }] }))
  assert.deepEqual([lost.confirmed, lost.dropped.turns, lost.dropped.voided], [3, 2, 1])
})

test('a run left out is a rival only if it lies over turns that are logged', () => {
  // Both directions read all turns from 100 to 1200 ms, then again that much later.
  const again = (late) => {
    const readings = new Readings({ initialState: startOf(TEXT), startMs: 0, endMs: 3000 })
    for (const ms of [0, late])
      for (const backward of [false, true]) readings.add(report(TEXT, { late: ms }).trace, backward)
    const { confirmed, dropped } = readings.standing()
    assert.equal(confirmed, 6)
    return dropped.list
  }
  assert.deepEqual(again(1200), [{ turns: 6, fromMs: 1300, toMs: 2400, rival: false }])
  assert.deepEqual(again(800), [{ turns: 6, fromMs: 900, toMs: 2000, rival: true }])
})

test('a run left out starts with its earliest turn, whichever turn comes first by its middle', () => {
  // The backward search never read F, so R and U float. A later forward report
  // gives U a longer stretch, which starts before R does.
  const readings = new Readings({ initialState: startOf('F R U'), startMs: 0, endMs: 3000 })
  const add = (backward, ...turns) => {
    const steps = turns.map(([face, from, to]) => ({ face: 'URFDLB'.indexOf(face), prime: 0, from, to }))
    readings.add({ steps, poses: [{ atMs: 0, pose: null }] }, backward)
  }
  add(false, ['F', 0, 50], ['R', 200, 210])
  add(true, ['R', 200, 210], ['U', 220, 400])
  add(false, ['F', 0, 50], ['R', 100, 140], ['U', 150, 400])
  const { dropped } = readings.standing()
  assert.deepEqual(dropped.list, [{ turns: 2, fromMs: 150, toMs: 400, rival: false }])
  assert.equal(dropped.fromMs, 150)
})

test('a logged turn over only the early start of a run left out still makes it a rival', () => {
  const placed = (before, move, from, to) => ({
    ...{ before, after: turn(before, move), from, to, moves: [{ move, to }] },
    ...{ reverseFrom: from, reverseTo: to, reverseTimes: [to], blind: [], poses: [], steps: [] },
  })
  const first = placed(turn(SOLVED, 'L'), 'R', 100, 110)
  const second = placed(first.after, 'U', 95, 200)
  const inLog = placed(SOLVED, 'F', 50, 98)
  const readings = new Readings({ initialState: SOLVED, startMs: 0, endMs: 3000 })
  readings.confirmed = [first, second, inLog]
  assert.deepEqual(readings.dropped([inLog]).list, [{ turns: 2, fromMs: 95, toMs: 200, rival: true }])
})

test('the statistics of each search keep the last good pace it reported', () => {
  const pace = (n) => ({ ms: [n, n], frames: [n, 1], held: [0, 1], kept: [n, 0] })
  const [half, end] = [{ ...report(TEXT), covered: 0.5 }, report(TEXT, { late: 5 })]
  const one = scene({
    '1F': [
      { ...half, pace: pace(3) },
      { ...end, pace: pace(7) },
    ],
    '1B': [
      { ...half, pace: pace(4) },
      { ...end, pace: { ...pace(8), ms: 'private' } },
    ],
  })
  const { runs } = drive(one, inTurn).outcome.stats.decoder
  assert.deepEqual(
    runs.map((r) => r.pace),
    [pace(7), pace(4)],
  )
  const silent = drive(SCENES['closed by the first pair'], inTurn).outcome.stats.decoder.runs
  assert.ok(silent.every((r) => !('pace' in r)))
})

test('checkpoints from the person need no search', () => {
  const one = { ...SCENES['closed in stage 3'], options: { checkpoints: [{ state: startOf(TEXT) }] } }
  const { outcome, trail, limits } = drive(one, inTurn)
  assert.deepEqual([trail, limits], [[], []])
  // The log and the statistics of the first reader, with nothing added.
  assert.deepEqual(outcome, firstReader(startOf(TEXT)))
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
  const { outcome, trail, times, wallMs } = drive(
    again,
    byClock((name) => pace[name]),
  )
  assert.deepEqual(named(trail, '+'), ['1F', '1B', '1B again', '2F', '2B', '3F', '3B'])
  assert.deepEqual(
    times.map((t) => [t.startMs, t.lastReportMs, t.wallMs]),
    [
      [0, 10, 10],
      ...[0, 20].map((at) => [at, 20, 20]),
      ...[40, 60].flatMap((at) => [
        [at, 10, 10],
        [at, 20, 20],
      ]),
    ],
  )
  assert.equal(wallMs, 80)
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
  const empty = report('').trace
  assert.deepEqual([empty.steps, empty.rests], [[], [{ atMs: 100, camera: 0 }]])
})
