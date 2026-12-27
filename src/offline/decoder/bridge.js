// One unreadable second makes both searches carry a wrong state for the rest of
// the clip, although they still name the same turns at the same times. Find that
// span, so a much broader search can be spent on it alone. If the span joins the
// two states exactly, both readings make sense again from the scan to the end.
import { together } from './readings.js'

const MAX_MS = 7000

const name = (turn) =>
  turn.moves
    .map((m) => m.move)
    .sort()
    .join()
const same = (a, b) => name(a) === name(b) && together(a, b)

/**
 * The span between the turns both searches read alike at the start and at the
 * end. One agreed turn on each side is searched again, so that the broad search
 * begins and ends where the cube was followed well.
 */
export function disputed(forward, backward, { startMs, endMs, initialState, finalState }) {
  const { list: f } = forward
  const { list: b } = backward
  const most = Math.min(f.length, b.length)
  let head = 0
  while (head < most && same(f[head], b[head])) head++
  let tail = 0
  while (tail < most - head && same(f.at(-1 - tail), b.at(-1 - tail))) tail++
  // Everything has the same name, yet the states differ. No single span is to blame.
  if (head + tail === f.length && f.length === b.length) return null

  head = Math.max(0, head - 1)
  tail = Math.max(0, tail - 1)
  const stepOf = ({ list, trace }, i) => list[i]?.first ?? trace.steps.length
  const restAt = (side, i) => side.trace.rests?.[stepOf(side, i)]
  while (head && !restAt(forward, head)) head--
  while (tail && !restAt(backward, b.length - tail)) tail--
  const from = restAt(forward, head)
  const to = restAt(backward, b.length - tail)
  if (!from || !to) return null

  // Stop in the middle of a rest, clear of the turns on either side as both
  // readings timed them.
  const last = head ? [f[head - 1].to, b[head - 1].to] : null
  const next = tail ? [f[f.length - tail].from, b[b.length - tail].from] : null
  const fromMs = last ? Math.max(...last, (last[0] + from.atMs) / 2) : startMs
  const toMs = next ? Math.min(...next, (next[1] + to.atMs) / 2) : endMs
  if (!(toMs - fromMs > 0 && toMs - fromMs <= MAX_MS)) return null
  return {
    fromMs,
    toMs,
    states: [f[head]?.before ?? initialState, b[b.length - tail]?.before ?? finalState],
    cameras: [from, to],
    // Where the kept steps of each reading end and begin again.
    cuts: [
      [stepOf(forward, head), stepOf(forward, f.length - tail)],
      [stepOf(backward, head), stepOf(backward, b.length - tail)],
    ],
  }
}

/** What one direction read outside the span, with a new reading inside it. */
export function rejoin(trace, [end, begin], inside, { fromMs, toMs }, seenOnce) {
  const outside = ({ from, to }) => to <= fromMs || from >= toMs
  const poses = trace.poses.filter((p, i) => !i || p.atMs <= fromMs || p.atMs >= toMs)
  // Rest k belongs to the state after k steps. Only the two boundaries
  // and the unedited portions can reuse cameras from the original path.
  const count = inside.steps.length
  const rests = Array.from({ length: end + count + trace.steps.length - begin + 1 }, (_, k) => {
    if (k < end) return trace.rests?.[k] ?? null
    if (k > end + count) return trace.rests?.[begin + k - end - count] ?? null
    const boundary = k === end ? end : k === end + count ? begin : null
    return inside.rests?.[k - end] ?? (boundary == null ? null : (trace.rests?.[boundary] ?? null))
  })
  return {
    ...trace,
    rests,
    steps: [...trace.steps.slice(0, end), ...inside.steps, ...trace.steps.slice(begin)],
    poses: [...poses, ...inside.poses.slice(1)].sort((p, q) => p.atMs - q.atMs),
    // Turns that only one direction could read inside the span stay unconfirmed.
    blind: [
      ...(trace.blind ?? []).filter(outside),
      ...(inside.blind ?? []),
      ...(seenOnce ? [{ from: fromMs, to: toMs }] : []),
    ],
  }
}
