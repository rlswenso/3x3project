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
import { runCase, snapshot, summary } from '../bench/pilot.mjs'
import { chromeCase } from '../bench/chrome-input.mjs'
import * as scorer from '../bench/score.mjs'
import { reference } from '../operator/scan.mjs'
import { defaults } from '../src/offline/decoder/search.js'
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
