// Describe what a search currently believes, without its thousands of rivals.
import { checkpoints, CLEAR_MS, MAX_INTERVAL_MS } from './recovery.js'
import { closestPose } from '../../tracking/pose.js'

const HOLD_MS = 100
// Tolerate short fluctuations during turns, then require a sustained view.
const SEEN = 3
const BLIND_MS = 120

/** Stretches in which the cube was covered or the pictures are missing. */
export function blindSpans(frames) {
  const spans = []
  let last = frames[0]?.atMs
  let lost = false
  let clear = 0
  let first
  let previous
  for (const { atMs, seen = SEEN } of frames) {
    if (atMs <= previous) continue
    if (atMs - previous > MAX_INTERVAL_MS) clear = 0
    previous = atMs
    if (atMs - last > BLIND_MS) lost = true
    if (seen < SEEN) {
      clear = 0
      continue
    }
    if (lost) {
      // A brief glimpse in the middle of a cover cannot close it.
      if (!clear) first = atMs
      if (++clear < 3 || atMs - first < CLEAR_MS) continue
      spans.push({ from: last, to: first })
      lost = false
      clear = 0
    }
    last = atMs
  }
  if (lost) spans.push({ from: last, to: frames.at(-1).atMs })
  return spans
}

/** The leading explanation of a search so far, on the clip's own clock. */
export function trace(search, backward = false) {
  const { nodes } = search
  const leader = search.frames.at(-1)?.leaders[0]
  if (!leader) return null
  const path = search.path(leader.node)
  const rested = new Map()
  const places = new Map()
  const poses = []
  let pose, next
  for (const { atMs, leader: own, camera } of search.along(path)) {
    if (!own.slot) {
      rested.set(own.node, atMs)
      places.set(own.node, { atMs, camera })
    }
    const seen = closestPose(camera, pose)
    if (!pose) {
      poses.push({ atMs, pose: (pose = seen) })
      continue
    }
    if (seen === pose) next = null
    else if (seen !== next?.pose) next = { pose: seen, atMs }
    else if (atMs - next.atMs >= HOLD_MS) {
      poses.push(next)
      pose = next.pose
      next = null
    }
  }
  const steps = path.map((n) => {
    const { face, prime, parent, to } = nodes[n]
    return { face, prime, from: rested.get(parent) ?? nodes[parent].to, to }
  })
  const checks = checkpoints(search.frames, backward)
  const end = search.heldUntil ?? search.at
  const blind = blindSpans(
    search.heldUntil == null ? search.frames : [...search.frames, { atMs: end, seen: 0 }],
  )
  // The last resting view with this many turns done. A later search can resume there.
  const rests = [0, ...path].map((n) => places.get(n) ?? null)
  if (!backward) return { steps, poses, blind, checks, rests, from: nodes[0].to, to: end }
  // Backward pictures carry negative times. A turn seen in reverse is its
  // inverse, and a pose lasts until the change that ended it in reverse.
  return {
    steps: steps
      .map(({ face, prime, from, to }) => ({ face, prime: 1 - prime, from: -to, to: -from }))
      .reverse(),
    poses: poses
      .map(({ pose }, i) => ({ pose, atMs: i + 1 < poses.length ? -poses[i + 1].atMs : -search.at }))
      .reverse(),
    checks,
    blind: blind.map(({ from, to }) => ({ from: -to, to: -from })).reverse(),
    rests: rests.map((r) => r && { ...r, atMs: -r.atMs }).reverse(),
    from: -end,
    to: -nodes[0].to,
  }
}
