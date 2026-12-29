import assert from 'node:assert/strict'
import test from 'node:test'
import { cases, settings, weakCases } from '../bench/cases.mjs'
import { chromeCase } from '../bench/chrome-input.mjs'
import { score } from '../bench/score.mjs'
import { decode } from '../bench/search.mjs'
import { stickers } from '../src/geometry.js'
import { defaults } from '../src/offline/decoder/search.js'
import { visibleStickers } from '../src/offline/decoder/project.js'
import { pixel } from '../src/tracking/pose.js'
import { solveClip } from './fixtures/solve-clip.js'

test('weak-seam cases stand apart from the numbered pilot and keep to their frame budgets', () => {
  assert.equal(cases.length, 24)
  assert.equal(
    cases.some((c) => c.seams || c.patches || c.restMs),
    false,
  )
  for (const [id, spec] of Object.entries(weakCases)) {
    const { times, covers, truth, patches } = solveClip(spec)
    assert.ok(times.length <= (spec.maxFrames ?? 450), id)
    assert.equal(covers.length, 0, id)
    assert.equal(patches.length, spec.patches?.length ?? 0, id)
    assert.ok(truth.length >= (spec.turns ?? spec.moves.split(' ').length), id)
  }
  // One bounded pair of searches: with every stage this decoder outlasts the page.
  assert.equal(chromeCase('weak-10').input.useCoordinator, false)
  assert.throws(() => chromeCase('weak-40'), /Expected/)
})

test('a finger patch covers two to four stickers of one side and leaves the turns alone', () => {
  const spec = weakCases['weak-10-patch']
  const clip = solveClip(spec)
  const clear = solveClip({ ...spec, patches: [] })
  const { width: w, height: h, times, cameras } = clip
  assert.deepEqual(times, clear.times)
  assert.deepEqual(clip.truth, clear.truth)
  for (const { from, to, side } of clip.patches) {
    const middle = (from + to) / 2
    const near = (a, b) => Math.abs(times[a] - middle) - Math.abs(times[b] - middle)
    const [i] = [...times.keys()].sort(near)
    const [a, b] = [clip.render(i), clear.render(i)]
    const camera = { ...cameras[i], w, h, f: w * 0.88 }
    const covered = visibleStickers(camera).filter((s) => {
      const [x, y] = pixel(camera, s.center)
      const at = 4 * (Math.floor(y) * w + Math.floor(x))
      return [0, 1, 2].some((k) => Math.abs(a[at + k] - b[at + k]) > 6)
    })
    const faces = covered.map((s) => Math.floor(stickers.indexOf(s) / 9))
    const most = Math.max(...faces.map((f) => faces.filter((g) => g === f).length))
    assert.ok(most >= 2 && most <= 4, `${side} at ${Math.round(middle)}: ${faces}`)
    // At most one more sticker, across the edge of the cube.
    assert.ok(covered.length - most <= 1, `${side} at ${Math.round(middle)}: ${faces}`)
  }
  // Before the first patch the pair is the same picture.
  assert.deepEqual(clip.render(0), clear.render(0))
})

test(
  'known limit: weak seams hide a cube in plain view and lose turns that were read',
  {
    timeout: 240000,
  },
  () => {
    // Known limit, not a goal: nothing covers the cube in this clip, but few of
    // its sticker edges are dark, so moving pictures count as unseen. A decoder
    // that stops doing so should keep all ten turns and flip this test.
    const clip = solveClip(weakCases['weak-10'])
    const { width, height, times, initialState, colors, endMs, truth } = clip
    const frames = times.map((pts, index) => ({ pts, index, data: clip.render(index), width, height }))
    const options = { ...defaults, ...settings, glide: true }
    const { log, directions } = decode({ frames, initialState, colors, endMs }, options, () => {})
    const [forward] = directions
    // A half turn is read as two quarters.
    const names = forward.steps.map((s) => 'URFDLB'[s.face] + (s.prime ? "'" : ''))
    assert.deepEqual(
      names,
      truth.flatMap(({ move }) => (move.endsWith('2') ? [move[0], move[0]] : [move])),
    )
    assert.equal(forward.heldFrames, 0)
    assert.ok(forward.blind.length > 0)
    const result = score(log, clip)
    assert.equal(truth.length, 10)
    assert.ok(result.confirmed.length < 5)
    assert.ok(result.spans.length > 0)
    assert.equal(result.safe, true)
    assert.equal(result.exact, false)
    assert.equal(log.events.at(-1).verified, false)
  },
)
