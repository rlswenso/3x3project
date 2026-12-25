// Compare identical generated camera pixels and presentation times. This
// excludes codecs, camera optics, callback scheduling and the automatic timer.
import { FACES, SOLVED, turn } from '../src/cube.js'
import { Reconstructor } from '../src/offline/reconstruct.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
import { Trial } from '../src/trial.js'
import { DEFAULT } from '../src/vision/colors.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'

import { reference } from '../operator/scan.mjs'

const long = process.env.LONG_SOLVE === '1'
const fps = long && process.env.VIDEO_FPS === '60' ? 60 : 30
const ratio = fps / 30
const free = long || process.env.FREE_CADENCE === '1'
let seed = Number(process.env.OFFLINE_SEED ?? 857271)
if (!Number.isSafeInteger(seed)) throw new RangeError('Use an integer seed')
// The multiplicative generator can get stuck at zero with a degenerate seed.
seed = (seed | 1) >>> 0
const random = () => (seed = Math.imul(48271, seed) >>> 0) / 4294967296
const choose = (list) => list[Math.floor(random() * list.length)]

function script(length) {
  const result = []
  while (result.length < length) {
    const side = choose(FACES)
    if (side !== result.at(-1)?.[0]) result.push(side + choose(['', "'", '2']))
  }
  return result
}

function clip(speed) {
  const actions = script(long ? 50 : free ? 8 : 5)
  // Independent observer strip cycles generate a start whose entire
  // scripted route ends solved. No endpoint is supplied to either method.
  const inverse = (move) => (move.endsWith('2') ? move : move.length === 1 ? move + "'" : move[0])
  const initialState = long
    ? reference(actions.toReversed().map(inverse).join(' '))
    : script(12).reduce(turn, SOLVED)
  const frames = []
  const view = {
    yaw: 24 + random() * 16,
    pitch: 20 + random() * 10,
    size: 104 + random() * 42,
    roll: random() * 22 - 11,
    seam: 0.023 + random() * 0.019,
    noise: 4,
  }
  let state = initialState
  const render = (action = '', degrees = 0) => {
    const n = frames.length / ratio
    const pts = (n * 1000) / 30 + Math.sin(n) * 2
    const data = renderFree(state, {
      ...view,
      action,
      degrees,
      seed: Math.floor(n) + 1,
      x: 302 + 16 * Math.sin(n / 8),
      y: 172 + 9 * Math.cos(n / 5),
    })
    frames.push({ data, pts })
  }
  for (let i = 0; i < 5 * ratio; i++) render()
  const stride = fps / speed
  let phase = 0
  for (const move of actions) {
    const angle = move.endsWith('2') ? 180 : move.endsWith("'") ? -90 : 90
    if (free) {
      // Action onsets and endpoints vary independently of the sampling
      // clock. Do not force a 90 or 180 degree frame into the stream.
      const total = stride * (0.9 + 0.2 * random())
      const active = total * (0.84 + 0.16 * random())
      for (; phase < total; phase++) render(move[0], angle * Math.min(1, phase / active))
      phase -= total
    } else {
      for (let i = 1; i <= stride; i++) render(move[0], (angle * i) / stride)
    }
    state = turn(state, move)
  }
  if (long && state !== SOLVED) throw Error('Inconsistent generated endpoint')
  for (let i = 0; i < 8 * ratio; i++) render()
  return { actions, frames, options: { initialState, startMs: 0, endMs: frames.at(-1).pts } }
}

function offline({ frames, options }) {
  const engine = new Reconstructor(options)
  for (const { data, pts } of frames) engine.push(data, 640, 360, pts)
  return engine.finish().log
}

function forward({ frames, options }) {
  const state = options.initialState
  const fit = acquire(detectedFrame(frames[0].data), state, DEFAULT)
  if (!fit) return null
  const trial = new Trial(state, fit.pose, 0, new FreeTracker(state, fit.pose, DEFAULT, fit.camera), 'scan')
  for (const { data, pts } of frames.slice(1)) {
    trial.observe(detectedFrame(data), pts)
    if (trial.gap) break
  }
  trial.finish(options.endMs)
  return trial.record
}

function score(log, actions) {
  if (!log) return 'incomplete'
  const events = log.events.slice(1, -1)
  const moves = events.filter((e) => e.type === 'move')
  if (events.some((e) => e.type === 'pose') || moves.some((e, i) => e.move !== actions[i])) return 'wrong'
  return moves.length === actions.length && !events.some((e) => e.type === 'gap') ? 'exact' : 'incomplete'
}

console.log('Generated 640×360 only. Seed', seed, fps, 'fps')
if (free)
  console.log(
    long ? '50 turns ending solved' : 'Eight actions',
    'with variable duration and unsynchronized endpoints',
  )
for (const speed of long ? [4.5] : free ? [1, 2, 4.5] : [3, 5, 6]) {
  const measurements = {}
  for (let i = 0; i < (long ? 5 : free ? 4 : 8); i++) {
    const input = clip(speed)
    for (const run of [offline, forward]) {
      const report = (measurements[run.name] ??= {
        exact: 0,
        wrong: 0,
        incomplete: 0,
        videoMs: 0,
        wallMs: 0,
      })
      const start = performance.now()
      const log = run(input)
      report.wallMs += performance.now() - start
      report.videoMs += input.options.endMs
      const result = score(log, input.actions)
      report[result]++
      if (long)
        console.log(
          i,
          run.name,
          result,
          log?.events.filter((e) => e.type === 'move').length ?? 0,
          'of 50',
          log?.events.find((e) => e.type === 'gap')?.reason ?? '',
        )
      if (result === 'wrong') {
        console.log(run.name, 'wrong commitment', input.actions, log.events)
        process.exitCode = 1
      }
    }
  }
  console.log(speed, 'turns/s', measurements)
}
