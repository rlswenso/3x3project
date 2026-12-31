// Node only. Keep case selection separate from the allowlist served at /input.
import { solveClip } from '../tests/fixtures/solve-clip.js'
import { cases, weakCases } from './cases.mjs'

// Longer fixed clips. Only these may pass the usual 450 frames or 180 s.
// The two natural-length solves turn at an ordinary pace, not a fast one.
const ten = { moves: "R U F' y D' L U2 x' R F' D R2" }
const natural = { speed: 0.45, maxFrames: 1200, timeoutMs: 900000 }
const sequences = {
  'ten-30': { ...ten, fps: 30, maxFrames: 450, timeoutMs: 180000 },
  'ten-60': { ...ten, fps: 60, maxFrames: 450, timeoutMs: 360000 },
  // The fixture's own script: cross, pairs, two last-layer algorithms.
  'long-clean-30': { ...natural, seed: 901, turns: 50, moves: undefined, fps: 30 },
  // Three deliberate covers. The middle one hides no turn.
  'long-cover-30': {
    ...natural,
    seed: 911,
    fps: 30,
    moves:
      "F2 L' F2 L2 D2 F y U' R U R' U' R U ( R' ) U L' U L U' R U R' U2 R U' R' ( ) " +
      "U R U' R' U R' U R ( U2 ) R' U R' U' R' U' R' U R U R2",
  },
}

export function chromeCase(id) {
  const sequence = Object.hasOwn(sequences, id) ? sequences[id] : null
  // The forty-turn cases do not fit the frame limit here.
  const weak = /^weak-10(-patch)?$/.test(id)
  const named = /^(warmup|visible|covered|late|undo|desk|lookback|lookback-grip)-(30|60)$/.exec(id)
  if (!named && !sequence && !weak && (!/^\d+$/.test(id) || !cases[id]))
    throw Error(
      'Expected 0–23, ten-30, ten-60, long-clean-30, long-cover-30, weak-10, weak-10-patch or warmup, visible, covered, late, undo, desk, lookback or lookback-grip with -30 or -60',
    )
  const warmup = named?.[1] === 'warmup'
  const late = named?.[1] === 'late'
  const undo = named?.[1] === 'undo'
  const desk = ['desk', 'lookback'].includes(named?.[1])
  const retry = named?.[1]?.startsWith('lookback')
  const finalHold = late || undo || desk || retry ? 'visible' : warmup ? undefined : named?.[1]
  // Taking a turn back restores the stickers, so only the rest between the
  // two shows that either happened. The turn after them hides it again.
  const moves = undo ? "R U U' F" : late ? 'U2 R2 F' : 'U2 R2'
  const clip = solveClip(
    named
      ? {
          ...cases[0],
          moves,
          fps: Number(named[2]),
          finalHold,
          deskHold: desk,
          beforeLastMs: late ? 1000 : 0,
        }
      : sequence
        ? { ...cases[0], ...sequence }
        : (weakCases[id] ?? cases[id]),
  )
  const { initialState, colors, endMs, width, height, fps, times } = clip
  // Obscure the end and the entire post-roll, beyond the 600 ms
  // acquisition window. Keep the cut and the answer key in Node.
  if (retry) {
    const render = clip.render
    const from = endMs - 800
    clip.covers = [{ from, to: Math.round(endMs) }]
    clip.transitionMs = 0
    clip.render = (i) => {
      const data = render(i)
      if (times[i] >= from)
        for (let j = 0; j < data.length; j += 4) data[j] = data[j + 1] = data[j + 2] = 96
      return data
    }
  }
  const startMs = -times[0]
  // The longer 60 fps pair doubles the frame count and can exhaust all
  // three search stages. Give both members the same budget per frame.
  const { maxFrames, timeoutMs } = sequence ?? {
    maxFrames: 450,
    // The weak-seam cases run one serial pair of searches on larger pictures.
    timeoutMs: weak ? 280000 : finalHold ? 180000 * (fps / 30) : 180000,
  }
  const input = {
    useCoordinator: !!(named || sequence),
    width,
    height,
    fps,
    times: times.map((t) => t + startMs),
    options: { initialState, colors, startMs, endMs: endMs + startMs, source: 'automatic' },
  }
  return { clip, input, warmup, finalHold, sequence, weak, maxFrames, timeoutMs }
}
