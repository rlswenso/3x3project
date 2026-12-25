import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn, project, regrip } from '../src/cube.js'
import { guide, SIZE } from './fixed/geometry.js'
import { observe } from './fixed/colors.js'
import { DEFAULT, checkPalette } from '../src/vision/colors.js'
import { alignment, Recognizer } from './fixed/recognizer.js'
import { Trial, replay } from '../src/trial.js'
import { renderFrame } from './fixtures/render-fixture.js'

// The retired fixed-guide baseline is only an injected fixture for these tests.
const fixedTrial = (state, pose, now) => new Trial(state, pose, now, new Recognizer(state, pose))

const mixed = "F R' U B L2 D".split(' ').reduce(turn, SOLVED)
const frame = (view, name, deg) => observe(renderFrame(view, name, deg), DEFAULT)
const settled = frame(SOLVED)
const covered = observe(new Uint8ClampedArray(SIZE * SIZE * 4), DEFAULT)
function path(angle, increment = 15) {
  const frames = []
  for (let a = increment; a < Math.abs(angle); a += increment) frames.push(a * Math.sign(angle))
  return frames.concat(Array(6).fill(angle))
}
function feed(trial, action, angle, t = 0) {
  const view = project(trial.state, trial.pose)
  for (const a of path(angle)) trial.observe(frame(view, action, a), (t += 33))
  return t
}

test('synthetic input / default and alternate palettes, low light, duplicates, pose and obscured alignment', () => {
  assert.equal(checkPalette(DEFAULT), null)
  assert.match(checkPalette(DEFAULT.map(() => DEFAULT[0])), /similar/)
  assert.match(checkPalette(DEFAULT.map(() => [30, 30, 30])), /dark/)
  const alt = DEFAULT.slice().reverse()
  assert.equal(alignment(observe(renderFrame(mixed, '', 0, SIZE, alt), alt), mixed, FACES).ok, true)
  assert.equal(alignment(settled, SOLVED, FACES).ok, true)
  assert.equal(alignment(settled, SOLVED, regrip(FACES, 'x')).ok, false)
  assert.equal(alignment(covered, SOLVED, FACES).ok, false)
})

test('synthetic raster frames / quarter, inverse and both half-turn paths on solved and mixed states', () => {
  for (const state of [SOLVED, mixed])
    for (const act of 'URFDLBxyz')
      for (const angle of [90, -90, 180, -180]) {
        const tr = fixedTrial(state, FACES, 0)
        feed(tr, act, angle)
        const move = act + (Math.abs(angle) === 180 ? '2' : angle < 0 ? "'" : '')
        assert.equal(tr.record.events.length, 2)
        const e = tr.record.events.at(-1)
        assert.equal(e.rotation ?? e.move, move, JSON.stringify(e))
        assert.equal(tr.state, FACES.includes(act) ? turn(state, move) : state)
        assert.equal(tr.pose, FACES.includes(act) ? FACES : regrip(FACES, move))
      }
})

test('synthetic raster frames / slice and wide challenges freeze without unsupported commits', () => {
  for (const act of ['M', 'E', 'S', ...[...FACES].map((f) => f + 'w')])
    for (const angle of [90, -90, 180]) {
      const tr = fixedTrial(mixed, FACES, 0)
      feed(tr, act, angle)
      assert.equal(tr.gap, true, act)
      assert.equal(tr.record.events.length, 2)
      assert.equal(tr.state, mixed)
      assert.equal(tr.pose, FACES)
    }
})

test('endpoint-only, repeated evidence, interrupted motion and full occlusion cannot authorize moves', () => {
  for (const sequence of [
    [90],
    [45, 45, 90],
    [30, 45, 0],
    [30, 45, null],
    [30, 45, 135],
    [30, 45, 60, 75, 90, 105, 120, 45],
  ]) {
    const r = new Recognizer(SOLVED, FACES)
    for (const [i, a] of [...sequence, ...Array(6).fill(90)].entries())
      r.read(a === null ? covered : frame(SOLVED, 'R', a), i * 33)
    assert.equal(r.lost?.type, 'gap', String(sequence))
  }
})

test('a partly hidden B turn cannot borrow evidence from the stationary faces', () => {
  const mask = [...SOLVED]
  for (const i of [0, 1, 2, 11, 14, 17, 33, 34, 35, 36, 39, 42]) mask[i] = 'B'
  const palette = [...DEFAULT.slice(0, 5), [25, 25, 25]]
  const tr = fixedTrial(SOLVED, FACES, 0)
  let t = 0
  for (const a of path(90))
    tr.observe(
      [30, 45].includes(a)
        ? observe(renderFrame(mask.join(''), 'B', a, SIZE, palette), DEFAULT)
        : frame(SOLVED, 'B', a),
      (t += 33),
    )
  assert.equal(tr.gap, true)
  assert.equal(tr.record.events[1].atMs, 33)
})

test('a misleading central patch cannot establish a different full sticker', () => {
  const state = 'FLLUUDBDULRFURLFRDRBBBFFBDDDFRBDFDLFUBURLLLRRUURFBULDB'
  const image = renderFrame(state)
  const [x, y] = guide[2].center.map((v) => Math.floor(v * SIZE))
  for (let j = y - 3; j <= y + 3; j++)
    for (let i = x - 3; i <= x + 3; i++) image.set(DEFAULT[3], (j * SIZE + i) * 4)
  const fake = observe(image, DEFAULT)
  assert.equal(alignment(fake, turn(state, 'B'), FACES).ok, false)
  const tr = fixedTrial(state, FACES, 0)
  for (const a of [15, 30, 45, 60]) tr.observe(frame(state, 'B', a), a)
  for (let i = 1; i <= 6; i++) tr.observe(fake, 80 + 33 * i)
  tr.finish(340)
  assert.equal(tr.gap, true)
  assert.equal(tr.state, state)
})

test('slow continuous half turns do not commit a quarter at the midpoint', () => {
  for (const act of 'URFDLBxyz') {
    const tr = fixedTrial(SOLVED, FACES, 0)
    let t = 0
    for (const a of path(180, 4)) tr.observe(frame(SOLVED, act, a), (t += 33))
    assert.deepEqual(
      tr.record.events.slice(1).map((e) => e.rotation ?? e.move),
      [act + '2'],
    )
  }
})

test('a regrip changes the canonical label. Replay steps both directions across a full checkpoint', () => {
  const tr = fixedTrial(SOLVED, FACES, 0)
  let t = feed(tr, 'y', 90)
  const pose = regrip(FACES, 'y')
  t = feed(tr, 'F', -90, t)
  assert.equal(tr.record.events[2].move, "R'")
  const held = turn(SOLVED, "R'")
  tr.observe(covered, (t += 33))
  tr.observe(settled, (t += 33))
  assert.equal(tr.state, held)
  assert.equal(tr.pose, pose)
  assert.throws(() => tr.recover(SOLVED, 'XXXXXX', t))
  assert.throws(() => tr.recover('bad', FACES, t))
  tr.recover(mixed, FACES, (t += 100))
  t = feed(tr, 'U', 180, t)
  tr.finish(t + 30)
  const { record } = tr
  assert.equal(record.events[3].lastConfirmedIndex, 2)
  assert.deepEqual(
    record.events.map((e) => e.type),
    ['pose', 'pose', 'move', 'gap', 'recovery', 'move', 'finish'],
  )
  const states = [SOLVED, SOLVED, held, held, mixed, turn(mixed, 'U2'), turn(mixed, 'U2')]
  for (const i of [0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0]) {
    const p = replay(record, i)
    assert.equal(p.state, states[i])
    assert.equal(p.pose, [1, 2, 3].includes(i) ? pose : FACES)
    assert.equal(p.gap, i === 3)
    assert.equal(p.jump, i === 4)
  }
  assert.equal(replay(record).complete, false)
  assert.equal(replay(record).verified, false)
})

test('same-state recovery never erases history, open finish is terminal and clock remains monotonic', () => {
  const tr = fixedTrial(SOLVED, FACES, 1000)
  tr.lose('covered', 1300)
  tr.lose('still covered', 1400)
  assert.equal(tr.elapsed(1600), 600)
  assert.equal(tr.elapsed(1200), 600)
  tr.recover(SOLVED, FACES, 1700)
  tr.lose('frame stall', 1800)
  tr.finish(4500)
  tr.finish(4600)
  tr.observe(settled, 5500)
  assert.throws(() => tr.recover(SOLVED, FACES, 5800))
  assert.equal(tr.elapsed(9900), 3500)
  assert.deepEqual(
    tr.record.events.map((e) => e.atMs),
    [0, 300, 700, 800, 3500],
  )
  assert.deepEqual(replay(tr.record), {
    state: SOLVED,
    pose: FACES,
    gap: true,
    gaps: 2,
    jump: false,
    finished: true,
    complete: false,
    verified: false,
  })
})

test('gap-free manual finish remains unverified. Finish during pending motion opens a gap', () => {
  const tr = fixedTrial(SOLVED, FACES, 0)
  tr.observe(settled, 30)
  tr.finish(130)
  assert.equal(replay(tr.record).complete, true)
  assert.equal(replay(tr.record).verified, false)
  const other = fixedTrial(SOLVED, FACES, 0)
  other.observe(frame(SOLVED, 'U', 30), 123)
  other.finish(150)
  assert.equal(other.record.events[1].atMs, 123)
  assert.equal(replay(other.record).gap, true)
})

test('a tracker-free trial never infers moves, and recovery accepts a replacement tracker', () => {
  const tr = new Trial(SOLVED, FACES, 0)
  for (const a of path(90)) tr.observe(frame(SOLVED, 'R', a), a)
  assert.equal(tr.state, SOLVED)
  assert.equal(tr.record.events.length, 1)
  tr.lose('test interruption', 100)
  const injected = { read: () => ({ type: 'move', move: 'L' }) }
  tr.recover(SOLVED, FACES, 150, injected, 'scan')
  tr.observe(null, 200)
  assert.equal(tr.state, turn(SOLVED, 'L'))
  assert.equal(tr.tracker, injected)
  assert.equal(tr.record.events[2].source, 'scan')
})

test('small translations are registered by geometry, with the correction held during motion', () => {
  for (const state of [SOLVED, mixed])
    for (const dx of [-8, 8]) {
      let offset = { x: 0, y: 0 }
      const r = new Recognizer(state, FACES)
      let event
      let time = 0
      for (const a of [0, ...path(90)]) {
        const data = renderFrame(state, 'L', a)
        const shift = 4 * (8 * SIZE + dx)
        data.copyWithin(shift, 0, data.length - shift)
        const reading = observe(data, DEFAULT, offset, !r.motion)
        offset = reading.offset
        if (a === 0) assert.equal(alignment(reading, state, FACES).ok, true)
        event = r.read(reading, (time += 33))
        if (event) break
      }
      assert.deepEqual(event, { type: 'move', move: 'L' })
    }
})
