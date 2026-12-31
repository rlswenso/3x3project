import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { align, apart, spin, tilt } from '../src/offline/decoder/camera.js'
import { Evidence, SLOTS, fitMemo, fitScore } from '../src/offline/decoder/project.js'
import { bits, cases, measured } from './fixtures/fit-cases.js'

// The searches share work between cameras and between fits. Sharing may not
// change a single bit of a score, so these compare without a tolerance.
let seed = 7
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const w = 160
const h = 120
const fill = (Type, length, value) => Type.from({ length }, value)
const view = {
  cells: fill(Uint16Array, w * h, () => random() * 32 ** 3),
  table: fill(Float32Array, 6 * 32 ** 3, () => 9 * random() - 4),
  grooves: fill(Uint8Array, w * h, () => random() * 24),
  seams: fill(Float32Array, 24, () => 5 * random() - 2.5),
}
const front = { w, h, f: 150, s: 14, x: 80, y: 60, r: [1, 0, 0], d: [0, -1, 0], z: [0, 0, 1] }
const cameras = [
  spin(spin(front, 1, 35), 0, 25),
  spin(spin(front, 1, 125), 0, -20),
  { ...spin(front, 1, 40), x: 25, y: 20 },
  front,
  { ...spin(spin(front, 1, 215), 0, 30), s: 9 },
]
const states = Array.from({ length: 4 }, () => fill(Uint8Array, 54, () => random() * 6))

test('cameras measured together score exactly like each camera alone', () => {
  const together = new Evidence(cameras.length + 2)
  // An earlier picture with more cameras must leave nothing behind.
  together.measure([...cameras.toReversed(), front, front], view)
  together.measure(cameras, view)
  const alone = cameras.map((p) => {
    const one = new Evidence(1)
    one.measure([p], view)
    return one
  })
  for (const state of states) {
    together.read(state)
    for (const one of alone) one.read(state)
    // Backward, so that slices are asked for before the layers they consist of.
    for (let slot = SLOTS - 1; slot >= 0; slot--) {
      const at = together.score(slot)
      alone.forEach((one, k) => assert.equal(together.scores[at + k], one.scores[one.score(slot)]))
    }
    const at = together.score(0)
    cameras.forEach((p, k) =>
      assert.ok(Math.abs(together.scores[at + k] - fitScore(p, view, state, 0)) < 1e-3),
    )
  }
})

test('stickers remembered for one camera give exactly the same fit', () => {
  for (const p of cameras) {
    const memo = fitMemo()
    for (const v of [view, { ...view, seams: null }]) {
      if (!v.seams) memo.fill(NaN)
      for (const state of states)
        for (let slot = 0; slot < SLOTS; slot += 5)
          assert.equal(fitScore(p, v, state, slot, memo), fitScore(p, v, state, slot))
    }
  }
})

test('fits and evidence keep the bits from before the loop without border checks', () => {
  const recorded = JSON.parse(readFileSync(new URL('./fixtures/fit-reference.json', import.meta.url)))
  const paths = {}
  let remembered = 0
  for (const group of Object.keys(recorded.fits)) {
    const chosen = cases.filter((c) => c.group === group)
    paths[group] = [0, 0]
    const fits = chosen.map(({ p, view, state, slot }) => {
      // Falling back to the border checks reads the camera a second time.
      let reads = 0
      const watched = Object.defineProperty({ ...p }, 'w', { get: () => (reads++, p.w) })
      const score = fitScore(watched, view, state, slot)
      paths[group][reads - 1]++
      // Remembered stickers keep the same bits, when written and when read back.
      const memo = fitMemo()
      for (const use of ['written', 'read'])
        assert.equal(bits(fitScore(p, view, state, slot, memo)), bits(score), `${group} memo ${use}`)
      // They are really used: once something is remembered, changing it changes the fit.
      const kept = memo.some((value) => value === value)
      remembered += kept
      assert.equal(
        fitScore(
          p,
          view,
          state,
          slot,
          memo.map((value) => value + 1),
        ) !== score,
        kept,
        group,
      )
      return bits(score)
    })
    assert.deepEqual(fits, recorded.fits[group].match(/.{16}/g), group)
    const evidence = chosen.map((c) => measured({ Evidence }, c))
    assert.deepEqual(evidence, recorded.evidence[group].match(/.{16}/g), group)
  }
  assert.ok(remembered > cases.length / 2, `${remembered} of ${cases.length} cameras remembered a sticker`)
  // How many cameras of each group took the loop without checks, and with them.
  assert.deepEqual(paths, {
    inside: [48, 0],
    bound: [12, 12],
    grazing: [12, 12],
    border: [1, 63],
    tiny: [2, 22],
    short: [0, 17],
  })
})

test('skipping trials that already failed leaves the fitted camera unchanged', () => {
  // The plain search, which repeats them.
  const plain = (start, state, slot, rounds) => {
    const nudge = (p, k, a) => {
      if (k < 3) return tilt(p, k, a * 5)
      if (k === 3) return { ...p, x: p.x + a * p.s * 0.22 }
      if (k === 4) return { ...p, y: p.y + a * p.s * 0.22 }
      return { ...p, s: p.s * (1 + a * 0.035) }
    }
    let best = start
    let value = fitScore(start, view, state, slot)
    let step = 1
    let trials = 1
    for (let round = 0; round < rounds; round++) {
      let moved = false
      for (let k = 0; k < 6; k++)
        for (const direction of [step, -step]) {
          const next = nudge(best, k, direction)
          const e = apart(next, start)
          const pull = 0.012 * (e.angle ** 2 / 9 + (e.shift / 0.12) ** 2 + (e.zoom / 0.02) ** 2)
          const score = fitScore(next, view, state, slot) - pull
          trials++
          if (score <= value + 1e-6) continue
          value = score
          best = next
          moved = true
          break
        }
      if (!moved || round % 2) step /= 2
    }
    return { camera: best, score: value, trials }
  }
  let before = 0
  let after = 0
  for (const start of cameras)
    for (const state of states)
      for (const slot of [0, 11, 120]) {
        const { trials, ...wanted } = plain(start, state, slot, 8)
        let reads = 0
        const counted = {
          ...view,
          get cells() {
            reads++
            return view.cells
          },
        }
        assert.deepEqual(align(start, counted, state, slot, { rounds: 8 }), wanted)
        before += trials
        after += reads
      }
  assert.ok(after < before, `${after} of ${before} trials`)
})
