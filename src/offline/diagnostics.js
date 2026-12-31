import { FACES, validate } from '../cube.js'
import { checkPalette, DEFAULT } from '../vision/colors.js'
import { MAX_AGE_MS } from './hands.js'

// Bounded millisecond buckets. The largest sample is tracked separately.
class Times {
  counts = new Uint32Array(1001)
  n = 0
  maxMs = 0
  over180Ms = 0
  add(ms) {
    if (!Number.isFinite(ms) || ms < 0) return
    this.n++
    this.maxMs = Math.max(this.maxMs, ms)
    if (ms > MAX_AGE_MS) this.over180Ms++
    this.counts[Math.min(Math.ceil(ms), this.counts.length - 1)]++
  }
  summary() {
    const { n, maxMs, over180Ms } = this
    let rank = Math.ceil(n * 0.95)
    let p95Ms = null
    for (let i = 0; rank > 0 && i < this.counts.length; i++) {
      rank -= this.counts[i]
      if (rank <= 0) p95Ms = i
    }
    return { n, maxMs, p95Ms, over180Ms }
  }
}

// Only numeric counters survive a preview. Presentation time, the video
// clock and encoded timestamps describe different parts of the pipeline.
export class AttemptMetrics {
  previews = 0
  missed = 0
  interruptions = 0
  staleChecks = 0
  callbackInterval = new Times()
  videoInterval = new Times()
  captureToCallback = new Times()
  presentationToCallback = new Times()
  observationInterval = new Times()
  decisionAge = new Times()
  lastObservation = -Infinity

  preview(now, { mediaTime, missed, captureTime, presentationTime }) {
    if (this.previews) {
      this.missed += missed ?? 0
      this.callbackInterval.add(now - this.lastCallback)
      this.videoInterval.add((mediaTime - this.lastVideo) * 1000)
    }
    this.lastCallback = now
    this.lastVideo = mediaTime
    if (captureTime > 0) this.captureToCallback.add(now - captureTime)
    if (presentationTime > 0) this.presentationToCallback.add(now - presentationTime)
    this.previews++
  }
  observation(at, finish) {
    this.observationInterval.add(at - this.lastObservation)
    this.lastObservation = at
    this.decisionAge.add(finish - at)
  }
  snapshot() {
    return {
      callbacks: this.previews,
      missedPresentations: this.missed,
      interruptions: this.interruptions,
      staleChecks: this.staleChecks,
      callbackInterval: this.callbackInterval.summary(),
      videoInterval: this.videoInterval.summary(),
      captureToCallback: this.captureToCallback.summary(),
      presentationToCallback: this.presentationToCallback.summary(),
      observationInterval: this.observationInterval.summary(),
      decisionAge: this.decisionAge.summary(),
    }
  }
}

// Separate from the strict replay log. Never serialize a device name,
// identifier, URL, image, landmark, worker, or capture object.
export function diagnostics(s) {
  return {
    version: 1,
    state: s.initial.state,
    colors: s.initial.colors ?? DEFAULT,
    fromMs: s.startMs,
    toMs: s.endMs,
    startMethod: s.method,
    finishMethod: s.source,
    track: s.trackSettings,
    delegate: s.handStats?.delegate,
    preview: s.metrics.snapshot(),
    handWorker: s.handStats,
    failedGPU: s.failedGPU,
    timer: s.timer.stats,
    beforeFallback: s.beforeFallback,
    desk: { searches: s.searches, rechecks: s.rechecks, exposureChecks: s.exposureChecks },
    recording: s.media,
    analysis: s.stats,
    processingMs: s.wallMs,
    refinement: s.refinement,
    edited: !!s.edited,
    events: s.log?.events,
  }
}

// A manual finish is stamped at the click, before the recorder stops, so it
// can fall just after the last recorded picture ends. Allow a little more
// than one picture at 30 a second, for a manual finish only; the timed result
// is kept as it was stamped. The lift must lie inside the video.
export const FINISH_SLACK_MS = 50
export const marksFit = (fromMs, toMs, durationMs, manual) =>
  Number.isFinite(fromMs) &&
  Number.isFinite(toMs) &&
  fromMs >= 0 &&
  fromMs < durationMs &&
  toMs > fromMs &&
  // The review screen shows seconds; 2.007 s read back is 2007.0000000000002 ms.
  toMs <= Math.max(Math.ceil(durationMs), manual ? durationMs + FINISH_SLACK_MS : 0) + 1e-6

// Use only the starting scan and timing marks. The worker reacquires the
// opening pose and reconstructs the path without any prior events or edits.
export function readAttempt(report, media) {
  const { version, state, colors, recording, fromMs, toMs, startMethod, finishMethod } = report ?? {}
  if (version !== 1 || validate(state)) throw Error('Invalid diagnostics version or starting state.')
  const channel = (n) => Number.isFinite(n) && n >= 0 && n <= 255
  if (
    !Array.isArray(colors) ||
    colors.length !== 6 ||
    !colors.every((rgb) => Array.isArray(rgb) && rgb.length === 3 && rgb.every(channel)) ||
    checkPalette(colors)
  )
    throw Error('Invalid scan colors.')
  // Decoded sample timestamps may have been rounded to microseconds.
  const matches = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1
  if (
    !recording ||
    !media ||
    !media.codec ||
    recording.codec !== media.codec ||
    !['width', 'height'].every(
      (key) => Number.isSafeInteger(media[key]) && media[key] > 0 && recording[key] === media[key],
    ) ||
    !matches(recording.durationMs, media.durationMs) ||
    (recording.rotation !== undefined && recording.rotation !== media.rotation) ||
    (recording.firstPtsMs !== undefined && !matches(recording.firstPtsMs, media.firstPtsMs))
  )
    throw Error('The video does not match this diagnostics file.')
  if (!marksFit(fromMs, toMs, media.durationMs, finishMethod !== 'automatic'))
    throw Error('Invalid lift or set-down time for this video.')
  return {
    initial: { state, colors: colors.map((rgb) => [...rgb]), pose: FACES, source: 'import' },
    startMs: fromMs,
    endMs: toMs,
    method: ['automatic', 'manual'].includes(startMethod) ? startMethod : 'import',
    source: finishMethod === 'automatic' ? 'automatic' : 'manual',
  }
}
