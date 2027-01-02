import assert from 'node:assert/strict'
import test from 'node:test'
import { decode } from '../bench/search.mjs'
import { SOLVED } from '../src/cube.js'
import { Decoder } from '../src/offline/decoder/decoder.js'
import { readPace, readProfile, searchPace, searchProfile } from '../src/offline/decoder/profile.js'
import { trace } from '../src/offline/decoder/trace.js'
import { restingCamera } from '../src/offline/decoder/resting.js'
import { DEFAULT } from '../src/vision/colors.js'
import { renderFree } from './fixtures/free-fixture.js'
import { detectedFrame } from './fixtures/frame.js'

test('benchmark unseen totals include every held picture in both directions', () => {
  const { data, width, height } = detectedFrame(renderFree(SOLVED))
  const blank = new Uint8ClampedArray(data.length).fill(120)
  const frames = [-20, 0, 40, 80, 120, 160, 180].map((pts, index) => ({
    pts,
    index,
    width,
    height,
    data: pts >= 40 && pts <= 120 ? blank : data,
  }))
  const options = { states: 7, cameras: 4, keep: 1, rounds: 1, regrips: 0 }
  const { directions } = decode(
    { frames, initialState: SOLVED, colors: DEFAULT, endMs: 160 },
    options,
    () => {},
  )
  for (const direction of directions) {
    assert.equal(direction.heldFrames, 3, direction.name)
    assert.equal(direction.unseen, 3, direction.name)
  }
})

test('phase totals publish only completed steps and drop stale or malformed worker snapshots', () => {
  let now = 0
  const sample = searchProfile(() => now++)
  const before = sample.snapshot()
  for (const [n, k, r] of [
    [12, 3, 5],
    [7, 2, 6],
  ]) {
    sample('fit')
    sample('prepare')
    sample('expand')
    sample('score', n, k)
    sample('prune')
    sample('done', r)
  }
  const callback = sample.media(() => {
    now += 100
  })
  callback()
  callback()
  const totals = sample.snapshot(3)
  assert.deepEqual(totals, {
    steps: 2,
    held: 1,
    mediaWaitMs: 2,
    candidates: 19,
    cameras: 5,
    retained: 11,
    comparisons: 50,
    fitMs: 2,
    prepareMs: 2,
    expandMs: 2,
    scoreMs: 2,
    pruneMs: 2,
  })
  sample('fit')
  sample('prepare')
  sample('expand')
  sample('score', 999, 100)
  assert.deepEqual(sample.snapshot(3), totals)
  assert.deepEqual(readProfile({ ...totals, frame: 'private' }), totals)
  for (const bad of [
    before,
    null,
    { scoreMs: Infinity },
    { ...totals, retained: 22 },
    { ...totals, fitMs: NaN },
    { ...totals, cameras: -1 },
    { ...totals, steps: 3.5 },
  ])
    assert.equal(readProfile(bad, totals), totals)
})

test('the pace of a search splits its clip into tenths and copies only known numbers', () => {
  let now = 0
  const pace = searchPace(() => now)
  for (const [ms, covered, kept] of [
    [5, 0, 10],
    [7, 0.05, 21],
    [100, 0.15, null],
    [3, 0.31, 40],
    [2, 1, 6],
    [2, 1, 8],
  ]) {
    now += ms
    pace.add(covered, kept)
  }
  const whole = pace.snapshot()
  assert.deepEqual(whole, {
    ms: [12, 100, 0, 3, 0, 0, 0, 0, 0, 4],
    frames: [2, 1, 0, 1, 0, 0, 0, 0, 0, 2],
    held: [0, 1, 0, 0, 0, 0, 0, 0, 0, 0],
    kept: [16, 0, 0, 40, 0, 0, 0, 0, 0, 7],
  })
  assert.deepEqual(readPace({ ...whole, path: 'private' }), whole)
  for (const bad of [
    null,
    {},
    { ...whole, ms: 'private' },
    { ...whole, ms: [1] },
    { ...whole, held: whole.held.map(() => -1) },
    { ...whole, kept: whole.kept.map(() => 0.5) },
    Object.fromEntries(Object.keys(whole).map((k) => [k, Array(11).fill(0)])),
    // More pictures held than read, no picture at all, and fewer than before.
    { ...whole, held: whole.frames.map((n) => n + 1) },
    { ms: [], frames: [], held: [], kept: [] },
    { ...whole, frames: whole.frames.map(() => 0), held: whole.frames.map(() => 0) },
    { ms: [12], frames: [2], held: [0], kept: [16] },
  ])
    assert.equal(readPace(bad, whole), whole)
  assert.equal(readPace({ ms: [], frames: [], held: [], kept: [] }), undefined)
  // The same total again is no loss: the last report may repeat the one before.
  assert.deepEqual(readPace({ ...whole }, whole), whole)
  const more = { ...whole, frames: whole.frames.with(-1, 3) }
  assert.deepEqual(readPace(more, whole), more)
})

test('the pace counts a picture whose place in the clip is not a number from 0 to 1', () => {
  const pace = searchPace(() => 0)
  for (const covered of [NaN, -Infinity, -0.5, undefined, 1.5, Infinity]) pace.add(covered, 3)
  const whole = pace.snapshot()
  assert.deepEqual(whole.frames, [4, 0, 0, 0, 0, 0, 0, 0, 0, 2])
  assert.deepEqual(readPace(whole), whole)
})

test('comparison totals count real evidence calls and a held cover never reuses the previous step', () => {
  const first = detectedFrame(renderFree(SOLVED))
  const camera = restingCamera(first, SOLVED, DEFAULT)
  const blank = { ...first, data: new Uint8ClampedArray(first.data.length).fill(120) }
  function run(enabled) {
    const decoder = new Decoder({
      initialState: SOLVED,
      colors: DEFAULT,
      options: { states: 7, cameras: 4, keep: 1, rounds: 1, regrips: 0 },
    })
    decoder.learn(first, camera)
    decoder.begin(0)
    const { search } = decoder
    let calls = 0
    const rows = []
    if (enabled) {
      const sample = searchProfile()
      search.measurePhase = (name, count, cameras) => {
        if (name === 'score') rows.push([count, cameras])
        sample(name, count, cameras)
      }
      // One read scores a state at every measured camera.
      const { evidence } = search
      const read = evidence.read.bind(evidence)
      evidence.read = (state) => {
        calls += evidence.count
        return read(state)
      }
      for (const t of [20, 40, 60, 80]) decoder.step(first, t)
      const totals = sample.snapshot()
      assert.equal(totals.steps, 4)
      assert.equal(totals.comparisons, calls)
      assert.equal(
        calls,
        rows.reduce((sum, [n, k]) => sum + n * k, 0),
      )
      assert.equal(
        totals.candidates,
        rows.reduce((sum, [n]) => sum + n, 0),
      )
      assert.ok(totals.candidates > totals.retained)
      decoder.step(blank, 120)
      assert.deepEqual(sample.snapshot(5), { ...totals, held: 1 })
    } else {
      assert.equal(search.measurePhase, undefined)
      for (const t of [20, 40, 60, 80]) decoder.step(first, t)
      decoder.step(blank, 120)
    }
    return trace(search)
  }
  assert.deepEqual(run(true), run(false))
})
