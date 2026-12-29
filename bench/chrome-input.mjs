// Node only. Keep case selection separate from the allowlist served at /input.
import { solveClip } from '../tests/fixtures/solve-clip.js'
import { cases, weakCases } from './cases.mjs'

export function chromeCase(id) {
  // The forty-turn cases do not fit the frame limit here.
  const weak = /^weak-10(-patch)?$/.test(id)
  const named = /^(warmup|visible|covered|late|undo|desk|lookback|lookback-grip)-(30|60)$/.exec(id)
  if (!named && !weak && (!/^\d+$/.test(id) || !cases[id]))
    throw Error(
      'Expected 0–23, weak-10, weak-10-patch or warmup, visible, covered, late, undo, desk, lookback or lookback-grip with -30 or -60',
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
  const input = {
    useCoordinator: !!named || weak,
    width,
    height,
    fps,
    times: times.map((t) => t + startMs),
    options: { initialState, colors, startMs, endMs: endMs + startMs, source: 'automatic' },
  }
  return { clip, input, warmup, finalHold, weak }
}
