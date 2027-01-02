// The camera settings of the generated clips: blur, rolling shutter, rate and quick turns.
import test from 'node:test'
import assert from 'node:assert/strict'
import { solveClip } from './fixtures/solve-clip.js'

// A cube seen straight from the front in a still hand. Half way through the turn of
// the top layer its near upright edge faces the camera and moves to the left.
const scene = {
  ...{ seed: 88, width: 640, height: 360, fps: 30, scale: 60, moves: 'U R', turnMs: 100, speed: 1 },
  ...{ yaw: 0, pitch: 0, wobble: 0, shake: 0, hands: false },
  ...{ noise: 0, gloss: 0, gains: [1, 1, 1], palette: 0, stickerless: true },
}

/** The picture half way through the first turn, and where the top layer is in it. */
function halfway(options) {
  const clip = solveClip({ ...scene, ...options })
  const { from, to } = clip.truth[0]
  const { x, y, s } = clip.cameras[clip.times.findIndex((ms) => ms > from)]
  clip.times[0] = (from + to) / 2
  const data = clip.render(0)
  const row = (at) =>
    Array.from({ length: 2 * s }, (_, i) => {
      const k = 4 * (at * clip.width + Math.round(x - s) + i)
      return 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]
    })
  return { data, x, y, s, row }
}

// The column where the row first gets brighter than `level`, to a part of a pixel. The
// sticker to the left of the edge has a brightness of 50, the one to the right 130.
function crossing(row, level) {
  const i = row.findIndex((v) => v > level)
  return i - (row[i] - level) / (row[i] - row[i - 1])
}

// Pixels per ms of that edge: the peak of the eased turn is 1.5 times its mean. The
// edge is 2.12 layers in front of the middle, so it looks larger. The focal length is
// 0.78 to 0.98 of the width, which moves the result by 3 percent at most.
function speedOf(s, turnMs) {
  const reach = 1.5 * Math.SQRT2
  return ((1.5 * Math.PI) / 2 / turnMs) * ((reach * s) / (1 - (reach * s) / (0.88 * scene.width)))
}

test('a longer exposure widens a moving edge by the way it moves', () => {
  const sharp = halfway({ samples: 1 })
  const at = Math.round(sharp.y - 1.15 * sharp.s)
  // The blur of a sharp edge is a ramp. Its middle half is free of the dark line.
  const width = ({ row }) => 2 * (crossing(row(at), 110) - crossing(row(at), 70))
  assert.ok(width(sharp) < 3, `${width(sharp)} without blur`)
  for (const exposureMs of [8, 17]) {
    const wide = width(halfway({ exposureMs, sampleMs: 0.25 }))
    const expected = speedOf(sharp.s, scene.turnMs) * exposureMs
    assert.ok(Math.abs(wide - expected) < 0.1 * expected, `${exposureMs} ms: ${wide}, not ${expected}`)
  }
})

test('one instant for each ms blurs smoothly at 33 ms, four in all do not', () => {
  const options = { exposureMs: 33, turnMs: 50, width: 320, height: 180, scale: 30 }
  const fine = halfway({ ...options, samples: 132 })
  const error = (other) => {
    const { data } = halfway({ ...options, ...other })
    let most = 0
    for (let i = 0; i < data.length; i++) most = Math.max(most, Math.abs(data[i] - fine.data[i]))
    return most
  }
  const [smooth, four] = [error({ sampleMs: 1 }), error({})]
  assert.ok(smooth < 16 && four > 40, `${smooth} and ${four} levels`)
})

test('a rolling shutter shows the lower rows later', () => {
  const [still, rolled] = [0, 20].map((readoutMs) => halfway({ readoutMs, samples: 1 }))
  const { y, s } = still
  const rows = [1.35, 1.25, 1.15, 1.05, 0.95, 0.85].map((up) => Math.round(y - up * s))
  const shifts = rows.map((at) => crossing(rolled.row(at), 90) - crossing(still.row(at), 90))
  const speed = speedOf(s, scene.turnMs)
  // The edge moves to the left. These rows are above the middle one, so they are
  // exposed earlier and show it further to the right, the highest row the most.
  for (const [i, at] of rows.entries()) {
    const expected = speed * 20 * (0.5 - (at + 0.5) / scene.height)
    assert.ok(
      Math.abs(shifts[i] - expected) < 1.5 + 0.05 * expected,
      `row ${at}: ${shifts[i]}, not ${expected}`,
    )
  }
  // The edge is a slanted line, not a staircase of thick bands.
  const edge = Array.from({ length: 24 }, (_, i) => crossing(rolled.row(rows[0] + i), 90))
  for (const [i, at] of edge.slice(1).entries())
    assert.ok(Math.abs(at - edge[i]) < 1.6, `${edge[i]} to ${at}`)
  const skew = shifts[0] - shifts.at(-1)
  const expected = (speed * 20 * (rows.at(-1) - rows[0])) / scene.height
  assert.ok(Math.abs(skew - expected) < 0.25 * expected, `${skew}, not ${expected}`)
})

test('a picture cannot take longer to read out than the next one takes to come', () => {
  for (const [fps, readoutMs] of [
    [60, 20],
    [30, -1],
    [30, NaN],
  ])
    assert.throws(() => solveClip({ ...scene, fps, readoutMs }), /read out before/)
  for (const [fps, readoutMs] of [
    [30, 30],
    [60, 16],
  ])
    assert.ok(solveClip({ ...scene, fps, readoutMs }).times.length)
})

test('a fixed turn time changes the turns and nothing between them', () => {
  const spec = { width: 64, height: 36, seed: 88, moves: 'R U2 y F D2 x L' }
  const [usual, quick] = [undefined, 50].map((turnMs) => solveClip({ ...spec, turnMs }))
  const names = (clip) => clip.truth.map((t) => t.move)
  assert.deepEqual(names(quick), names(usual))
  assert.equal(quick.script, usual.script)
  for (const { move, from, to } of quick.truth)
    assert.ok(Math.abs(to - from - (move.endsWith('2') ? 77.5 : 50)) < 1e-6, `${move} ${to - from}`)
  const waits = ({ truth }) => truth.slice(1).map((t, i) => t.from - truth[i].to)
  for (const [i, ms] of waits(quick).entries()) assert.ok(Math.abs(ms - waits(usual)[i]) < 1e-6)
  for (const turnMs of [0, -50, NaN, Infinity])
    assert.throws(() => solveClip({ ...spec, turnMs }), /takes some time/)
})

test('blur needs some time between two instants and a countable number of them', () => {
  const spec = { width: 64, height: 36, seed: 88, moves: 'R U', exposureMs: 8 }
  for (const sampleMs of [0, -1, NaN])
    assert.throws(() => solveClip({ ...spec, sampleMs }), /Two instants/, `${sampleMs}`)
  for (const bad of [{ sampleMs: 5e-324 }, { exposureMs: NaN }, { samples: 0 }, { samples: Infinity }])
    assert.throws(() => solveClip({ ...spec, ...bad }), /one or more instants/, JSON.stringify(bad))
  for (const sampleMs of [2, Infinity]) assert.ok(solveClip({ ...spec, sampleMs }).times.length)
})

test('a clip has 120 pictures a second when asked for', () => {
  const { times, endMs } = solveClip({ width: 64, height: 36, seed: 88, turns: 20, fps: 120 })
  const gaps = times.slice(1).map((ms, i) => ms - times[i])
  assert.ok(gaps.every((ms) => ms > 4 && ms < 13))
  assert.ok(Math.abs(gaps.reduce((a, b) => a + b) / gaps.length - 1000 / 120) < 0.01)
  assert.ok(times[0] < 0 && times.at(-1) > endMs)
})

test('the new settings are off unless asked for', () => {
  const spec = { width: 128, height: 72, seed: 1204, moves: 'R U' }
  const plain = solveClip(spec)
  const off = solveClip({ ...spec, readoutMs: 0, sampleMs: Infinity })
  assert.deepEqual(off.times, plain.times)
  for (const i of [0, 30, 40, 50]) assert.deepEqual(off.render(i), plain.render(i))
  assert.deepEqual(solveClip({ ...spec, samples: 4 }).render(40), plain.render(40))
})
