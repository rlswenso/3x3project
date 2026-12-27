import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { cases, settings } from '../bench/cases.mjs'
import { runCase, snapshot, summary } from '../bench/pilot.mjs'
import { score } from '../bench/score.mjs'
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
