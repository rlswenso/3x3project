// Synthetic adjacent actions. The default inserts no dwell between turns.
// The clock and physical state live in the renderer, outside the recognizer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { DEFAULT } from '../src/vision/colors.js'
import { Trial } from '../src/trial.js'
import { detectedFrame } from './fixtures/frame.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
import { renderFree } from './fixtures/free-fixture.js'
import { degrade } from './fixtures/degrade.js'

const initial = "R D L U' R B2 F".split(' ').reduce(turn, SOLVED)
const sweepFps = Number(process.env.CUBE_FPS || 30)

function sequence(
  actions,
  speed,
  { render = renderFree, view = {}, phase = 0, obstruct = 0, hold = 0, start = initial, fps = 30 } = {},
) {
  let state = start
  let i = 0
  function frame(action = '', degrees = 0) {
    const width = 640,
      height = 360
    const data =
      obstruct === i && i > 0
        ? new Uint8ClampedArray(width * height * 4)
        : render(state, {
            width,
            height,
            x: 304 + 15 * Math.sin((i * 3) / fps),
            y: 180 + 4 * Math.cos((i * 2) / fps),
            size: 132,
            yaw: 31,
            pitch: 26,
            roll: 7,
            seed: i + 8,
            action,
            degrees,
            ...view,
          })
    return detectedFrame(data, width, height)
  }
  const first = acquire(frame(), state, DEFAULT)
  assert.ok(first)
  const tracker = new FreeTracker(state, first.pose, DEFAULT, first.camera)
  const trial = new Trial(state, first.pose, 0, tracker, 'scan')
  const interval = fps / speed
  for (const [index, action] of actions.entries()) {
    const angle = action.endsWith('2') ? 180 : action.endsWith("'") ? -90 : 90
    // At 4 turns per second, one move spans 7.5 frames. Keep the fractional
    // offset instead of forcing a convenient image of every endpoint.
    while (i + 1 - phase <= (index + 1) * interval + 1e-6) {
      i++
      const degrees = angle * Math.min(1, (i - index * interval - phase) / (interval - hold))
      if (!trial.gap) trial.observe(frame(action[0], degrees), (i * 1000) / fps)
    }
    state = turn(state, action)
  }
  // Only the last move has a settling period. Preserve 200 ms at both rates.
  for (let j = 0; j < Math.ceil(fps / 5) && !trial.gap; j++) {
    i++
    trial.observe(frame(), (i * 1000) / fps)
  }
  trial.finish(((i + 1) * 1000) / fps)
  const moves = trial.record.events.filter((e) => e.type === 'move').map((e) => e.move)
  assert.deepEqual(moves, actions.slice(0, moves.length), 'No wrong commitment before a gap')
  assert.ok(!trial.record.events.slice(1).some((e) => e.type === 'pose'), 'No spurious regrips')
  if (!trial.gap) {
    assert.deepEqual(moves, actions)
    assert.equal(trial.state, state)
  }
  return { trial, moves }
}

test('continuous quarter turns and inverses at 3–6 turns/s with blur, illumination drift and noise', () => {
  for (const speed of [3, 4, 5, 6]) {
    const { trial } = sequence(['R', 'U', "R'", "U'"], speed, {
      render: degrade,
      view: { noise: 4, blur: 1, seam: 0.025, shadow: 0.7 },
    })
    assert.equal(trial.gap, false, speed + ' turns/s')
  }
})

test('far strips, near strips and both arcs of a half turn can be distinguished in five frames', () => {
  for (const script of ['R B L F U D', "D B L' F R' U", "R2 U L2 F' B2"]) {
    const { trial } = sequence(script.split(' '), 6)
    assert.equal(trial.gap, false, script)
  }
})

test('displaced sampling and a covered endpoint cannot manufacture a transition', () => {
  for (const options of [{ phase: 0.5 }, { obstruct: 5 }]) {
    const { trial, moves } = sequence(['L', "U'"], 6, options)
    assert.deepEqual(moves, [])
    assert.equal(trial.gap, true)
    assert.equal(trial.state, initial)
  }
})

test('continuous same-layer motion through a detent must not split a half turn', () => {
  for (const face of 'URFDLB') {
    const { moves } = sequence([face + '2', 'U'], 3)
    assert.ok(!moves.length || moves[0] === face + '2')
  }
})

// Opt-in sensitivity sweep. These are five-action synthetic streams only.
// Run with CUBE_SPEED_SWEEP=1 node --test tests/continuous.test.js
if (process.env.CUBE_SPEED_SWEEP === '1')
  test('varied synthetic streams never emit a wrong move before loss', (t) => {
    let seed = 483
    const random = () => (seed = Math.imul(48271, seed) >>> 0) / 4294967296
    const face = () => FACES[Math.floor(6 * random())]
    for (const speed of [3, 4, 5, 6]) {
      let exact = 0
      const reasons = {}
      for (let run = 0; run < 10; run++) {
        const actions = []
        while (actions.length < 5) {
          const layer = face()
          if (actions.at(-1)?.[0] === layer) continue
          actions.push(layer + ['', "'", '2'][Math.floor(3 * random())])
        }
        let start = SOLVED
        for (let k = 0; k < 8; k++) start = turn(start, face())
        const phase = random() * 0.9,
          hold = random()
        const view = {
          yaw: 23 + random() * 21,
          pitch: 20 + random() * 11,
          roll: random() * 35 - 17.5,
          size: 102 + random() * 47,
          seam: 0.019 + random() * 0.022,
          noise: 5,
        }
        const { trial } = sequence(actions, speed, {
          start,
          phase,
          hold: (hold * sweepFps) / 30,
          view,
          fps: sweepFps,
        })
        if (!trial.gap) exact++
        else {
          const { reason } = trial.record.events.find((e) => e.type === 'gap')
          reasons[reason] = (reasons[reason] ?? 0) + 1
        }
      }
      t.diagnostic(
        'Synthetic only, ' +
          sweepFps +
          ' fps, ' +
          speed +
          ' turns/s, exact ' +
          exact +
          '/10, gaps ' +
          JSON.stringify(reasons),
      )
    }
  })
