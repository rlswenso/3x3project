// Node only. Keep case selection separate from the allowlist served at /input.
import { solveClip } from '../tests/fixtures/solve-clip.js'
import { cases } from './cases.mjs'

export function chromeCase(id) {
  const named = /^(warmup|visible|covered)-(30|60)$/.exec(id)
  if (!named && (!/^\d+$/.test(id) || !cases[id]))
    throw Error('Expected 0–23 or warmup, visible or covered with -30 or -60')
  const warmup = named?.[1] === 'warmup'
  const finalHold = warmup ? undefined : named?.[1]
  const clip = solveClip(
    named ? { ...cases[0], moves: 'U2 R2', fps: Number(named[2]), finalHold } : cases[id],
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
