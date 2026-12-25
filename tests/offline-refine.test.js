// Generated original RGBA and a 2×2 box-filtered copy of each exact frame.
// Both runs receive identical timestamps and starting stickers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn, regrip } from '../src/cube.js'
import { Reconstructor } from '../src/offline/reconstruct.js'
import { canRefine, chooseRefinement } from '../src/offline/refine.js'
import { renderFree } from './fixtures/free-fixture.js'

const mixed = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const media = { width: 1280, height: 720, fps: 1000 / 33, maxGapMs: 33, duplicatePts: 0 }

function half(data) {
  const out = new Uint8ClampedArray(640 * 360 * 4)
  let k = 0
  for (let y = 0; y < 720; y += 2)
    for (let i = y * 5120, end = i + 5120; i < end; i += 8)
      for (let c = 0; c < 4; c++) {
        const j = i + c
        out[k++] = (data[j] + data[j + 4] + data[j + 5120] + data[j + 5124]) / 4
      }
  return out
}

function pair(size, variant = 'ordinary', view = {}, moves = ['L2', "F'"], state = mixed) {
  const options = { initialState: state, startMs: 0, endMs: 33 * 24 }
  const low = new Reconstructor(options)
  const high = new Reconstructor(options)
  for (let n = 0; n < 25; n++) {
    if (variant === 'missing' && n >= 12 && n <= 16) continue
    const active = n >= 5 && n < 17
    const move = n < 11 ? moves[0] : moves[1]
    const k = ((n - 5) % 6) + 1
    const angle = move.endsWith('2') ? 180 : move.endsWith("'") ? -90 : 90
    const unsupported = move === 'Rw' || move === 'M'
    const action = active || (n >= 17 && unsupported) ? move.replace(/[2']/g, '') : ''
    const degrees = !active || (variant === 'jump' && n >= 11) ? angle : (angle * k) / 6
    const data = renderFree(state, {
      width: 1280,
      height: 720,
      size: size * 2,
      x: 600 + Math.sin(n / 8) * 20,
      y: 370 + Math.sin(n / 4) * 12,
      yaw: 22,
      pitch: 15,
      roll: 18,
      seam: 0.016,
      action,
      degrees,
      ...view,
    })
    if (variant === 'covered' && n >= 12 && n <= 16) data.fill(0)
    if (active && k === 6 && !unsupported) state = turn(state, move)
    if (!low.gap) low.push(half(data), 640, 360, n * 33)
    if (!high.gap) high.push(data, 1280, 720, n * 33)
    if (low.gap && high.gap) break
  }
  return [low.finish(), high.finish()]
}

function actions({ log }) {
  return log.events.slice(1, -1).map((e) => e.move ?? e.type)
}

test('higher resolution resolves a thin moving strip without revising the confirmed prefix', () => {
  const [low, high] = pair(35, 'ordinary', { yaw: 27.75 })
  assert.deepEqual(actions(low), ['L2', 'gap'])
  assert.deepEqual(actions(high), ['L2', "F'"])
  assert.ok(canRefine(low, media))
  assert.equal(chooseRefinement(low, high, media), high)
  for (const bad of [{ duplicatePts: 1 }, { maxGapMs: 66 }, { maxGapMs: 500 }, { width: 640 }]) {
    assert.equal(canRefine(low, { ...media, ...bad }), false)
    assert.equal(chooseRefinement(low, high, { ...media, ...bad }), low)
  }
  for (const edit of [
    (e) => (e.log.events[0].pose = regrip(FACES, 'y')),
    (e) => (e.log.events[1].move = 'D2'),
    (e) => e.log.events[1].atMs++,
    (e) => (e.log.events[2].source = 'manual'),
    (e) => (e.log.events[2].atMs = low.log.events[2].atMs),
    (e) => (e.log.initialState = SOLVED),
    (e) => e.stats.recoveries++,
    (e) => e.log.elapsedMs++,
  ]) {
    const changed = structuredClone(high)
    edit(changed)
    assert.equal(chooseRefinement(low, changed, media), low)
  }
})

test('a later gap still pending at finish cannot trigger a recheck', () => {
  const [low, high] = pair(35)
  assert.deepEqual(actions(low), ['L2', 'gap'])
  assert.equal(low.log.events.at(-2).reason, 'Unresolved motion at finish')
  assert.deepEqual(actions(high), ['L2', "F'"])
  assert.equal(chooseRefinement(low, high, media), low)
})

test('a complete smaller-scale reading survives a worse large-scale fit', () => {
  const [low, high] = pair(48)
  assert.deepEqual(actions(low), ['L2', "F'"])
  assert.ok(actions(high).includes('gap'))
  assert.equal(canRefine(low, media), false)
  assert.equal(chooseRefinement(low, high, media), low)
})

test('no missing footage, hidden transition, endpoint jump, slice or wide turn is repaired', () => {
  for (const variant of ['missing', 'covered', 'jump', 'Rw', 'M']) {
    const moves = ['Rw', 'M'].includes(variant) ? ['L2', variant] : undefined
    const [low, high] = pair(62, variant, {}, moves)
    const details = variant === 'missing' ? { ...media, maxGapMs: 198 } : media
    assert.ok(actions(low).includes('gap'), variant)
    assert.ok(actions(high).includes('gap'), variant)
    assert.equal(chooseRefinement(low, high, details), low)
  }
})

// Opt in to a paired sweep. Run independently of the timing checks.
if (process.env.REFINE_SEED)
  test('paired two-turn generated resolution comparison', (t) => {
    let seed = Number(process.env.REFINE_SEED)
    const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32
    const pick = (items) => items[Math.floor(random() * items.length)]
    const move = (avoid = '') => pick(FACES.replace(avoid, '')) + pick(['', "'", '2'])
    const outcomes = {}
    let eligible = 0,
      selected = 0
    for (let i = 0; i < 24; i++) {
      let state = SOLVED
      for (let j = 0; j < 12; j++) state = turn(state, move())
      const first = move()
      const script = [first, move(first[0])]
      const size = 28 + random() * 48
      const view = {
        yaw: 20 + random() * 23,
        pitch: 14 + random() * 16,
        roll: random() * 36 - 18,
        seam: 0.015 + random() * 0.025,
        paintCenter: (face, u, v) =>
          !face && Math.hypot(u, v) < 0.28 && Math.abs(u - v) < 0.13 ? [23, 54, 171] : null,
      }
      const [low, high] = pair(size, 'ordinary', view, script, state)
      const chosen = chooseRefinement(low, high, media)
      if (canRefine(low, media)) eligible++
      if (chosen === high) selected++
      for (const [key, result] of Object.entries({ low, high, chosen })) {
        const row = (outcomes[key] ??= { exact: 0, wrong: 0, incomplete: 0 })
        const events = actions(result)
        if (events.some((action, index) => action !== 'gap' && action !== script[index])) {
          row.wrong++
          t.diagnostic(JSON.stringify({ i, key, script, events }))
        } else if (events.length === 2 && !events.includes('gap')) row.exact++
        else row.incomplete++
      }
    }
    t.diagnostic(JSON.stringify({ seed: process.env.REFINE_SEED, eligible, selected, outcomes }))
    assert.equal(outcomes.chosen.wrong, 0)
  })
