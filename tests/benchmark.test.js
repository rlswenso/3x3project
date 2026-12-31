import assert from 'node:assert/strict'
import childProcess, { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { cases, settings } from '../bench/cases.mjs'
import { compare, runCase, snapshot, summary } from '../bench/pilot.mjs'
import { chromeCase } from '../bench/chrome-input.mjs'
import * as scorer from '../bench/score.mjs'
import { reference } from '../operator/scan.mjs'
import { defaults } from '../src/offline/decoder/search.js'
import { readLog } from '../src/offline/record.js'
import { solveClip } from './fixtures/solve-clip.js'

// Scores are saved as JSON and compared strictly with a fresh score later, so
// every score in this file must survive the trip unchanged.
const saved =
  (scoreWith) =>
  (...args) => {
    const result = scoreWith(...args)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(result)), result)
    return result
  }
const score = saved(scorer.score)
const scoreEnding = saved(scorer.scoreEnding)
const scoreSequence = saved(scorer.scoreSequence)
const { timing } = scorer

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cube-pilot-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

// A fully observed prefix and suffix with one gap between them.
function example(index) {
  const clip = solveClip(cases[index])
  const { truth, initialState, endMs } = clip
  const move = (t) => ({ type: 'move', move: t.move, atMs: Math.round(t.to) })
  const gap = { type: 'gap', atMs: Math.round(truth[1].to) }
  const recovery = { type: 'recovery', atMs: Math.round(truth.at(-2).from), state: reference('D2 F') }
  const elapsedMs = Math.round(endMs)
  const events = [
    ...truth.slice(0, 2).map(move),
    gap,
    recovery,
    ...truth.slice(-2).map(move),
    { type: 'finish', atMs: elapsedMs, verified: false },
  ]
  const log = { initialState, elapsedMs, events }
  return { clip, log, gap, recovery }
}

test('the inverse pair survives scoring, and empty covers also need a real gap', () => {
  for (const [index, covered] of [
    [1, 2],
    [2, 1],
    [3, 0],
  ]) {
    const { log, clip, gap, recovery } = example(index)
    const good = score(log, clip)
    assert.equal(good.ordered.withheld, covered)
    assert.equal(good.coverPass, true)
    assert.equal(good.exact, false)
    recovery.atMs = gap.atMs
    const bad = score(log, clip)
    assert.equal(bad.ordered.pass, true)
    assert.equal(bad.windows[0].spanned, false)
    assert.equal(bad.safe, false)
    assert.equal(bad.silent, covered)
  }
})

test('a wrong recovery fails independently of alignment and a solved ending', () => {
  const { log, clip, recovery } = example(2)
  recovery.state = clip.initialState
  const result = score(log, clip)
  assert.equal(result.ordered.pass, true)
  assert.equal(result.ordered.endStateRight, false)
  assert.equal(result.recoveryErrors, 1)
  assert.equal(result.coverPass, false)
  // A second, correct jump can repair the endpoint but cannot repair the first.
  log.events.splice(4, 0, { type: 'gap', atMs: recovery.atMs }, { ...recovery, state: reference('D2 F') })
  const repaired = score(log, clip)
  assert.equal(repaired.ordered.endStateRight, true)
  assert.equal(repaired.recoveryErrors, 1)
  assert.equal(repaired.safe, false)
})

test('a hidden confirmation, a mistimed visible move and a wrong turn are separate errors', () => {
  const { log, clip } = example(2)
  log.events.splice(2, 2, { type: 'move', move: 'B', atMs: Math.round(clip.truth[2].to) })
  const guess = score(log, clip)
  assert.equal(guess.ordered.guessed, 1)
  assert.equal(guess.underCover, 1)
  assert.equal(guess.safe, false)
  const visible = example(0)
  visible.log.events.splice(2, 2)
  assert.equal(score(visible.log, visible.clip).exact, true)
  visible.log.events[0].atMs = 1
  assert.equal(score(visible.log, visible.clip).unmatched.length, 1)
  visible.log.events[0].move = "R'"
  assert.equal(score(visible.log, visible.clip).ordered.wrong, 1)
})

test('pilot indices are bounded, generated on demand and staged from the explicit list', (t) => {
  assert.equal(cases.length, 24)
  assert.equal(new Set(cases.map((c) => c.seed + ' ' + c.kind)).size, 24)
  for (const spec of cases) {
    const clip = solveClip(spec)
    assert.ok(clip.times.length <= 450)
    assert.equal(clip.finalState, reference(''))
  }
  const dir = join(scratch(t), 'source')
  assert.equal(snapshot(dir), snapshot())
  assert.throws(() => snapshot(dir), /EEXIST/)
  const names = readFileSync(join(dir, 'bench/sources.txt'), 'utf8').trim().split('\n')
  assert.deepEqual(
    readdirSync(dir, { recursive: true })
      .filter((name) => name.includes('.'))
      .sort(),
    names.sort(),
  )
  assert.throws(() => runCase(24, dir), /index/)
})

function sample(index, variant) {
  const { log, clip } = example(index)
  // Without a cover, every turn is seen.
  if (!clip.covers.length)
    log.events = [
      ...clip.truth.map((t) => ({ type: 'move', move: t.move, atMs: Math.round(t.to) })),
      { ...log.events.at(-1), verified: true },
    ]
  return {
    id: String(index),
    digest: 'a'.repeat(64),
    options: { ...defaults, ...settings, glide: variant === 'on' },
    directions: ['forward', 'backward'].map((name) => ({
      name,
      frames: 1,
      searchMs: 1,
      progress: [{ frame: 1 }],
    })),
    wallMs: 4,
    renderMs: 1,
    peakKiB: 123,
    suggested: 7,
    score: score(log, clip),
  }
}

test('failures can retry, completed pairs stay immutable and incomplete summaries stay explicit', (t) => {
  const dir = scratch(t)
  const broken = (index, variant) => ({
    ...sample(index, variant),
    digest: (variant === 'on' ? 'b' : 'c').repeat(64),
  })
  assert.throws(() => runCase(1, dir, broken), /Mismatched/)
  assert.equal(summary(dir).failed[0].index, 1)
  const result = runCase(1, dir, sample)
  assert.deepEqual(
    runCase(1, dir, () => assert.fail('reran a success')),
    result,
  )
  writeFileSync(join(dir, '2.json'), '{')
  writeFileSync(join(dir, '3.json'), JSON.stringify({ ...result, index: 3, source: 'stale' }))
  const r = summary(dir)
  assert.deepEqual(
    r.invalid.map((item) => item.index),
    [2, 3],
  )
  assert.equal(r.completed, 1)
  assert.equal(r.failed.length, 0)
  assert.equal(r.missing.length, 21)
  assert.equal(r.off.confirmed, 4)
  assert.equal(r.off.suggested, 7)
  assert.equal(r.on.exact, 0)
  assert.equal(r.on.coverPass, 1)
})

test('a malformed interval stays one invalid case and keeps the rest of the summary', (t) => {
  const dir = scratch(t)
  const result = runCase(1, dir, sample)
  const store = (index, change) => {
    const record = structuredClone({ ...result, index, spec: cases[index] })
    for (const variant of ['on', 'off']) record[variant] = sample(index, variant)
    change(record.on.score)
    writeFileSync(join(dir, index + '.json'), JSON.stringify(record))
  }
  store(2, (s) => (s.windows = [null]))
  store(3, (s) => (s.spans = [null]))
  store(8, (s) => delete s.windows[0].spanned)
  store(5, (s) => (s.confirmed = [null]))
  store(9, (s) => (s.spans[0].to = null))
  store(7, () => {})
  const r = summary(dir)
  assert.deepEqual(
    r.invalid.map((item) => item.index),
    [2, 3, 5, 8, 9],
  )
  assert.equal(r.completed, 2)
})

const old = 'f'.repeat(64)
// Records of another tree or variant, without running the decoder.
function store(dir, index, change = () => {}, source = snapshot()) {
  const { version: node, arch, platform } = process
  const record = { source, index, spec: cases[index], node, arch, platform }
  for (const variant of ['on', 'off']) record[variant] = structuredClone(sample(index, variant))
  change(record)
  writeFileSync(join(dir, index + '.json'), JSON.stringify(record))
}
const sides = (base, candidate, from = 'on') => [
  { dir: base, variant: from },
  { dir: candidate, variant: 'on' },
]

test('a paired report shows each case and never passes a partial set', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  store(base, 1, (r) => (r.on.directions[0].searchMs = 4), old)
  store(candidate, 1)
  store(base, 2, undefined, old)
  const r = compare(...sides(base, candidate), { source: old })
  assert.equal(r.passed, false)
  assert.equal(r.compared, 1)
  assert.match(r.label, /^PARTIAL: 1 of 24 /)
  assert.ok(r.missing.some((m) => m.index === 2 && m.set === 'candidate'))
  assert.ok(!r.missing.some((m) => m.index === 2 && m.set === 'base'))
  assert.equal(r.missing.length, 22 * 2 + 1)
  const [row] = r.cases
  assert.deepEqual(row.worse, [])
  assert.deepEqual(row.searchMs.forward, { base: 4, candidate: 1, ratio: 0.25 })
  assert.equal(row.searchMs.backward.ratio, 1)
  assert.deepEqual(row.peakKiB, { base: 123, candidate: 123, ratio: 1 })
  assert.equal(row.candidate.intervals.length, 1)
  assert.equal(row.candidate.moves, "R U F' D2")
  assert.equal(r.totals.base.searchMs, 5)
  // One complete set may pass.
  for (const index of cases.keys()) {
    store(base, index, undefined, old)
    store(candidate, index)
  }
  const all = compare(...sides(base, candidate), { source: old })
  assert.equal(all.compared, 24)
  assert.match(all.label, /^COMPLETE/)
  assert.equal(all.passed, true)
})

test('a faster unsafe case is worse, even in a complete report', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  for (const index of cases.keys()) {
    store(base, index, undefined, old)
    store(candidate, index)
  }
  store(candidate, 2, (r) => {
    const { log, clip } = example(2)
    // Guess the hidden turn and lose the first visible turn after the cover.
    log.events.splice(2, 3, { type: 'move', move: 'B', atMs: Math.round(clip.truth[2].to) })
    r.on.score = score(log, clip)
    for (const d of r.on.directions) d.searchMs = 0.1
  })
  // Still safe, but the gap swallows a visible turn after the cover.
  store(candidate, 8, (r) => {
    const { log, clip } = example(8)
    log.events.splice(4, 1)
    Object.assign(log.events[3], { atMs: Math.round(clip.truth.at(-1).from), state: reference('D2') })
    r.on.score = score(log, clip)
    for (const d of r.on.directions) d.searchMs = 0.1
  })
  const r = compare(...sides(base, candidate), { source: old })
  assert.match(r.label, /^COMPLETE/)
  assert.equal(r.passed, false)
  assert.deepEqual(r.worse, [2, 8])
  assert.deepEqual(r.unsafe, { base: [], candidate: [2] })
  const [guess, lost] = [r.cases[2], r.cases[8]]
  assert.equal(guess.searchMs.forward.ratio, 0.1)
  for (const name of ['guessed', 'underCover', 'silent', 'safe', 'right'])
    assert.ok(guess.worse.includes(name), name)
  assert.equal(lost.candidate.safe, true)
  assert.ok(lost.worse.includes('missed'))
})

// The score of an edited example log, as a decoder with that log would get.
const rescored = (index, edit) => (r) => {
  const e = example(index)
  const { events } = e.log
  if (!e.clip.covers.length)
    events.splice(
      0,
      Infinity,
      ...e.clip.truth.map((t) => ({ type: 'move', move: t.move, atMs: Math.round(t.to) })),
      {
        ...events.at(-1),
        verified: true,
      },
    )
  edit(events, e)
  r.on.score = score(e.log, e.clip)
}
const verify = (events) => (events.at(-1).verified = true)
const wrongState = (_, { recovery, clip }) => (recovery.state = clip.initialState)

test('a wrong final recovery cannot solve with the correct suffix', (t) => {
  const dir = scratch(t)
  const wrongRecovery = rescored(2, wrongState)
  store(dir, 2, wrongRecovery)
  assert.equal(summary(dir).completed, 1)
  store(dir, 2, (record) => {
    wrongRecovery(record)
    assert.equal(record.on.score.ordered.endStateRight, false)
    record.on.score.ordered.endStateRight = true
  })
  assert.deepEqual(summary(dir).invalid, [{ index: 2, error: 'Contradictory score' }])
})

test('validation stops after too many tied gap and move orders', (t) => {
  const dir = scratch(t)
  const tied = rescored(2, (events, { gap, recovery }) => {
    const atMs = gap.atMs
    events.splice(
      2,
      0,
      ...Array.from({ length: 8 }, () => ({ type: 'move', move: 'U', atMs })),
      ...Array.from({ length: 7 }, () => [gap, { ...recovery, atMs }]).flat(),
    )
  })
  store(dir, 2, tied)
  assert.equal(summary(dir).completed, 1)
  store(dir, 2, (record) => {
    tied(record)
    record.on.score.ordered.honest = true
  })
  const [invalid] = summary(dir).invalid
  assert.equal(invalid.index, 2)
  assert.match(invalid.error, /validation could not complete/i)
})

test('paired reports rescore tied events in the saved log order', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  const clip = solveClip(cases[0])
  const { initialState, truth, endMs } = clip
  const elapsedMs = Math.round(endMs)
  const moves = truth.map(({ move }) => ({ type: 'move', move, atMs: 0 }))
  const pose = { type: 'pose', pose: 'URFDLB', atMs: 0 }
  const finish = { type: 'finish', atMs: elapsedMs, verified: false }
  const gaps = (before) =>
    Array.from({ length: 14 }, (_, i) => [
      { type: 'gap', atMs: 0, reason: '', lastConfirmedIndex: before + 2 * i },
      { type: 'recovery', atMs: 0, state: initialState, pose: pose.pose },
    ]).flat()
  const log = readLog({
    initialState,
    elapsedMs,
    events: [pose, ...gaps(0), ...moves, finish],
  })
  const given = score(log, clip)
  assert.equal(given.ordered.endStateRight, true)

  const legacy = scratch(t)
  store(legacy, 0, (r) => (r.on.score = given))
  assert.match(summary(legacy).invalid[0].error, /too many event orders/)

  const result = runCase(0, candidate, (index, variant) => ({
    ...sample(index, variant),
    log,
    score: given,
  }))
  assert.deepEqual(result.on.log, log)
  assert.equal(summary(candidate).completed, 1)
  store(base, 0, undefined, old)
  const report = () => compare(...sides(base, candidate), { source: old })
  assert.equal(report().compared, 1)

  // This score matches a legal ordering of the same events, but not the saved log.
  const reordered = readLog({ ...log, events: [pose, ...moves, ...gaps(moves.length), finish] })
  assert.equal(score(reordered, clip).ordered.endStateRight, false)
  result.on.score = score(reordered, clip)
  writeFileSync(join(candidate, '0.json'), JSON.stringify(result))
  assert.deepEqual(report().invalid, [{ index: 0, set: 'candidate', error: 'Contradictory score' }])
})

test('a complete set fails on one safe but worse case, or one case unsafe on both sides', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  for (const index of cases.keys()) {
    store(base, index, undefined, old)
    store(candidate, index)
  }
  const run = () => compare(...sides(base, candidate), { source: old })
  // Never recovers, so the two last visible turns stay in an honest gap.
  const open = rescored(1, (events) => events.splice(3, 3))
  store(candidate, 1, open)
  const lost = run()
  assert.equal(lost.compared, 24)
  assert.deepEqual([lost.worse, lost.unsafe.candidate], [[1], []])
  assert.equal(lost.passed, false)
  store(base, 1, rescored(1, wrongState), old)
  store(candidate, 1, rescored(1, wrongState))
  const both = run()
  assert.equal(both.compared, 24)
  assert.deepEqual([both.worse, both.unsafe], [[], { base: [1], candidate: [1] }])
  assert.equal(both.passed, false)
})

test('a complete set passes when it only stops verifying a log with a gap', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  for (const index of cases.keys()) {
    store(base, index, index === 2 ? rescored(2, verify) : undefined, old)
    store(candidate, index)
  }
  const honest = compare(...sides(base, candidate), { source: old })
  assert.deepEqual([honest.worse, honest.unsafe], [[], { base: [2], candidate: [] }])
  assert.deepEqual(honest.cases[2].better, ['safe', 'coverPass'])
  assert.equal(honest.passed, true)
  // The false claim itself is never an improvement.
  store(base, 2, undefined, old)
  store(candidate, 2, rescored(2, verify))
  const [row] = compare(...sides(base, candidate), { source: old }).cases.filter((c) => c.worse.length)
  assert.deepEqual([row.index, row.worse, row.better], [2, ['safe', 'coverPass'], []])
})

test('each judged check makes a case worse', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  const changes = [
    [0, (events) => (events.at(-1).verified = false), 'verified'],
    [0, (events) => (events[0].atMs = 1), 'safe exact silent unmatched'],
    [0, (events) => events.splice(1, 1), 'safe exact endStateRight right silent sequenceSilent'],
    [
      0,
      (events) => events.splice(1, 0, { ...events[0], move: 'L' }),
      'safe exact endStateRight wrong unmatched',
    ],
    [2, wrongState, 'safe coverPass endStateRight recoveryErrors'],
    [2, (_, { recovery }) => (recovery.atMs -= 60), 'safe coverPass missedCovers'],
    [2, (events) => events.splice(3, 3), 'coverPass endStateRight right missed unrecovered'],
    [
      2,
      (events, { gap, recovery }) => events.splice(4, 0, { ...gap, atMs: recovery.atMs }, recovery),
      'coverPass gaps',
    ],
    [
      2,
      (events, { clip }) =>
        events.splice(2, 2, { type: 'move', move: 'B', atMs: Math.round(clip.truth[2].to) }),
      'safe coverPass guessed underCover missedCovers',
      ['gaps'],
    ],
  ]
  for (const [index, edit, expected, better = []] of changes) {
    store(base, index, undefined, old)
    store(candidate, index, rescored(index, edit))
    const r = compare(...sides(base, candidate), { source: old })
    assert.deepEqual(r.invalid, [])
    const row = r.cases.find((c) => c.index === index)
    assert.deepEqual([row.worse, row.better], [expected.split(' '), better])
  }
})

test('missing options and impossible values are invalid cases and never stop the report', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  const faults = [
    (r) => delete r.on.options,
    (r) => (r.on.options = null),
    (r) => (r.on.score.silent = -1),
    (r) => (r.on.score.ordered.wrong = -1),
    (r) => (r.on.score.recoveryErrors = 0.5),
    (r) => (r.on.suggested = -1),
    (r) => (r.on.directions[0].frames = r.on.directions[0].progress[0].frame = -1),
    (r) => (r.on.score.spans = [{ from: 2, to: 1, recovered: false }]),
    (r) => (r.on.score.windows = [{ from: 2, to: 1, spanned: true }]),
    (r) => (r.on.score.confirmed[0].move = 'ZZ'),
    (r) => delete r.node,
    (r) => delete r.arch,
    (r) => delete r.platform,
    (r) => delete r.on.score.spans[0].midTurn,
    (r) => delete r.on.score.spans[0].stateRight,
    (r) => delete r.on.score.spans[0].recovered,
    (r) => (r.on.id = '0'),
    (r) => (r.on.peakKiB = 0),
    (r) => delete r.on.score.ordered.endStateRight,
    (r) => delete r.on.score.ordered.markedVerified,
  ]
  // The same fault on both sides, so no difference between them can reveal it.
  for (const index of cases.keys()) {
    store(base, index, faults[index], old)
    store(candidate, index, faults[index])
  }
  const r = compare(...sides(base, candidate), { source: old })
  assert.deepEqual(
    r.invalid.map((m) => [m.index, m.set]),
    faults.flatMap((_, index) => [
      [index, 'base'],
      [index, 'candidate'],
    ]),
  )
  // Each fails its own check, before the score as a whole is checked.
  for (const { error } of r.invalid) assert.doesNotMatch(error, /Contradictory/)
  assert.equal(r.compared, cases.length - faults.length)
  assert.equal(r.passed, false)
  assert.equal(summary(candidate).invalid.length, faults.length)
})

test('impossible combinations of plausible fields are invalid, also on both sides', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  const faults = {
    'safe and verified with a gap': (s) => (s.ordered.markedVerified = true),
    'an invented move without a count': (s) => s.confirmed.push({ atMs: 9, move: 'L' }),
    'no moves': (s) => (s.confirmed = []),
    'other moves': (s) => s.confirmed.forEach((m) => (m.move = 'L')),
    'an uncounted wrong recovery': (s) => (s.spans[0].stateRight = false),
    'no windows': (s) => (s.windows = []),
    'a gap of no length': (s) => (s.spans[0].to = s.spans[0].from),
    'a gap beyond the clip': (s) => Object.assign(s.spans[0], { from: -1e9, to: 1e9 }),
    'the wrong moment for a recovery': (s) => (s.spans[0].midTurn = !s.spans[0].midTurn),
    'not honest': (s) => (s.ordered.honest = false),
    'wrong scan': (s) => (s.ordered.wrongStickers = 9),
    'safe with wrong and silent turns': (s) => (s.ordered.wrong = s.silent = 3),
    'safe with a recovery error': (s) => (s.recoveryErrors = 1),
    'exact with a cover': (s) => (s.exact = true),
    'a wrong ending after right moves': (s) => (s.ordered.endStateRight = false),
  }
  for (const [name, fault] of Object.entries(faults)) {
    store(base, 2, (r) => fault(r.on.score), old)
    store(candidate, 2, (r) => fault(r.on.score))
    const r = compare(...sides(base, candidate), { source: old })
    assert.deepEqual(
      r.invalid.map((m) => [m.index, m.set, m.error]),
      ['base', 'candidate'].map((set) => [2, set, 'Contradictory score']),
      name,
    )
  }
})

test('a complete set of real but bad scores is never called impossible', (t) => {
  const dir = scratch(t)
  const all = {
    'a wrong recovery': wrongState,
    'a wrong recovery that later mistakes happen to repair': (events, { recovery, clip }) => {
      recovery.state = reference("U' D2 F")
      events.splice(-1, 0, { type: 'move', move: 'U', atMs: Math.round(clip.endMs) })
    },
    // The move after the jump decides the ending, so its place matters.
    'a gap of no length between two moves at one time': (events, { gap, recovery, clip }) => {
      const atMs = Math.ceil(clip.truth[1].to)
      events[1].atMs = gap.atMs = recovery.atMs = atMs
      recovery.state = reference("D2 F B'")
      const [wrong, hidden] = ['L', 'B'].map((move) => ({ type: 'move', move, atMs }))
      hidden.atMs = Math.ceil(clip.truth[2].to)
      events.splice(4, 0, wrong, hidden)
    },
    'a gap that never closes': (events) => events.splice(3, 3),
    'no moves at all': (events) => events.splice(0, events.length - 1),
  }
  for (const [name, edit] of Object.entries(all)) {
    store(dir, 2, rescored(2, edit))
    const r = summary(dir)
    assert.deepEqual([r.completed, r.invalid], [1, []], name)
  }
})

test('stale, failed, invalid and mismatched pairs are listed apart', (t) => {
  const [base, candidate] = [scratch(t), scratch(t)]
  for (const index of cases.keys()) {
    store(base, index, undefined, old)
    store(candidate, index)
  }
  store(base, 1, undefined, 'e'.repeat(64))
  store(candidate, 2, undefined, old)
  rmSync(join(candidate, '3.json'))
  writeFileSync(
    join(candidate, '3.json.failed'),
    JSON.stringify({ source: snapshot(), index: 3, error: 'No camera' }),
  )
  rmSync(join(candidate, '4.json'))
  writeFileSync(join(candidate, '4.json.failed'), JSON.stringify({ source: old, index: 4, error: 'Old' }))
  writeFileSync(join(base, '5.json'), '{')
  store(base, 6, (r) => (r.on.digest = r.off.digest = 'b'.repeat(64)), old)
  store(base, 7, (r) => (r.spec = { ...r.spec, seed: 9 }), old)
  store(base, 8, (r) => (r.on.options.width = r.off.options.width = 61), old)
  store(base, 9, (r) => (r.node = 'v1'), old)
  store(base, 10, (r) => (r.on.score.windows = [null]), old)
  const r = compare(...sides(base, candidate), { source: old })
  const list = (items) => items.map((m) => m.index)
  assert.deepEqual(r.stale, [
    { index: 1, set: 'base' },
    { index: 2, set: 'candidate' },
    { index: 4, set: 'candidate' },
  ])
  assert.deepEqual(r.failed, [{ index: 3, set: 'candidate', error: 'No camera' }])
  assert.deepEqual(list(r.invalid), [5, 10])
  assert.deepEqual(list(r.mismatched), [6, 7, 8, 9])
  assert.deepEqual(r.missing, [])
  assert.match(r.mismatched[2].error, /width/)
  assert.equal(r.compared, 24 - 10)
  assert.equal(r.passed, false)
})

test('only the declared difference is allowed and sets on two machines are not pooled', (t) => {
  const dir = scratch(t)
  store(dir, 0)
  store(dir, 1)
  const run = (from, difference) => compare(...sides(dir, dir, from), difference)
  assert.equal(run('off', { glide: false }).compared, 2)
  // Declared, but absent from the pair.
  assert.equal(run('on', { glide: false }).mismatched.length, 2)
  // Present, but not the declared one.
  assert.equal(run('off', { width: 90 }).mismatched.length, 2)
  assert.throws(() => run('off', {}), /difference/)
  assert.equal(run('off', { glide: false, speed: 1 }).mismatched.length, 2)
  assert.throws(() => run('on', { glide: true }), /difference/)
  assert.throws(() => run('on', { source: snapshot() }), /difference/)
  assert.throws(() => run('other', { glide: false }), /variant/)
  store(dir, 1, (r) => (r.arch = 'other'))
  const mixed = run('off', { glide: false })
  assert.equal(mixed.compared, 1)
  assert.match(mixed.mismatched[0].error, /machine/)
})

for (const fps of [30, 60]) {
  test(`matched ${fps} fps endings differ only during the final obstruction`, () => {
    const { clip: clear, input } = chromeCase('visible-' + fps)
    const { clip: hidden, input: other } = chromeCase('covered-' + fps)
    const { clip: short } = chromeCase('warmup-' + fps)
    assert.deepEqual(input, other)
    const startMs = -clear.times[0]
    assert.deepEqual(input, {
      useCoordinator: true,
      width: 480,
      height: 270,
      fps,
      times: clear.times.map((ms) => ms + startMs),
      options: {
        initialState: clear.initialState,
        colors: clear.colors,
        startMs,
        endMs: clear.endMs + startMs,
        source: 'automatic',
      },
    })
    assert.equal(clear.script, 'U2 R2')
    assert.deepEqual(clear.truth, short.truth)
    assert.equal(short.times.length, fps === 30 ? 76 : 153)
    assert.deepEqual(clear.covers, [])
    assert.equal(hidden.covers.length, 1)
    for (const key of ['initialState', 'finalState', 'colors', 'truth', 'times', 'endMs', 'cameras'])
      assert.deepEqual(clear[key], hidden[key])

    const last = clear.truth.at(-1).to
    const down = clear.endMs - 360
    const [{ from, to }] = hidden.covers
    assert.ok(last < from && from + 520 < to && to < down)
    const held = clear.cameras.filter((_, i) => clear.times[i] > last && clear.times[i] < down)
    assert.ok(held.length > fps)
    for (const pose of held) assert.deepEqual(pose, held[0])

    // Sample both sides by default. Include every raw frame on demand.
    const first = clear.times.findIndex((ms) => ms > from)
    const after = clear.times.findIndex((ms) => ms >= to)
    const middle = Math.floor((first + after) / 2)
    const sample = [0, first - 1, middle, after, clear.times.length - 1]
    for (const [i, ms] of clear.times.entries()) {
      if (!process.env.CUBE_ALL_FRAMES && !sample.includes(i)) continue
      const equal = isDeepStrictEqual(clear.render(i), hidden.render(i))
      if (ms <= from || ms >= to) assert.ok(equal, 'different pixels outside cover at ' + ms)
      if (ms >= from + 260 && ms <= to - 260) assert.ok(!equal, 'missing cover at ' + ms)
    }
  })
}

function ending(id) {
  const { clip } = chromeCase(id)
  const elapsedMs = Math.round(clip.endMs)
  const events = [
    { type: 'pose', pose: 'URFDLB', atMs: 0 },
    ...clip.truth.map(({ move, to }) => ({ type: 'move', move, atMs: Math.round(to) })),
    { type: 'finish', verified: true, atMs: elapsedMs },
  ]
  const log = { initialState: clip.initialState, elapsedMs, events }
  return { clip, log, events, finish: events.at(-1) }
}

test('an exact visible sequence still needs a verified finish and the full clock', () => {
  const { log, clip, events, finish } = ending('visible-30')
  const good = scoreEnding(log, clip, 1)
  assert.equal(good.endingPass, true)
  assert.equal(good.suggested, 1)
  assert.equal(good.confirmed.length, 2)
  assert.equal(good.lastGap, null)
  finish.verified = false
  const unverified = scoreEnding(log, clip, 0)
  assert.equal(unverified.exact, true)
  assert.equal(unverified.verified, false)
  assert.equal(unverified.endingPass, false)
  finish.verified = true
  log.elapsedMs = finish.atMs = events[2].atMs
  const trimmed = scoreEnding(log, clip, 0)
  assert.equal(trimmed.checks.elapsed, false)
  assert.equal(trimmed.endingPass, false)
  log.elapsedMs = finish.atMs = good.expectedMs
  events[1].atMs = 1
  const early = scoreEnding(log, clip, 0)
  assert.equal(early.checks.moves, true)
  assert.equal(early.checks.times, false)
  assert.equal(early.endingPass, false)
})

test('a solved endpoint cannot erase a final cover, even with the verification flag cleared', () => {
  const { clip, log, events, finish } = ending('covered-60')
  for (const verified of [true, false]) {
    finish.verified = verified
    const erased = scoreEnding(log, clip, 0)
    assert.equal(erased.ordered.endStateRight, true)
    assert.equal(erased.safe, false)
    assert.equal(erased.checks.gap, false)
    assert.equal(erased.endingPass, false)
  }
  const [{ from, to }] = clip.covers
  // A guessed inverse pair also restores the solved endpoint.
  events.splice(-1, 0, { type: 'move', move: 'B', atMs: 1800 }, { type: 'move', move: "B'", atMs: 2100 })
  const guessed = scoreEnding(log, clip, 0)
  assert.equal(guessed.ordered.endStateRight, true)
  assert.equal(guessed.underCover, 2)
  assert.equal(guessed.endingPass, false)
  events.splice(-3, 2)
  const gap = { type: 'gap', atMs: Math.floor(from), lastConfirmedIndex: 2, reason: 'Loss' }
  events.splice(-1, 0, gap)
  const open = scoreEnding(log, clip, 0)
  assert.equal(open.safe, true)
  assert.equal(open.endingPass, true)
  assert.equal(open.coverPass, false)
  assert.deepEqual(open.lastGap, { from: gap.atMs, to: log.elapsedMs, recovered: false })
  finish.verified = true
  assert.equal(scoreEnding(log, clip, 0).endingPass, false)
  finish.verified = false
  const recovery = { type: 'recovery', atMs: Math.ceil(to), state: clip.finalState, pose: 'URFDLB' }
  events.splice(-1, 0, recovery)
  const closed = scoreEnding(log, clip, 0)
  assert.equal(closed.endingPass, true)
  assert.equal(closed.coverPass, true)
  assert.equal(closed.lastGap.to, recovery.atMs)
  assert.equal(closed.lastGap.stateRight, true)
  recovery.atMs--
  const partial = scoreEnding(log, clip, 0)
  assert.equal(partial.windows[0].fullOcclusionSpanned, true)
  assert.equal(partial.endingPass, false)
  recovery.atMs++
  recovery.state = clip.initialState
  assert.equal(scoreEnding(log, clip, 0).endingPass, false)
  recovery.state = clip.finalState
  events.splice(2, 1)
  gap.atMs = events[1].atMs
  gap.lastConfirmedIndex--
  const missing = scoreEnding(log, clip, 0)
  assert.equal(missing.safe, true)
  assert.equal(missing.endingPass, false)
})

test('a real late turn must be timed or covered by an explicit gap', () => {
  for (const fps of [30, 60]) {
    const { clip, events, log, finish } = ending('late-' + fps)
    const last = clip.truth.at(-1)
    assert.equal(clip.script, 'U2 R2 F')
    assert.ok(last.from - clip.truth[1].to >= 1000)
    assert.equal(scoreEnding(log, clip, 0).endingPass, true)
    events.splice(-2, 1)
    assert.equal(scoreEnding(log, clip, 0).safe, false)
    finish.verified = false
    events.splice(-1, 0, { type: 'gap', atMs: events[2].atMs, lastConfirmedIndex: 2, reason: 'Lost' })
    const unresolved = scoreEnding(log, clip, 0)
    assert.equal(unresolved.safe, true)
    assert.equal(unresolved.endingPass, false)
    assert.equal(unresolved.lastGap.to, Math.round(clip.endMs))
  }
})

// Fabricated traces only. Each expected turn lasts 100 ms at 50 fps, so its
// allowed interval is [from - 40, to + 40].
function fabricated(turns, events, { verified = true, elapsedMs = 4000 } = {}) {
  const truth = turns.map(([move, from]) => ({ move, from, to: from + 100 }))
  const invert = (m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'")
  const initialState = reference(
    truth
      .map((t) => invert(t.move))
      .reverse()
      .join(' '),
  )
  const clip = { initialState, truth, covers: [], fps: 50, endMs: elapsedMs, startMs: 0 }
  const list = events.map((e) => (Array.isArray(e) ? { type: 'move', move: e[0], atMs: e[1] } : e))
  const log = { initialState, elapsedMs, events: [...list, { type: 'finish', atMs: elapsedMs, verified }] }
  return { clip, log }
}
const statuses = (result) => result.moves.map((m) => m.status)
const estimate = (...list) => ({ turns: list.map(([move, atMs]) => ({ move, atMs })) })

test('timing separates late and early turns from the right sequence, even when verified', () => {
  const turns = [
    ['R', 1000],
    ['U', 1500],
    ['F', 2000],
  ]
  const { clip, log } = fabricated(turns, [
    ['R', 1100],
    ['U', 1700],
    ['F', 1900],
  ])
  const before = score(log, clip)
  const result = timing(log, clip)
  assert.equal(before.ordered.endStateRight, true)
  assert.equal(before.ordered.right, 3)
  assert.equal(result.verified, true)
  assert.equal(result.endStateRight, true)
  // The order fits, but an omission and an invention would look the same.
  assert.equal(result.sequenceRight, false)
  assert.equal(result.ambiguous, true)
  assert.equal(result.scorerAgrees, true)
  assert.equal(result.onTime, false)
  assert.deepEqual(statuses(result), ['on-time', 'late', 'early'])
  assert.deepEqual(
    result.moves.map((m) => m.departsMs),
    [0, 60, -60],
  )
  assert.equal(result.first, result.moves[1])
  assert.equal(result.first.origin, 'not isolated')
  // The scorer agrees and is not changed by the diagnostic.
  assert.equal(before.unmatched.length, 2)
  assert.deepEqual(score(log, clip), before)
})

test('the two-frame boundary is inclusive on both sides, as in the scorer', () => {
  for (const [atMs, status, departsMs] of [
    [959, 'early', -1],
    [960, 'on-time', 0],
    [1140, 'on-time', 0],
    [1141, 'late', 1],
    [1140.5, 'late', 0.5],
  ]) {
    const { clip, log } = fabricated([['R', 1000]], [['R', atMs]])
    const [move] = timing(log, clip).moves
    assert.equal(move.status, status)
    assert.equal(move.departsMs, departsMs)
    assert.equal(score(log, clip).unmatched.length, Number(status !== 'on-time'))
  }
})

test('a wrong token, an omitted turn and an invented turn are not timing errors', () => {
  const turns = [
    ['R', 1000],
    ['U', 1500],
    ['F', 2000],
  ]
  const wrong = fabricated(turns, [
    ['R', 1100],
    ["U'", 1600],
    ['F', 2100],
  ])
  const a = timing(wrong.log, wrong.clip)
  assert.deepEqual(statuses(a), ['on-time', 'wrong-token', 'on-time'])
  assert.equal(a.moves[1].reported, "U'")
  const omitted = fabricated(turns, [
    ['R', 1100],
    ['F', 2100],
  ])
  const b = timing(omitted.log, omitted.clip)
  assert.deepEqual(statuses(b), ['on-time', 'omitted', 'on-time'])
  const extra = fabricated(turns, [
    ['R', 1100],
    ['U', 1600],
    ['D', 1800],
    ['F', 2100],
  ])
  const c = timing(extra.log, extra.clip)
  assert.deepEqual(statuses(c), ['on-time', 'on-time', 'on-time'])
  assert.deepEqual(c.extra, [{ atMs: 1800, move: 'D' }])
  for (const result of [a, b, c]) {
    assert.equal(result.sequenceRight, false)
    assert.equal(result.ambiguous, false)
    assert.equal(result.onTime, false)
    assert.equal(result.first, null)
  }
})

test('a turn inside a recovered or open gap is neither omitted nor late', () => {
  const turns = [
    ['R', 1000],
    ['U', 1500],
    ['U', 2000],
  ]
  const gap = { type: 'gap', atMs: 1200 }
  const recovery = { type: 'recovery', atMs: 1800, state: reference("U'") }
  const closed = fabricated(turns, [['R', 1100], gap, recovery, ['U', 2100]], { verified: false })
  const a = timing(closed.log, closed.clip)
  assert.deepEqual(statuses(a), ['on-time', 'recovered-gap', 'on-time'])
  assert.equal(a.sequenceRight, false)
  assert.equal(a.first, null)
  const open = fabricated(turns, [['R', 1100], gap], { verified: false })
  assert.deepEqual(statuses(timing(open.log, open.clip)), ['on-time', 'open-gap', 'open-gap'])
  // The gap explains the first repeat, so an early event belongs to the second.
  const repeat = fabricated(turns.slice(1), [
    { ...gap, atMs: 1400 },
    { ...recovery, atMs: 1700 },
    ['U', 1750],
  ])
  const b = timing(repeat.log, repeat.clip)
  assert.deepEqual(statuses(b), ['recovered-gap', 'early'])
  // Also when the recovery is wrong and cannot tell which repeat it was.
  repeat.log.events[1].state = reference("U' U'")
  assert.deepEqual(statuses(timing(repeat.log, repeat.clip)), ['recovered-gap', 'early'])
  // A gap that does not hold the whole turn excuses nothing.
  recovery.atMs = 1550
  const partial = fabricated(turns, [['R', 1100], gap, recovery, ['U', 2100]], { verified: false })
  assert.deepEqual(statuses(timing(partial.log, partial.clip)), ['on-time', 'omitted', 'on-time'])
})

test('opposite layers that turn together match in either order', () => {
  const turns = [
    ['R', 1000],
    ["L'", 1000],
    ['U', 1500],
  ]
  const { clip, log } = fabricated(turns, [
    ["L'", 1090],
    ['R', 1200],
    ['U', 1600],
  ])
  const result = timing(log, clip)
  assert.equal(result.ambiguous, true)
  assert.deepEqual(statuses(result), ['late', 'on-time', 'on-time'])
  assert.deepEqual(
    result.moves.map((m) => m.atMs),
    [1200, 1090, 1600],
  )
  assert.equal(result.first.expected, 'R')
  // With one wrong token the order is not known to be a swap.
  log.events[1].move = "R'"
  const wrong = timing(log, clip)
  assert.deepEqual(statuses(wrong), ['omitted', 'on-time', 'on-time'])
  assert.deepEqual(wrong.extra, [{ atMs: 1200, move: "R'" }])
})

test('adjacent repeats each use one event, and no expected turn is matched twice', () => {
  const turns = [
    ['U', 1000],
    ['U', 1500],
  ]
  // Both events sit in the first interval. The second cannot reuse it.
  const both = fabricated(turns, [
    ['U', 1050],
    ['U', 1100],
  ])
  const a = timing(both.log, both.clip)
  assert.deepEqual(statuses(a), ['on-time', 'early'])
  assert.equal(a.moves[1].departsMs, -360)
  // One event belongs to the nearer turn, and the other turn is omitted.
  const one = fabricated(turns, [['U', 1600]])
  assert.deepEqual(statuses(timing(one.log, one.clip)), ['omitted', 'on-time'])
  // A third event is invented, not a second match.
  const three = fabricated(turns, [
    ['U', 1100],
    ['U', 1110],
    ['U', 1600],
  ])
  const c = timing(three.log, three.clip)
  assert.deepEqual(statuses(c), ['on-time', 'on-time'])
  assert.equal(c.extra.length, 1)
})

test('a departure is traced to one direction, to both, to the join or to nothing', () => {
  const at = (joined, forward, backward) => {
    const { clip, log } = fabricated([['U', 1000]], [['U', joined]])
    const estimates = {
      forward: forward == null ? null : estimate(['U', forward]),
      backward: backward == null ? null : estimate(['U', backward]),
    }
    return timing(log, clip, estimates).first
  }
  assert.equal(at(1200, 1200.4, 1100).origin, 'forward')
  assert.equal(at(1200, 1100, 1200).origin, 'backward')
  // The join can average the directions near a loss.
  assert.equal(at(1200, 1100, 1300).origin, 'backward')
  assert.equal(at(1200, 1190, 1210).origin, 'both directions')
  assert.equal(at(1200, 1100, 1110).origin, 'join')
  // Neither estimate nor their average explains the logged time.
  assert.equal(at(1300, 1200, 1100).origin, 'not isolated')
  assert.equal(at(1200, 1200, null).origin, 'not isolated')
  // Opposite departures do not make a common cause.
  assert.equal(at(1200, 1200, 900).origin, 'forward')
  const { stages } = at(1200, 1200.4, 1100)
  assert.equal(stages.backward.departsMs, 0)
  assert.equal(stages.forward.atMs, 1200.4)
  assert.equal(stages.joined.departsMs, 60)
})

test('an invented turn beside a gap cannot stand for the turn the gap hides', () => {
  const turns = [
    ['R', 1000],
    ['U', 1500],
    ['F', 3000],
  ]
  const gap = { type: 'gap', atMs: 1200 }
  const recovery = { type: 'recovery', atMs: 1800, state: reference("F'") }
  const check = (events, atMs) => {
    const { clip, log } = fabricated(turns, events, { verified: false, elapsedMs: 5000 })
    const result = timing(log, clip)
    assert.deepEqual(statuses(result), ['on-time', 'recovered-gap', 'on-time'])
    assert.deepEqual(result.extra, [{ atMs, move: 'U' }])
    assert.equal(result.sequenceRight, false)
    assert.equal(result.ambiguous, false)
    assert.equal(result.first, null)
  }
  check([['R', 1100], gap, recovery, ['U', 1900], ['F', 3100]], 1900)
  check([['R', 1100], gap, recovery, ['F', 3100], ['U', 4000]], 4000)
  check([['R', 1100], ['U', 1150], gap, recovery, ['F', 3100]], 1150)
  // The recovered state holds this turn although the gap does not span it.
  const partial = fabricated(turns, [
    ['R', 1100],
    { ...gap, atMs: 1550 },
    recovery,
    ['U', 1900],
    ['F', 3100],
  ])
  const a = timing(partial.log, partial.clip)
  assert.deepEqual(statuses(a), ['on-time', 'omitted', 'on-time'])
  assert.equal(a.extra.length, 1)
  // A wrong recovery may lack the turn, so a later event can still be it.
  const lacking = { ...recovery, state: reference("F' U'") }
  const wrong = fabricated(turns, [['R', 1100], gap, lacking, ['U', 1900], ['F', 3100]])
  const b = timing(wrong.log, wrong.clip)
  assert.deepEqual(statuses(b), ['on-time', 'late', 'on-time'])
  assert.equal(b.ambiguous, true)
})

test('an omission and an invented repeat are not called the right sequence', () => {
  const turns = [
    ['U', 1000],
    ['U', 1500],
  ]
  const { clip, log } = fabricated(turns, [
    ['U', 1600],
    ['U', 3000],
  ])
  const estimates = {
    forward: estimate(['U', 1600], ['U', 3000]),
    backward: estimate(['U', 1100], ['U', 1600]),
  }
  const result = timing(log, clip, estimates)
  assert.equal(result.verified, true)
  assert.equal(result.sequenceRight, false)
  assert.equal(result.ambiguous, true)
  // The scorer gives 1600 to the second turn, not to the first.
  assert.equal(result.scorerAgrees, false)
})

test('on-time turns say when the scorer left an event unmatched', () => {
  const turns = [
    ['U', 1000],
    ['U', 1100],
  ]
  // Both events fit the second turn. The scorer gives it the first event.
  const { clip, log } = fabricated(turns, [
    ['U', 1160],
    ['U', 1200],
  ])
  clip.fps = 30
  const result = timing(log, clip)
  assert.equal(score(log, clip).unmatched.length, 1)
  assert.equal(result.onTime, true)
  assert.equal(result.scorerAgrees, false)
  assert.equal(result.sequenceRight, false)
  assert.equal(result.ambiguous, true)
  log.events[0].atMs = 1090
  const plain = timing(log, clip)
  assert.deepEqual(
    [plain.onTime, plain.scorerAgrees, plain.sequenceRight, plain.ambiguous],
    [true, true, true, false],
  )
})

test('an estimate of another token never supplies a stage or an origin', () => {
  const { clip, log } = fabricated([['U', 1000]], [['U', 1200]])
  const right = estimate(['U', 1100])
  const wrong = estimate(["U'", 1200])
  for (const estimates of [
    { forward: wrong, backward: right },
    { forward: right, backward: wrong },
  ]) {
    const { first } = timing(log, clip, estimates)
    assert.equal(first.origin, 'not isolated')
    assert.equal(first.stages[estimates.forward === wrong ? 'forward' : 'backward'], null)
  }
})

test('timing keeps every turn in an ordered trace with a sustained delay', () => {
  const turns = 'R U R U R U R U'.split(' ').map((move, i) => [move, 1000 + 300 * i])
  const { clip, log } = fabricated(
    turns,
    turns.map(([move, from]) => [move, from + 700]),
  )
  const result = timing(log, clip)
  assert.deepEqual(statuses(result), Array(8).fill('late'))
  assert.deepEqual(result.extra, [])
  assert.equal(result.first, result.moves[0])
  assert.equal(result.first.departsMs, 560)
  assert.equal(result.ambiguous, true)
})

test('timing keeps directional estimates aligned through a sustained delay', () => {
  const turns = 'R U R U R U R U'.split(' ').map((move, i) => [move, 1000 + 300 * i])
  const delayed = turns.map(([move, from]) => [move, from + 700])
  const { clip, log } = fabricated(turns, delayed)
  const result = timing(log, clip, { forward: estimate(...delayed), backward: estimate(...delayed) })
  assert.deepEqual(
    result.moves.map((move) => move.origin),
    Array(8).fill('both directions'),
  )
  for (const { stages } of result.moves) {
    assert.deepEqual(stages.forward, stages.joined)
    assert.deepEqual(stages.backward, stages.joined)
  }
})

test('a turn missing from a delayed estimate does not blame the other direction', () => {
  const turns = 'R U R U R U R U'.split(' ').map((move, i) => [move, 1000 + 300 * i])
  const delayed = turns.map(([move, from]) => [move, from + 700])
  const { clip, log } = fabricated(turns, delayed)
  const origins = (forward, backward) =>
    timing(log, clip, { forward: estimate(...forward), backward: estimate(...backward) }).moves.map(
      (m) => m.origin,
    )
  // Both searches are late. Six turns were blamed on the complete one.
  assert.deepEqual(origins(delayed, delayed.slice(0, -1)), Array(8).fill('not isolated'))
  for (let missing = 0; missing < 8; missing++) {
    const partial = delayed.filter((_, i) => i !== missing)
    for (const found of [origins(delayed, partial), origins(partial, delayed)]) {
      assert.equal(found[missing], 'not isolated')
      assert.ok(found.every((o) => ['both directions', 'not isolated'].includes(o)))
    }
  }
})

test('an estimate that fits only one place still isolates the other turns', () => {
  const turns = 'R U R U'.split(' ').map((move, i) => [move, 1000 + 300 * i])
  const delayed = turns.map(([move, from]) => [move, from + 700])
  const onTime = turns.map(([move, from]) => [move, from + 100])
  const { clip, log } = fabricated(turns, delayed)
  const read = (...backward) =>
    timing(log, clip, { forward: estimate(...delayed), backward: estimate(...backward) }).moves
  assert.deepEqual(
    read(...onTime.slice(0, 3)).map((m) => m.origin),
    ['forward', 'forward', 'forward', 'not isolated'],
  )
  // R U can be the first pair or the second. Its times do not decide which.
  const twice = read(...onTime.slice(2))
  assert.deepEqual(
    twice.map((m) => m.origin),
    Array(4).fill('not isolated'),
  )
  assert.ok(twice.every((m) => m.stages.backward === null))
})

test('opposite layers read in the other order still supply an estimate', () => {
  const turns = [
    ['L', 1000],
    ["R'", 1000],
    ['U', 1500],
  ]
  const { clip, log } = fabricated(turns, [
    ['L', 1200],
    ["R'", 1210],
    ['U', 1600],
  ])
  const forward = estimate(['L', 1200], ["R'", 1210])
  const backward = estimate(["R'", 1090], ['L', 1100])
  const { moves } = timing(log, clip, { forward, backward })
  assert.deepEqual(
    moves.map((m) => m.origin),
    ['forward', 'forward', undefined],
  )
})

test('an event that fits its own turn is not spent as a wrong token for another', () => {
  const turns = [
    ['F', 1000],
    ['R', 1500],
  ]
  const { clip, log } = fabricated(turns, [
    ['R', 1600],
    ['R', 2500],
  ])
  const result = timing(log, clip)
  assert.deepEqual(statuses(result), ['omitted', 'on-time'])
  assert.deepEqual(result.extra, [{ atMs: 2500, move: 'R' }])
  assert.equal(result.first, null)
  assert.equal(result.scorerAgrees, true)
  // A second event in the same interval is spare, so it can be the misread turn.
  const together = fabricated(
    [
      ['R', 1000],
      ['L', 1000],
    ],
    [
      ['R', 1090],
      ['R', 1100],
    ],
  )
  const spare = timing(together.log, together.clip)
  assert.deepEqual(statuses(spare), ['on-time', 'wrong-token'])
  assert.equal(spare.extra.length, 0)
})

test('a late or early label without a scorer match is ambiguous whatever else is wrong', () => {
  const turns = [
    ['R', 1000],
    ['U', 1500],
    ['F', 2500],
  ]
  // R is omitted. F is late, or omitted with an invented F after it.
  const { clip, log } = fabricated(turns, [
    ['U', 1600],
    ['F', 3500],
  ])
  const late = timing(log, clip)
  assert.deepEqual(statuses(late), ['omitted', 'on-time', 'late'])
  assert.equal(late.ambiguous, true)
  assert.equal(late.sequenceRight, false)
  log.events[1].atMs = 2600
  const plain = timing(log, clip)
  assert.deepEqual(statuses(plain), ['omitted', 'on-time', 'on-time'])
  assert.equal(plain.ambiguous, false)
})

test('a turn that ends after a right recovery is not paired with an event before it', () => {
  const turns = [
    ['R', 1000],
    ['U', 2500],
  ]
  const recovery = { type: 'recovery', atMs: 1800, state: reference("U'") }
  const events = [['R', 1100], ['U', 1400], { type: 'gap', atMs: 1500 }, recovery]
  const { clip, log } = fabricated(turns, events, { verified: false })
  const result = timing(log, clip)
  assert.deepEqual(statuses(result), ['on-time', 'omitted'])
  assert.deepEqual(result.extra, [{ atMs: 1400, move: 'U' }])
  assert.equal(result.first, null)
  // A wrong recovery proves nothing about the turn.
  recovery.state = reference('')
  const wrong = timing(log, clip)
  assert.deepEqual(statuses(wrong), ['on-time', 'early'])
  assert.equal(wrong.ambiguous, true)
})

test('a right recovery leaves early cancelling turns ambiguous', () => {
  const turns = [
    ['R', 1000],
    ['U', 2500],
    ["U'", 2800],
  ]
  const { clip, log } = fabricated(
    turns,
    [
      ['R', 1100],
      ['U', 1300],
      ["U'", 1400],
      { type: 'gap', atMs: 1500 },
      { type: 'recovery', atMs: 1800, state: reference('') },
    ],
    { verified: false },
  )
  assert.equal(score(log, clip).spans[0].stateRight, true)
  const result = timing(log, clip)
  assert.deepEqual(statuses(result), ['on-time', 'early', 'early'])
  assert.deepEqual(result.extra, [])
  assert.equal(result.first, result.moves[1])
  assert.equal(result.ambiguous, true)
})

test('early cancelling pairs cannot reuse a turn across a right recovery', () => {
  const { clip, log } = fabricated(
    [
      ['U', 2500],
      ["U'", 2800],
      ['U', 3100],
    ],
    [
      ['U', 1100],
      ["U'", 1200],
      ['U', 1300],
      { type: 'gap', atMs: 1500 },
      { type: 'recovery', atMs: 1800, state: reference("U'") },
    ],
    { verified: false },
  )
  assert.equal(score(log, clip).spans[0].stateRight, true)
  const result = timing(log, clip)
  const early = result.moves.filter((move) => move.status === 'early')
  assert.equal(reference(early.map((move) => move.expected).join(' ')), reference(''))
  assert.equal(early.length, 2)
  assert.equal(result.extra.length, 1)
  assert.equal(statuses(result).filter((status) => status === 'omitted').length, 1)
})

test('early cancelling turns can swap opposite layers across a right recovery', () => {
  const { clip, log } = fabricated(
    [
      ['U', 2500],
      ['D', 2500],
      ["U'", 2800],
      ["D'", 2800],
    ],
    [
      ['D', 1100],
      ['U', 1200],
      ["U'", 1300],
      ["D'", 1400],
      { type: 'gap', atMs: 1500 },
      { type: 'recovery', atMs: 1800, state: reference('') },
    ],
    { verified: false },
  )
  assert.equal(score(log, clip).spans[0].stateRight, true)
  const result = timing(log, clip)
  assert.deepEqual(statuses(result), Array(4).fill('early'))
  assert.deepEqual(
    result.moves.map((move) => move.atMs),
    [1200, 1100, 1300, 1400],
  )
  assert.deepEqual(result.extra, [])
  assert.equal(result.ambiguous, true)
})

test('opposite layers swap only when both tokens match', () => {
  const turns = [
    ['F', 1000],
    ['D', 1500],
    ['U', 2000],
  ]
  // The second time is late for F, so only the swap rule can decide it.
  for (const [atMs, status] of [
    [1100, 'on-time'],
    [1200, 'late'],
  ]) {
    const { clip, log } = fabricated(turns, [
      ['U', 700],
      ['F', atMs],
    ])
    const result = timing(log, clip)
    assert.deepEqual(statuses(result), [status, 'omitted', 'omitted'])
    assert.deepEqual(result.extra, [{ atMs: 700, move: 'U' }])
  }
})

test('the longer cases keep the key in Node, and only they may pass the usual caps', () => {
  for (const [id, turns, regrips, covers] of [
    ['ten-30', 10, 2, 0],
    ['ten-60', 10, 2, 0],
    ['long-clean-30', 57, 2, 0],
    ['long-cover-30', 46, 1, 3],
  ]) {
    const { clip, input, maxFrames, timeoutMs } = chromeCase(id)
    const { initialState, colors, width, height, fps, times, endMs } = clip
    const startMs = -times[0]
    assert.deepEqual(input, {
      useCoordinator: true,
      width,
      height,
      fps,
      times: times.map((ms) => ms + startMs),
      options: { initialState, colors, startMs, endMs: endMs + startMs, source: 'automatic' },
    })
    assert.equal(clip.truth.length, turns)
    assert.equal(clip.rotations, regrips)
    assert.equal(clip.covers.length, covers)
    assert.equal(clip.finalState, reference(''))
    const long = id.startsWith('long')
    assert.equal(times.length > 450, long)
    assert.ok(times.length <= maxFrames)
    assert.equal(maxFrames, long ? 1200 : 450)
    assert.equal(timeoutMs, long ? 900000 : 180000 * (fps / 30))
  }
  // Every other case keeps 450 frames and 180 s, or 360 s for a 60 fps ending.
  const names = ['warmup', 'visible', 'covered', 'late', 'undo', 'desk', 'lookback', 'lookback-grip']
  for (const id of [...cases.keys(), ...names.flatMap((name) => [name + '-30', name + '-60'])]) {
    const { clip, sequence, maxFrames, timeoutMs } = chromeCase(String(id))
    const slower = /-60$/.test(id) && id !== 'warmup-60'
    assert.equal(sequence, null)
    assert.equal(maxFrames, 450)
    assert.ok(clip.times.length <= maxFrames)
    assert.equal(timeoutMs, slower ? 360000 : 180000, String(id))
  }
  for (const id of ['long-clean-60', 'ten-45', 'toString']) assert.throws(() => chromeCase(id), /Expected/)
})

function longer(id) {
  const { clip } = chromeCase(id)
  const elapsedMs = Math.round(clip.endMs)
  const events = [
    ...clip.truth.map(({ move, to }) => ({ type: 'move', move, atMs: Math.round(to) })),
    { type: 'finish', verified: true, atMs: elapsedMs },
  ]
  const run = { decoded: clip.times.length, lastMs: clip.times.at(-1) - clip.times[0] }
  return { clip, events, run, log: { initialState: clip.initialState, elapsedMs, events } }
}

test('a longer sequence separates an exact read, an honest gap and each explicit failure', () => {
  const { clip, events, run, log } = longer('ten-30')
  const exact = scoreSequence(log, clip, run)
  assert.equal(exact.outcome, 'exact')
  assert.deepEqual(exact.failures, [])
  assert.deepEqual(exact.timing, { matched: 10, medianMs: 0, worstMs: 0 })
  assert.equal(exact.gapMs, 0)
  const failures = (changes) => scoreSequence(log, clip, { ...run, ...changes }).failures
  assert.deepEqual(failures({ decoded: run.decoded - 1 }), ['missing frames'])
  assert.deepEqual(failures({ lastMs: run.lastMs - 33 }), ['missing final frame'])
  assert.deepEqual(failures({ lastMs: undefined }), ['missing final frame'])
  assert.deepEqual(failures({ interruption: 'timeout' }), ['timeout'])
  const slow = { ...log, elapsedMs: log.elapsedMs + 5 }
  assert.deepEqual(scoreSequence(slow, clip, run).failures, ['wrong clock'])
  for (const [none, reason] of [
    [{ pending: true, timedOut: true }, 'timeout'],
    [{ pending: true }, 'no result'],
    [{ error: 'x' }, 'error'],
  ])
    assert.deepEqual(scoreSequence(null, clip, none), { outcome: 'failed', failures: [reason] })

  // Every turn right, but the log itself does not vouch for them.
  events.at(-1).verified = false
  const unsure = scoreSequence(log, clip, run)
  assert.equal(unsure.exact, true)
  assert.equal(unsure.outcome, 'unresolved')
  assert.deepEqual(unsure.failures, [])
  events.at(-1).verified = true

  // An offset inside the tolerance is reported. Beyond it the event is wrong.
  events[4].atMs += 40
  const late = scoreSequence(log, clip, run)
  assert.equal(late.outcome, 'exact')
  assert.equal(late.timing.worstMs, 40)
  events[4].atMs += 60
  const stray = scoreSequence(log, clip, run)
  assert.ok(stray.failures.includes('wrong confirmation'))
  assert.equal(stray.unmatched[0].nearestMs, 100)
  events[4].atMs -= 100

  // One invented turn just before a real one of the same name. The order
  // alone cannot tell which of the two is wrong, but it is still one error.
  events.splice(4, 0, { ...events[4], atMs: events[3].atMs })
  const twice = scoreSequence(log, clip, run)
  assert.equal(twice.ordered.wrong, 1)
  assert.equal(twice.unmatched.length, 1)
  assert.equal(twice.wrongConfirmations, 1)
  events.splice(4, 1)
  // Two events for one turn, both within its time. The earlier one takes the
  // turn on the clock but is out of order. That is still one wrong event.
  const { clip: long, events: solve, run: whole, log: solved } = longer('long-clean-30')
  const real = solve.findIndex((e) => e.move === 'U' && e.atMs === 22446)
  solve.splice(real - 1, 0, { type: 'move', move: 'U', atMs: 22050 })
  assert.ok(solve[real].atMs > 22050 && solve[real].atMs < 22446)
  const early = scoreSequence(solved, long, whole)
  assert.ok(early.failures.includes('wrong confirmation'))
  assert.equal(early.wrongConfirmations, 1)

  const [omitted] = events.splice(9, 1)
  const silent = scoreSequence(log, clip, run)
  assert.equal(silent.silentOmissions, 1)
  assert.ok(silent.failures.includes('silent omission'))
  const gap = { type: 'gap', atMs: events[8].atMs, lastConfirmedIndex: 9, reason: 'Lost' }
  events.splice(9, 0, gap)
  assert.deepEqual(scoreSequence(log, clip, run).failures, ['verified with a gap'])
  events.at(-1).verified = false
  const open = scoreSequence(log, clip, run)
  assert.equal(open.outcome, 'unresolved')
  assert.equal(open.gapMs, log.elapsedMs - gap.atMs)
  events.splice(9, 0, { ...omitted, move: 'L' })
  assert.ok(scoreSequence(log, clip, run).failures.includes('wrong confirmation'))
})

test('an event just before its turn ends is saved with a plain zero', () => {
  const { clip, events, run, log } = longer('ten-30')
  const { truth } = clip
  for (const [i, t] of truth.entries()) events[i].atMs = t.to - 0.25
  const zeros = truth.map(() => 0)
  // Strict equality tells -0 from 0, and JSON keeps only 0.
  assert.deepStrictEqual(scorer.score(log, clip).offsets, zeros)
  assert.deepStrictEqual(scorer.scoreSequence(log, clip, run).offsets, zeros)
  // A repeated event has no turn left to match, but still names the nearest one.
  events.splice(5, 0, { ...events[4] })
  const [repeated] = scorer.scoreSequence(log, clip, run).unmatched
  assert.equal(repeated.atMs, events[4].atMs)
  assert.deepStrictEqual(repeated.nearestMs, 0)
})

test('a twin swap cannot restore an unmatched confirmation under a cover', () => {
  const initialState = reference("U' R'")
  const truth = [
    { move: 'R', from: 100, to: 180 },
    { move: 'U', from: 200, to: 280 },
  ]
  const clip = {
    initialState,
    truth,
    covers: [{ from: 290, to: 900 }],
    fps: 30,
    startMs: 0,
    endMs: 1000,
    seconds: 1,
    times: [0, 1000],
  }
  const log = {
    initialState,
    elapsedMs: 1000,
    events: [
      { type: 'move', move: 'U', atMs: 160 },
      { type: 'move', move: 'R', atMs: 180 },
      { type: 'move', move: 'U', atMs: 300 },
      { type: 'finish', verified: false, atMs: 1000 },
    ],
  }
  const result = scoreSequence(log, clip, { decoded: 2, lastMs: 1000 })
  assert.equal(result.underCover, 1)
  assert.deepEqual(result.unmatched, [{ move: 'U', atMs: 300, nearestMs: 20 }])
  assert.equal(result.wrongConfirmations, 2)
})

test('a turn left out before a gap is a silent omission and not a wrong confirmation too', () => {
  const { clip, events, run, log } = longer('long-cover-30')
  const seen = clip.truth.filter((t) => t.to < clip.covers[0].from).length
  const gap = { type: 'gap', atMs: events[seen - 1].atMs, reason: 'Lost' }
  const finish = { ...events.at(-1), verified: false }
  for (let count = 1; count <= 4; count++)
    for (let first = 0; first + count < seen; first++) {
      const kept = events.slice(0, seen)
      kept.splice(first, count)
      log.events = [...kept, gap, finish]
      const result = scoreSequence(log, clip, run)
      const { unmatched, silentOmissions, wrongConfirmations, failures } = result
      const found = { unmatched, silentOmissions, wrongConfirmations, failures }
      const wanted = { unmatched: [], silentOmissions: count, wrongConfirmations: 0 }
      assert.deepEqual(found, { ...wanted, failures: ['silent omission'] }, `${count} from ${first}`)
    }
  // A turn that was logged in the wrong place is still a wrong confirmation.
  const kept = events.slice(0, seen)
  kept.splice(0, 3)
  kept.splice(1, 0, { type: 'move', move: 'B2', atMs: kept[0].atMs })
  log.events = [...kept, gap, finish]
  const mixed = scoreSequence(log, clip, run)
  assert.equal(mixed.silentOmissions, 3)
  assert.equal(mixed.wrongConfirmations, 1)
})

test('covers in a long solve need their own gaps, and losing the rest of it is unresolved', () => {
  const { clip, events, run, log } = longer('long-cover-30')
  const { truth, covers } = clip
  const hidden = (t) => covers.find((c) => t.from >= c.from && t.to <= c.to)
  const finish = { ...events.at(-1), verified: false }
  const seen = truth
    .filter((t) => !hidden(t))
    .map(({ move, to }) => ({ type: 'move', move, atMs: Math.round(to) }))
  const stateAfter = (ms) =>
    reference(
      truth
        .filter((t) => t.to > ms)
        .map(({ move }) => (move.endsWith('2') ? move : move.endsWith("'") ? move[0] : move + "'"))
        .reverse()
        .join(' '),
    )
  const breaks = covers.flatMap(({ from, to }) => [
    { type: 'gap', atMs: Math.floor(from), reason: 'Lost' },
    { type: 'recovery', atMs: Math.ceil(to), state: stateAfter(to), pose: 'URFDLB' },
  ])
  log.events = [...seen, ...breaks].sort((a, b) => a.atMs - b.atMs).concat(finish)
  const good = scoreSequence(log, clip, run)
  assert.equal(good.outcome, 'cover pass')
  assert.equal(good.spans.length, 3)

  // Resume from the stickers as they were before the hidden turn.
  const resumed = log.events.find((e) => e.type === 'recovery')
  const { state } = resumed
  resumed.state = stateAfter(covers[0].from)
  assert.notEqual(resumed.state, state)
  const misread = scoreSequence(log, clip, run)
  assert.equal(misread.outcome, 'failed')
  assert.ok(misread.failures.includes('wrong state'))
  resumed.state = state

  // Stop at the first cover and never resume.
  const at = log.events.findIndex((e) => e.type === 'gap')
  log.events = [...log.events.slice(0, at + 1), finish]
  const lost = scoreSequence(log, clip, run)
  assert.equal(lost.outcome, 'unresolved')
  assert.equal(lost.ordered.right, at)
  // Leaving out the cover altogether claims what no camera saw.
  log.events = [...truth.map(({ move, to }) => ({ type: 'move', move, atMs: Math.round(to) })), finish]
  const blind = scoreSequence(log, clip, run)
  assert.ok(blind.failures.includes('cover without a gap'))
  assert.equal(blind.wrongConfirmations, 2)
  // Two hidden turns and a separate one logged long before it happened.
  assert.equal(log.events[0].move, 'F2')
  log.events[0].atMs = 0
  const mixed = scoreSequence(log, clip, run)
  assert.equal(mixed.outcome, 'failed')
  assert.equal(mixed.underCover, 2)
  assert.equal(mixed.unmatched.length, 1)
  assert.equal(mixed.wrongConfirmations, 3)
})

test('a system clock step cannot change which results beat the time limit', async (t) => {
  const limit = 2500
  const { log, run } = longer('ten-30')
  log.events.unshift({ type: 'pose', pose: 'URFDLB', atMs: 0 })
  for (const [name, finishMs, stepMs] of [
    ['accepts an early result when the clock jumps forward', 2400, 500],
    ['rejects a late result when the clock jumps back', 2600, -500],
    ['accepts a result right at the limit', 2500, 0],
    ['rejects a result just after the limit', 2501, 0],
  ]) {
    await t.test(name, async (t) => {
      const previousExitCode = process.exitCode
      const argv = process.argv
      process.argv = [process.execPath, 'chrome.mjs', 'ten-30']
      const override = process.env.BENCH_LIMIT_MS
      process.env.BENCH_LIMIT_MS = String(limit)
      const output = t.mock.method(console, 'log', () => {})
      let wall = 10000
      t.mock.method(Date, 'now', () => wall)
      // The page and the driver count from different origins, as in Chrome.
      const [driver, browser] = [70, 9000]
      let origin = driver
      let elapsed = 0
      t.mock.method(performance, 'now', () => origin + elapsed)
      const setTimer = setTimeout
      let expire
      t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
        if (delay !== limit) return setTimer(callback, delay, ...args)
        expire = callback
      })
      // The real page and driver exchange requests without a socket or browser.
      const host = '127.0.0.1:12345'
      const server = new EventEmitter()
      server.listen = () => queueMicrotask(() => server.emit('listening'))
      server.address = () => ({ port: 12345 })
      server.close = server.closeAllConnections = () => {}
      let request
      t.mock.method(http, 'createServer', (handler) => {
        request = handler
        return server
      })
      const get = (url, end) => {
        origin = driver
        request({ method: 'GET', headers: { host }, url }, { writeHead: () => ({ end }), end })
        origin = browser
      }
      t.mock.method(globalThis, 'fetch', async (url) => {
        // The limit falls after the page has its result, but before /ready.
        if (url === '/ready') expire()
        let body
        get(url, (data) => (body = data))
        elapsed = finishMs
        return { ok: true, json: async () => JSON.parse(body) }
      })
      globalThis.document = {}
      t.mock.method(childProcess, 'spawn', () => {
        const child = new EventEmitter()
        child.stdout = new PassThrough()
        child.stderr = new PassThrough()
        child.kill = () => child.emit('close', null)
        get('/wait', () => {
          // Node cannot load the app by its URL. Swap that error for a perfect log.
          const { error, ...stamp } = JSON.parse(decodeURIComponent(document.title))
          assert.match(error, /analysis\.js/)
          const title = encodeURIComponent(JSON.stringify({ ...run, log, ...stamp }))
          child.stdout.write(`<title>${title}</title>`)
          child.emit('close', 0)
        })
        wall += finishMs + stepMs
        import(`../bench/chrome-page.js?finish=${finishMs}`)
        return child
      })
      syncBuiltinESMExports()
      try {
        await import(`../bench/chrome.mjs?finish=${finishMs}`)
        const expectedFailures = finishMs > limit ? ['timeout'] : []
        const shown = JSON.parse(output.mock.calls[0].arguments[0])
        assert.deepEqual(shown.score.failures, expectedFailures)
        assert.equal(shown.expired, true)
        assert.equal(process.exitCode, expectedFailures.length)
      } finally {
        t.mock.restoreAll()
        syncBuiltinESMExports()
        delete globalThis.document
        process.argv = argv
        process.exitCode = previousExitCode
        if (override === undefined) delete process.env.BENCH_LIMIT_MS
        else process.env.BENCH_LIMIT_MS = override
      }
    })
  }
})

// A stand-in replaces Chrome, so this needs no browser. It never closes.
test('the driver stops a Chrome that stalls or will not close, and keeps a finished page', async (t) => {
  const driver = fileURLToPath(new URL('../bench/chrome.mjs', import.meta.url))
  const standIn = fileURLToPath(new URL('fixtures/stand-in-chrome.mjs', import.meta.url))
  const temporary = scratch(t)
  const drive = async (id, mode, limit = '2500') => {
    const env = {
      ...process.env,
      CHROME: standIn,
      STAND_IN: mode,
      STAND_IN_CASE: id,
      BENCH_LIMIT_MS: limit,
      TMPDIR: temporary,
    }
    const child = spawn(process.execPath, [driver, id], { env, timeout: 12000 })
    let out = ''
    let err = ''
    child.stdout.on('data', (data) => (out += data))
    child.stderr.on('data', (data) => (err += data))
    const code = await new Promise((resolve) => child.on('close', resolve))
    return { code, err, shown: out && JSON.parse(out) }
  }
  const [stalled, oldStalled, late, oldLate] = await Promise.all([
    drive('ten-30', 'stall'),
    drive('undo-30', 'stall'),
    drive('ten-30', 'late'),
    drive('undo-30', 'late'),
  ])
  assert.equal(stalled.code, 1, stalled.err)
  assert.deepEqual(stalled.shown.score, { outcome: 'failed', failures: ['timeout'] })
  assert.equal(oldStalled.code, 1)
  assert.match(oldStalled.err, /Timed out after 2500 ms/)
  // The page was complete in time. Only the closing hung.
  assert.equal(late.code, 0, late.err)
  assert.equal(late.shown.score.outcome, 'exact')
  assert.equal(late.shown.chromeExit, null)
  assert.equal(late.shown.expired, false)
  // The older cases have always required a clean exit as well.
  assert.equal(oldLate.code, 1)
  assert.match(oldLate.err, /Chrome did not close cleanly/)

  // A page with its final result counts, even if the limit beat its last request.
  const [unready, oldUnready, partial, oldPartial, overtime, oldOvertime] = await Promise.all([
    drive('ten-30', 'unready'),
    drive('undo-30', 'unready'),
    drive('ten-30', 'partial'),
    drive('undo-30', 'partial'),
    drive('ten-30', 'overtime'),
    drive('undo-30', 'overtime'),
  ])
  assert.equal(unready.code, 0, unready.err)
  assert.equal(unready.shown.score.outcome, 'exact')
  assert.equal(unready.shown.expired, true)
  assert.equal(oldUnready.code, 0, oldUnready.err)
  assert.equal(oldUnready.shown.expired, true)
  // One that was still working at the limit does not, however good its result.
  assert.equal(overtime.code, 1)
  assert.deepEqual(overtime.shown.score.failures, ['timeout'])
  assert.equal(overtime.shown.expired, true)
  assert.equal(oldOvertime.code, 1)
  assert.match(oldOvertime.err, /Timed out after 2500 ms/)
  // Progress is not a result.
  assert.equal(partial.code, 1)
  assert.deepEqual(partial.shown.score, { outcome: 'failed', failures: ['timeout'] })
  assert.equal(oldPartial.code, 1)
  assert.match(oldPartial.err, /Timed out after 2500 ms/)

  // Zero is a limit. Anything that is not a limit stops the run at once.
  const zero = await drive('undo-30', 'stall', '0')
  assert.equal(zero.code, 1)
  assert.match(zero.err, /Timed out after 0 ms/)
  for (const limit of ['2s', '-1', 'Infinity', ' ']) {
    const refused = await drive('undo-30', 'stall', limit)
    assert.equal(refused.code, 1)
    assert.match(refused.err, /BENCH_LIMIT_MS must be/)
  }
  assert.deepEqual(readdirSync(temporary), [])
})
