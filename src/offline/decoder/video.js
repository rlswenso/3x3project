// Run one search over a recorded clip inside a worker.
import { detect } from '../../vision/detect.js'
import { SOLVED } from '../../cube.js'
import { decode, decodeRange } from '../media.js'
import { Decoder } from './decoder.js'
import { LATE_MS, ReverseLookback } from './lookback.js'
import { restingCamera } from './resting.js'
import { MAX_INTERVAL_MS, terminalRuns } from './recovery.js'
import { measure, rest, sampler, symbols } from '../../tracking/evidence.js'
import { classifier } from '../../vision/colors.js'
import { searchPace, searchProfile } from './profile.js'
import { trace } from './trace.js'

const SIDE = 1280
const LOCATE = 640
// Skip only repeats. Dropping unevenly spaced pictures loses fast turns.
const SPACING_MS = 7
const AFTER_MS = 300
// The cube rests uncovered for a moment after the hands leave it.
const REST_MS = 2500
const REPORT_MS = 1500

// A local failure to find the cube can be a tracking mistake. Only a
// featureless *entire* picture rules out a different camera location.
// Allow two RGB levels of codec variation. Never retain the picture.
export function featureless({ data }) {
  if (data.length < 4) return false
  for (let i = 4; i < data.length; i += 4) {
    if (
      Math.abs(data[i] - data[0]) > 2 ||
      Math.abs(data[i + 1] - data[1]) > 2 ||
      Math.abs(data[i + 2] - data[2]) > 2
    )
      return false
  }
  return true
}

export class BlankTail {
  observe(frame, pts, search) {
    const previous = this.previous
    this.previous = pts
    if (
      search.heldUntil == null ||
      previous == null ||
      pts <= previous ||
      pts - previous > MAX_INTERVAL_MS ||
      (this.from == null && previous !== search.at) ||
      !featureless(frame)
    ) {
      this.from = undefined
      return
    }
    this.from ??= previous
  }

  finish(endMs) {
    return this.previous >= endMs - MAX_INTERVAL_MS && this.from < endMs ? this.from : undefined
  }
}

// Hold out the last timed picture from camera acquisition for this check.
// Reproject the post-roll pose without fitting it to the test picture.
export function endView(frame, postRoll, pts, state, colors) {
  if (!postRoll || pts >= postRoll.pts || postRoll.pts - pts > MAX_INTERVAL_MS) return 'unknown'
  const faces = detect(frame.data, frame.width, frame.height)
  const read = sampler({ ...frame, faces }, classifier(colors))
  const { centers, seen, conflicts } = measure(postRoll.camera, read, symbols(state))(rest, true)
  if (centers < 2 || seen < 13) return 'unknown'
  return conflicts ? 'conflict' : 'matched'
}

function surface(maxSide) {
  const canvas = new OffscreenCanvas(1, 1)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  return (frame, rect) => {
    const w = rect?.[2] ?? frame.displayWidth
    const h = rect?.[3] ?? frame.displayHeight
    const scale = Math.min(1, maxSide / Math.max(w, h))
    const width = Math.max(2, 2 * Math.round((w * scale) / 2))
    const height = Math.max(2, 2 * Math.round((h * scale) / 2))
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
    // Start from opaque black. Otherwise a transparent picture keeps the
    // previous one, and a faint one is read back at almost full color.
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, width, height)
    if (rect) ctx.drawImage(frame, ...rect, 0, 0, width, height)
    else ctx.drawImage(frame, 0, 0, width, height)
    return { data: ctx.getImageData(0, 0, width, height).data, width, height }
  }
}

// Follow one search from its resting end. Forward starts at the scan. Backward
// starts from the resting cube after set-down and reads the clip in reverse, with
// negative times so that its own clock still increases.
export async function decodeSolve(blob, options, settings, crop, report = () => {}) {
  const began = performance.now()
  const profile = options.profileSearch === true ? searchProfile() : null
  const media = (fn) => (profile ? profile.media(fn) : fn)
  const { initialState, colors, startMs, endMs } = options
  const { backward = false, finalState = SOLVED, allowLookback = true, ...rest } = settings
  const origin = backward ? finalState : initialState
  const decoder = new Decoder({ initialState: origin, colors, options: rest })
  const large = surface(SIDE)
  const small = surface(LOCATE)
  const [first, last] = backward ? [-endMs, -startMs] : [startMs, endMs]
  let before = -Infinity
  let reported = performance.now()
  let frames = 0
  const blank = backward ? null : new BlankTail()
  const retry = backward && allowLookback ? new ReverseLookback(options) : null
  const missing = () =>
    Object.assign(new Error('The resting cube was never located'), { lookback: retry?.summary })
  let pace
  let postRoll
  let visible = 'unknown'
  const reading = () => {
    const result = trace(decoder.search, backward)
    if (backward && result) {
      result.endView = visible
      retry?.mark(result)
    }
    return result
  }

  const prepare = (frame, pts) => {
    const at = backward ? -pts : pts
    const rect = crop?.(pts, frame)
    const picture = { large: large(frame, rect) }
    if (at < first + LATE_MS) picture.small = small(frame, rect)
    return picture
  }
  const use = (picture, pts) => {
    const at = backward ? -pts : pts
    if (at > last + AFTER_MS || at - before < SPACING_MS) return
    before = at
    if (at < first || !decoder.camera) {
      // Use the existing large view only on fallback. The ordinary path
      // still prepares exactly the same pictures and stops at the same PTS.
      const earlier = !picture.small
      if (earlier && !retry?.accepts(pts)) throw missing()
      const view = picture.small ?? picture.large
      view.faces = detect(view.data, view.width, view.height)
      const camera = restingCamera(view, origin, colors)
      if (earlier && !retry.observe(pts, camera)) return
      if (!camera) return
      if (backward && pts > endMs) postRoll = { camera, pts }
      const { width: w, height: h } = picture.large
      const k = w / view.width
      const { x, y, s, f } = camera
      decoder.learn(picture.large, { ...camera, x: x * k, y: y * k, s: s * k, f: f * k, w, h })
      return
    }
    if (!decoder.search) {
      if (backward && picture.small) visible = endView(picture.small, postRoll, pts, origin, colors)
      decoder.begin(retry?.observedMs != null ? -retry.observedMs : Math.max(first, at - 17))
      if (profile) decoder.search.measurePhase = profile
      // The clock starts here, so the first picture counts without its preparation.
      pace = searchPace()
    }
    decoder.step(picture.large, at)
    blank?.observe(picture.large, at, decoder.search)
    frames++
    // A solve that ends as it starts has no length: its one picture is 0 / 0, the start.
    const covered = Math.max(0, Math.min(1, (at - first) / (last - first) || 0))
    pace.add(covered, decoder.search.heldUntil == null ? decoder.search.rows.length : null)
    if (performance.now() - reported < REPORT_MS) return
    reported = performance.now()
    report({
      covered,
      frames,
      profile: profile?.snapshot(frames),
      pace: pace.snapshot(),
      trace: reading(),
      lookback: retry?.summary,
    })
  }

  if (backward) {
    const range = { fromMs: Math.max(0, startMs - AFTER_MS), toMs: endMs + REST_MS }
    await decodeRange(blob, range, media(prepare), media(use))
  } else
    await decode(
      blob,
      media((frame, pts) => {
        if (pts <= endMs + AFTER_MS && pts - before >= SPACING_MS) use(prepare(frame, pts), pts)
      }),
      startMs,
    )
  if (!decoder.search) throw missing()
  const { learned } = decoder
  const result = reading()
  if (blank?.finish(endMs) != null) result.blankFrom = blank.from
  const loss = result.blind.findLast((b) => b.from < endMs && b.to > startMs)
  if (loss) result.terminal = terminalRuns(decoder.search.frames, backward, loss.to, endMs)
  return {
    trace: result,
    learned,
    frames,
    profile: profile?.snapshot(frames),
    pace: pace.snapshot(),
    lookback: retry?.summary,
    wallMs: performance.now() - began,
  }
}

/** Search one short span again, starting from what an earlier search knew. */
export async function decodeSpan(blob, options, settings, crop, report = () => {}) {
  const began = performance.now()
  const profile = options.profileSearch === true ? searchProfile() : null
  const media = (fn) => (profile ? profile.media(fn) : fn)
  const { backward = false, span, ...rest } = settings
  const { state, camera, learned, fromMs, toMs } = span
  const decoder = new Decoder({ initialState: state, colors: options.colors, options: rest })
  const large = surface(SIDE)
  let before = backward ? -camera.atMs : camera.atMs
  decoder.resume(learned, camera.camera, before)
  if (profile) decoder.search.measurePhase = profile
  let reported = began
  let frames = 0
  await decodeRange(
    blob,
    { fromMs, toMs, backward },
    media((frame, pts) => large(frame, crop?.(pts, frame))),
    media((picture, pts) => {
      const at = backward ? -pts : pts
      if (at - before < SPACING_MS) return
      before = at
      decoder.step(picture, at)
      frames++
      if (performance.now() - reported < REPORT_MS) return
      reported = performance.now()
      const done = (pts - fromMs) / (toMs - fromMs)
      report({ covered: backward ? 1 - done : done, frames, profile: profile?.snapshot(frames) })
    }),
  )
  return {
    trace: trace(decoder.search, backward),
    frames,
    profile: profile?.snapshot(frames),
    wallMs: performance.now() - began,
  }
}
