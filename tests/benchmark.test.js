import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { cases, settings } from '../bench/cases.mjs'
import { runCase, snapshot, summary } from '../bench/pilot.mjs'
import { chromeCase } from '../bench/chrome-input.mjs'
import { score, scoreEnding, timing } from '../bench/score.mjs'
import { reference } from '../operator/scan.mjs'
import { defaults } from '../src/offline/decoder/search.js'
import { solveClip } from './fixtures/solve-clip.js'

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
