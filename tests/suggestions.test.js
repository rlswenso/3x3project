import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { detect } from '../src/vision/detect.js'
import { GAP_SAMPLE_MS, GapSearch } from '../src/offline/suggestions.js'
import { renderFree } from './fixtures/free-fixture.js'

const mixed = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const search = () => new GapSearch(mixed, 40, classifier(DEFAULT))

function grids(state, labels, rotation = 0) {
  return [...labels].map((label) => {
    const start = FACES.indexOf(label) * 9
    let rgb = [...state.slice(start, start + 9)].map((c) => DEFAULT[FACES.indexOf(c)])
    for (let r = 0; r < rotation; r++) rgb = [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => rgb[i])
    return { rgb, observed: Array(9).fill(true) }
  })
}

function sample(s, state, start, labels = 'UFR') {
  for (let n = 0; n < 6; n++) s.observe(grids(state, labels, n % 4), start + 33 * n)
}

test('a gap can yield untimed review groups from later pictures without changing the start', () => {
  const s = search()
  const moves = ['R', "U'", 'F2']
  let state = mixed
  for (const [i, move] of moves.entries()) {
    state = turn(state, move)
    for (let n = 0; n < 8; n++) {
      const data = renderFree(state, { yaw: 34, pitch: 25, roll: n - 4, size: 128, seed: n + 1, noise: 3 })
      s.observe(detect(data, 640, 360), 400 + i * 500 + n * 33)
    }
  }
  const groups = s.finish()
  assert.equal(s.initial, mixed)
  assert.deepEqual(
    groups.flatMap((g) => g.moves),
    moves,
  )
  assert.ok(groups.every((g) => g.from >= 40 && g.to > g.from && !('atMs' in g)))
})

test('a single visible side, isolated reads and unobserved colors cannot establish a path', () => {
  const after = turn(mixed, 'R')
  const s = search()
  sample(s, after, 300, 'F')
  s.observe(grids(after, 'UFR'), 500)
  for (let n = 0; n < 6; n++) {
    const faces = grids(after, 'UFR')
    for (const f of faces) f.observed.fill(false, 0, 4)
    s.observe(faces, 600 + n * 33)
  }
  assert.deepEqual(s.finish(), [])
})

test('no suggestions for a regrip, same-state return, stale view, or tied order of commuting turns', () => {
  for (const state of [mixed, turn(turn(mixed, 'U'), "U'"), turn(turn(mixed, 'L'), 'R')]) {
    const s = search()
    sample(s, state, 350)
    assert.deepEqual(s.finish(), [])
  }
  const stale = search()
  sample(stale, turn(mixed, 'R'), 2000)
  assert.deepEqual(stale.finish(), [])
})

test('an observed prefix survives an unrelated view beyond the allowed interval', () => {
  const s = search()
  const state = turn(mixed, "F'")
  sample(s, state, 320)
  sample(s, turn(state, 'R'), 3000)
  assert.deepEqual(
    s.finish().flatMap((g) => g.moves),
    ["F'"],
  )
})

test('all repeated evidence confined to one alternating set of frames is withheld', () => {
  const s = search()
  for (let n = 0; n < 8; n++) s.observe(n % 2 ? grids(turn(mixed, 'U'), 'UFR') : [], 300 + n * 33)
  assert.deepEqual(s.finish(), [])
})

test('a short repeated view at 60 fps can anchor both samplings without extending the time limit', () => {
  const first = turn(mixed, 'D')
  const second = turn(first, 'B2')
  function replay(spacing, duration) {
    const s = search()
    let last = -Infinity
    for (let n = 0; n <= 130; n++) {
      const at = 100 + Math.round((n * 1000) / 60)
      if (at - last < spacing) continue
      last = at
      let state
      if (n < 10) state = mixed
      if (n >= 66 && n < 66 + duration) state = first
      if (n >= 120) state = second
      s.observe(state ? grids(state, 'UFR') : [], at)
    }
    const moves = s.finish().flatMap((g) => g.moves)
    return { moves, stats: s.stats }
  }

  // Three frames span 33 ms. Dropping every other frame before the
  // alternate sample leaves that reader with just one sighting.
  const coarse = replay(24, 3)
  assert.deepEqual(coarse.moves, [])
  assert.equal(coarse.stats.sparse.stop, 'Views too far apart')
  const dense = replay(GAP_SAMPLE_MS, 3)
  assert.deepEqual(dense.moves, ['D', 'B2'])
  assert.equal(dense.stats.sparse.stop, 'End of repeated views')

  // Two frames span less than 24 ms. No reader may rely on them.
  const brief = replay(GAP_SAMPLE_MS, 2)
  assert.deepEqual(brief.moves, [])
  assert.equal(brief.stats.full.stop, 'Views too far apart')
})

test('duplicate, early and nonmonotone timestamps cannot change the alternate sample', () => {
  const s = search()
  const faces = grids(turn(mixed, 'U'), 'UFR')
  for (const at of [NaN, Infinity, -Infinity, 0, 35]) s.observe(faces, at)
  for (let n = 0; n < 8; n++) {
    const at = 300 + n * 17
    s.observe(n % 2 ? faces : [], at)
    s.observe(faces, at)
    s.observe(faces, at - 1)
  }
  assert.equal(s.frames, 8)
  assert.deepEqual(s.finish(), [])
  assert.equal(s.stats.full.views, 3)
  assert.equal(s.stats.sparse.views, 0)
})

test('an intervening opposite center breaks two isolated sightings even in the sparse sample', () => {
  const transient = "B2 L F2 U R'".split(' ').reduce(turn, mixed)
  for (const action of [null, "U'"]) {
    const s = search()
    sample(s, mixed, 120, 'FL')
    s.observe(grids(transient, 'R'), 340)
    s.observe(grids(mixed, 'FL'), 373)
    s.observe(grids(transient, 'R'), 406)
    sample(s, action ? turn(mixed, action) : mixed, 710)
    assert.deepEqual(
      s.finish().flatMap((step) => step.moves),
      action ? [action] : [],
    )
    for (const stats of [s.stats.full, s.stats.sparse]) {
      assert.equal(stats.stop, 'End of repeated views')
      assert.equal(stats.matchedViews, stats.views)
    }
  }
})

test('simultaneous opposite centers and duplicate grids cannot supply a second face', () => {
  for (const labels of ['FRL', 'FRR']) {
    const s = search()
    sample(s, turn(mixed, 'U'), 350, labels)
    assert.deepEqual(s.finish(), [])
    assert.equal(s.stats.full.views, 1)
    assert.equal(s.stats.pairedFrames, 0)
  }
})

test('a shorter route cannot win when a retained extra turn changes the prefix', () => {
  // Regression from paired seed 40817. The visible strips have identical
  // colors before and after U2, even with perfect reads of both faces.
  const state = "U B2 U B L' F D' U R2 B L' U2 D F2 F D2 F2 L2".split(' ').reduce(turn, SOLVED)
  const after = turn(state, 'U2')
  assert.notEqual(after, state)
  assert.deepEqual(grids(state, 'FD'), grids(after, 'FD'))
  assert.deepEqual(grids(turn(state, "D'"), 'DB'), grids(turn(after, "D'"), 'DB'))
  const s = new GapSearch(state, 0, classifier(DEFAULT))
  sample(s, after, 350, 'FD')
  sample(s, turn(after, "D'"), 700, 'DB')
  assert.deepEqual(s.finish(), [])
  assert.equal(s.stats.full.matchedViews, 4)
  assert.equal(s.stats.pairedFrames, 12)
  assert.equal(s.stats.completePairFrames, 12)
})

test('incompatible repeated evidence stops search with a reason, keeping later counts separate', () => {
  const s = search()
  sample(s, mixed, 100, 'FL')
  sample(s, "B2 L F2 U R'".split(' ').reduce(turn, mixed), 350)
  sample(s, turn(mixed, 'R'), 720)
  assert.deepEqual(s.finish(), [])
  assert.equal(s.stats.full.stop, 'No compatible path')
  assert.equal(s.stats.full.lastMatchedMs, 100)
  assert.equal(s.stats.full.lastAttemptMs, 350)
  assert.ok(s.stats.full.views > s.stats.full.matchedViews)
})

test('a repeated release view can only filter paths already compatible with a recent in-time view', () => {
  const state = turn(mixed, 'R')
  function automatic(before, after, end = 500) {
    const s = new GapSearch(mixed, 40, classifier(DEFAULT), end)
    if (before) sample(s, before, 300, 'F')
    if (after) sample(s, after, end + 10, 'UFR')
    return { steps: s.finish(), stats: s.stats }
  }
  assert.deepEqual(automatic(state, null).steps, [])
  const result = automatic(state, state)
  assert.deepEqual(result.steps, [{ from: 40, to: 300, moves: ['R'] }])
  assert.equal(result.stats.releaseFrames, 6)
  assert.equal(result.stats.full.releaseViews, 3)
  assert.equal(result.stats.sparse.releaseViews, 3)
  assert.deepEqual(automatic(null, state).steps, [])
  assert.deepEqual(automatic(mixed, state).steps, [])
  assert.deepEqual(automatic(state, state, 800).steps, [])
  assert.deepEqual(automatic(state, turn(state, 'U')).steps, [])
})

test('a single pre-contact picture cannot borrow a repeat after set-down or use a late return', () => {
  const s = new GapSearch(mixed, 40, classifier(DEFAULT), 500)
  const state = turn(mixed, 'R')
  s.observe(grids(state, 'UFR'), 480)
  sample(s, state, 510)
  sample(s, turn(state, 'U'), 751)
  assert.deepEqual(s.finish(), [])
  assert.equal(s.stats.releaseFrames, 6)
  assert.equal(s.stats.full.releaseViews, 0)
})
