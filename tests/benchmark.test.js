import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { cases, settings } from '../bench/cases.mjs'
import { runCase, snapshot, summary } from '../bench/pilot.mjs'
import { chromeCase } from '../bench/chrome-input.mjs'
import { score, scoreEnding } from '../bench/score.mjs'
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
