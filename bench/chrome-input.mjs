// Node only. Keep case selection separate from the allowlist served at /input.
import { solveClip } from '../tests/fixtures/solve-clip.js'
import { cases } from './cases.mjs'

export function chromeCase(id) {
  const named = /^(warmup|visible|covered|late)-(30|60)$/.exec(id)
  if (!named && (!/^\d+$/.test(id) || !cases[id]))
    throw Error('Expected 0–23 or warmup, visible, covered or late with -30 or -60')
  const warmup = named?.[1] === 'warmup'
  const late = named?.[1] === 'late'
  const finalHold = late ? 'visible' : warmup ? undefined : named?.[1]
  const moves = late ? 'U2 R2 F' : 'U2 R2'
  const clip = solveClip(
    named
      ? { ...cases[0], moves, fps: Number(named[2]), finalHold, beforeLastMs: late ? 1000 : 0 }
      : cases[id],
  )
  const { initialState, colors, endMs, width, height, fps, times } = clip
  const startMs = -times[0]
  const input = {
    useCoordinator: !!named,
    width,
    height,
    fps,
    times: times.map((t) => t + startMs),
    options: { initialState, colors, startMs, endMs: endMs + startMs, source: 'automatic' },
  }
  return { clip, input, warmup, finalHold }
}
