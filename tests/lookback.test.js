import { BlankTail } from '../src/offline/decoder/video.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { SOLVED, turn } from '../src/cube.js'
import { ReverseLookback } from '../src/offline/decoder/lookback.js'
import { Readings } from '../src/offline/decoder/readings.js'
import { restingCamera } from '../src/offline/decoder/resting.js'
import { DEFAULT } from '../src/vision/colors.js'
import { replay } from '../src/trial.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'
import { chromeCase } from '../bench/chrome-input.mjs'

const options = { startMs: 1000, endMs: 4000, initialState: turn(SOLVED, "R'"), source: 'manual' }
const frame = detectedFrame(renderFree(SOLVED))
const camera = restingCamera(frame, SOLVED, DEFAULT)

test('reverse lookback reads only one additional second on the media clock', () => {
  const retry = new ReverseLookback(options)
  assert.equal(retry.accepts(3400.001), false)
  assert.equal(retry.accepts(3400), true)
  assert.equal(retry.accepts(2400), true)
  assert.equal(retry.accepts(2399.999), false)
  assert.equal(new ReverseLookback({ ...options, startMs: 2800 }).accepts(2799), false)
  assert.equal(retry.summary, undefined)
  assert.ok(camera)
  for (const t of [3400, 3400, 3390, 3380, 3330]) {
    assert.equal(retry.observe(t, camera), t === 3330)
  }
  assert.deepEqual(retry.summary, { attempts: 1, reads: 4, outcome: 'found', observedMs: 3330 })
  assert.equal(retry.observe(3300, camera), false)
})

test('wrong states, changed views, interrupted rests and late observations cannot seed a retry', () => {
  const wrong = restingCamera(frame, turn(SOLVED, 'U'), DEFAULT)
  assert.equal(wrong, null)
  const moved = { ...camera, x: camera.x + camera.s }
  for (const views of [
    [wrong, wrong, wrong],
    [camera, moved, camera],
    [camera, null, camera],
  ]) {
    const retry = new ReverseLookback(options)
    for (const [i, view] of views.entries()) assert.equal(retry.observe(3400 - 20 * i, view), false)
    assert.equal(retry.observe(3100, camera), false)
    assert.equal(retry.observe(2399, camera), false)
    assert.deepEqual(retry.summary, { attempts: 1, reads: 4, outcome: 'missed' })
  }
})

test('agreement at the earlier view cannot verify a hidden late change or turn', () => {
  const retry = new ReverseLookback(options)
  for (const pts of [3260, 3230, 3200]) retry.observe(pts, camera)
  const start = { face: 1, prime: 0, from: 1300, to: 1470 }
  const late = { face: 0, prime: 0, from: 3600, to: 3750 }
  for (const tail of [[], [late], [late, { ...late, prime: 1, from: 3790, to: 3920 }]]) {
    const r = new Readings(options)
    const forward = { steps: [start, ...tail], poses: [{ atMs: 1000, pose: 'URFDLB' }] }
    const reverse = { ...forward, steps: [start], endView: 'matched', blind: [] }
    retry.mark(reverse)
    assert.deepEqual(reverse.blind, [{ from: 3200, to: 4000 }])
    assert.equal(reverse.endView, 'unknown')
    r.add(forward, false)
    r.add(reverse, true)
    r.add({ ...reverse, blind: [] }, true)
    const log = { initialState: options.initialState, ...r.events(options) }
    assert.deepEqual(
      log.events.map((e) => e.move ?? e.type),
      ['pose', 'R', 'gap', 'finish'],
    )
    assert.equal(log.elapsedMs, 3000)
    assert.equal(replay(log).verified, false)
    assert.equal(replay(log).gap, true)
  }
})

test('lookback clips withhold the obstruction schedule and cover all post-roll', () => {
  for (const fps of [30, 60]) {
    const { clip, input } = chromeCase('lookback-' + fps)
    const clear = chromeCase('desk-' + fps)
    assert.deepEqual(input, clear.input)
    const i = clip.times.findIndex((t) => t >= clip.endMs - 800)
    assert.deepEqual(clip.render(i - 1), clear.clip.render(i - 1))
    for (const index of [i, clip.times.length - 1]) {
      const pixels = clip.render(index)
      assert.ok(pixels.every((v, j) => j % 4 === 3 || v === 96))
    }
  }
})

test('a single structured return anywhere in a held picture prevents a blank-tail stop', () => {
  const frame = { data: new Uint8ClampedArray(100 * 80 * 4).fill(96) }
  const changed = { data: frame.data.slice() }
  changed.data[changed.data.length - 2] = 140
  const end = () => new BlankTail()
  for (const kind of ['blank', 'changed', 'missing', 'returned', 'short']) {
    const tail = end()
    tail.observe(frame, 1900, { at: 1900 })
    for (let t = 1950; t <= 2400; t += 50) {
      if (kind === 'missing' && t === 2100) continue
      if (kind === 'short' && t > 2250) break
      const returned = kind === 'returned' && t === 2400
      tail.observe(kind === 'changed' && t === 2100 ? changed : frame, t, {
        at: returned ? t : 1900,
        heldUntil: returned ? null : t,
      })
    }
    assert.equal(tail.finish(2400), kind === 'blank' ? 1900 : undefined, kind)
  }
})
