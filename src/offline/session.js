import { acquire } from '../tracking/acquire.js'
import { closestPose, dot, locate } from '../tracking/pose.js'
import { clear, measure, rest, sampler, symbols } from '../tracking/evidence.js'
import { surfaces } from '../tracking/surfaces.js'
import { FACES } from '../cube.js'
import { normals } from '../geometry.js'
import { classifier, DEFAULT } from '../vision/colors.js'
import { detect } from '../vision/detect.js'
import { Capture, inspect } from './media.js'
import { HandFrames, MAX_AGE_MS } from './hands.js'
import { AttemptMetrics, marksFit } from './diagnostics.js'
import { DeskTimer } from './timing.js'
import { deskEvidence } from './desk-match.js'
import { draftLog, readLog } from './record.js'
import { Analysis } from './analysis.js'

const STAGE = {
  search: 'Searching from both ends · ',
  span: 'Rechecking an unclear moment · ',
  deeper: 'Searching more broadly · ',
}

// The camera stays owned by the page. Each attempt owns exactly one
// temporary clip and at most one recorder or background analysis job.
export class Solve {
  constructor(initial, notify, stream = null, warm = null) {
    this.initial = structuredClone(initial)
    this.notify = notify
    this.stream = stream
    this.timer = new DeskTimer()
    this.phase = 'prepare'
    this.hint = 'Set the cube down with two adjacent faces visible.'
    this.start = null
    // When the cube left the desk, while the lift is not yet confirmed.
    this.since = null
    this.elapsed = null
    this.epoch = null
    this.warning = ''
    this.matchedAt = -Infinity
    this.classify = classifier(initial.colors ?? DEFAULT)
    this.labels = symbols(initial.state)
    // The pose last matched, also with the cube already in the hands. The
    // initial pose keeps the one from before the hands went to the cube.
    this.pose = initial.pose
    this.rechecks = 0
    this.exposureChecks = 0
    this.searches = 0
    this.metrics = new AttemptMetrics()
    this.ignoreThrough = -Infinity
    // Data gathering: end with the recording and leave the analysis to a click.
    this.hold = false
    if (stream) {
      const { width, height, frameRate, resizeMode } = stream.getVideoTracks()[0]?.getSettings?.() ?? {}
      this.trackSettings = { width, height, frameRate, resizeMode }
      this.hint = 'Loading local hand detector…'
      this.connectHands(warm)
    }
  }
  get needsFrames() {
    return ['prepare', 'record', 'ready', 'running'].includes(this.phase)
  }
  // The clock to show, from a candidate start until the lift is confirmed.
  clock(now) {
    const from = this.start ?? this.since
    return this.elapsed ?? (this.needsFrames && from != null ? Math.max(0, now - from) : 0)
  }
  get matched() {
    return performance.now() - this.matchedAt <= 200
  }
  get recording() {
    return !!this.capture
  }
  // With a recording, a diagnostics file must be able to reopen it. That takes
  // its details and an interval that was timed or marked, not the defaults
  // of the trim form. Before a recording exists it is a preview snapshot.
  get savable() {
    if (this.phase === 'stopping') return false
    if (!this.blob) return true
    // The same interval check as reopening, so that no offered pair is refused later.
    return (
      !!this.media &&
      this.elapsed != null &&
      marksFit(this.startMs, this.endMs, this.media.durationMs, this.source !== 'automatic')
    )
  }
  update(phase, hint = '') {
    if (this.closed) return
    // A candidate start belongs to Ready, however the attempt leaves it.
    if (phase !== 'ready') this.since = null
    this.phase = phase
    this.hint = hint
    this.notify()
  }

  connectHands(warm) {
    this.handFrames = HandFrames.connect(
      (...args) => this.observe(...args),
      () => this.handFailure(),
      warm,
    )
    this.handStats = this.handFrames.stats
  }
  handFailure() {
    this.handFrames = null
    // Never infer motion across two different ways of locating the hands.
    this.beforeFallback = this.timer.stats
    this.timer = new DeskTimer()
    if (this.start != null) {
      this.handStats.interruptedDuringSolve = true
      this.timer.start(this.start)
      this.warning = 'Hand detector interrupted. Use Finish manually.'
    } else {
      if (this.epoch != null) this.timer.arm(performance.now())
      if (this.handStats.delegate === 'GPU') {
        this.failedGPU = this.handStats
        this.connectHands()
        this.update('prepare', 'Switching to local CPU hand detection…')
        return
      }
      this.warning = 'Hand model unavailable. Using color detection on a neutral mat.'
    }
    this.update(
      this.start == null ? 'prepare' : 'running',
      this.start == null ? 'Show the cube and both hands.' : '',
    )
  }
  preview(now, meta) {
    this.metrics.preview(now, meta)
    if (!this.handFrames) return true
    if (this.handFrames.closed) return false
    if (this.handFrames.ready) return true
    this.handStats.waitingForModel++
    return false
  }
  // requestVideoFrameCallback can stop altogether. Don't leave Ready
  // displayed indefinitely or accept results from before an interruption.
  expire(now, interrupted = false) {
    if (!this.needsFrames || this.closed) return
    const limit = this.timer.patience
    if (!interrupted && (this.phase !== 'ready' || now - this.metrics.lastObservation <= limit)) return
    this.ignoreThrough = now
    this.metrics.interruptions++
    this.matchedAt = -Infinity
    this.wasMatched = false
    const reason =
      this.start == null
        ? 'Waiting for a fresh view of the cube and hands.'
        : 'Camera interrupted. Use Finish manually.'
    const { phase, hint } = this.timer.interrupt(reason)
    this.update(phase, hint)
  }
  frame(data, width, height, now) {
    if (this.handFrames) return this.handFrames.send(data, width, height, now)
    this.observe(data, width, height, now)
  }
  deskAnchor(data, width, height, now) {
    const camera = this.camera
    const frame = { data, width, height, faces: [] }
    const { state } = this.initial
    const colors = this.initial.colors ?? DEFAULT
    const brightMatch = (p) => {
      if (!deskEvidence(frame, p, this.classify, this.labels, colors)) return false
      this.exposureChecks++
      return true
    }
    // A stationary cube doesn't need a new grid fit on every frame. Test
    // the actual stickers in this image at the last verified projection.
    // Reacquire geometry on any conflict, discontinuity or scale change.
    if (
      camera?.w === width &&
      camera.h === height &&
      now > this.matchedAt &&
      now - this.matchedAt <= MAX_AGE_MS &&
      (clear(measure(camera, sampler(frame, this.classify), this.labels)(rest, true)) ||
        brightMatch(camera))
    ) {
      this.rechecks++
    } else {
      this.searches++
      frame.faces = detect(data, width, height)
      frame.surface = surfaces(frame, this.classify, state, camera)
      const fit = acquire(frame, state, colors, camera)
      const measured = fit?.camera ?? locate(frame.faces, this.classify, width, height, camera)
      if (!fit && !brightMatch(measured)) return
      this.camera = measured
      this.pose = fit?.pose ?? closestPose(measured)
    }
    this.matchedAt = now
    const { x, y, s, z } = this.camera
    // How steeply the camera looks down on the cube, as a sine.
    return { x, y, size: 3 * s, slope: dot(z, normals[FACES.indexOf(this.pose[0])]) }
  }
  // Only establish a desk anchor before lift. Once started, never ask the
  // pose recognizer to follow a solve on the preview thread.
  observe(data, width, height, now, hands) {
    if (
      !this.needsFrames ||
      this.closed ||
      now <= this.ignoreThrough ||
      (this.start != null && now < this.start)
    )
      return
    const anchor = this.start == null ? this.deskAnchor(data, width, height, now) : undefined
    if (this.stream && performance.now() - now > MAX_AGE_MS) {
      this.metrics.staleChecks++
      if (anchor) this.matchedAt = -Infinity
      return
    }
    const { phase, hint, atMs, sinceMs } = this.timer.read(data, width, height, now, anchor, hands)
    if (anchor && phase !== 'start' && !this.timer.lifting) this.initial.pose = this.pose
    const pending = this.since != null
    this.since = sinceMs ?? null
    this.metrics.observation(now, performance.now())
    if (phase === 'record' && !this.capture) return this.record()
    if (phase === 'start' && this.epoch != null) return this.begin(atMs, 'automatic')
    if (phase === 'finish') return this.finish(atMs, 'automatic')
    const matched = this.matched
    // Short disagreements about the best setup advice should not move
    // the controls. Never delay a phase change, a clock that starts or stops
    // running ahead of the start, or the manual controls.
    if (
      this.phase !== phase ||
      this.hint === hint ||
      pending !== (this.since != null) ||
      this.metrics.decisionAge.n === 1
    )
      this.advice = null
    else if (this.advice?.hint !== hint) this.advice = { hint, since: now }
    const nextHint = this.advice && now - this.advice.since < 160 ? this.hint : hint
    if (this.hint !== nextHint || this.phase !== phase || matched !== this.wasMatched) {
      this.wasMatched = matched
      this.update(phase, nextHint)
    }
  }

  async record() {
    if (this.capture || this.closed || !this.matched || !this.stream) return
    try {
      this.capture = new Capture(this.stream, (error) => this.failure(error))
      this.update('record', 'Starting local recording…')
      const epoch = await this.capture.start()
      if (this.closed) return
      this.epoch = epoch
      this.timer.arm(performance.now())
      this.notify()
    } catch (error) {
      this.failure(error)
    }
  }
  begin(at, method) {
    if (
      this.start != null ||
      this.epoch == null ||
      !this.needsFrames ||
      (method === 'manual' && !this.matched)
    )
      return
    this.start = Math.max(this.epoch, at)
    this.startMs = this.start - this.epoch
    this.method = method
    if (method === 'manual') {
      this.timer.start(at)
      this.initial.pose = this.pose
    }
    this.update('running', 'Set the cube down near its starting spot and move both hands clear.')
  }

  async markLater() {
    if (!this.needsFrames || this.epoch == null || this.start != null) return
    // A missed automatic lift must not strand a recording once the
    // physical state no longer matches the original scan.
    this.handFrames?.close()
    this.update('stopping', 'Finalizing the local recording…')
    try {
      const blob = await this.capture.stop()
      if (this.closed) return
      this.capture = this.stream = null
      await this.load(blob, false)
    } catch (error) {
      this.failure(error)
    }
  }

  async finish(at, source) {
    if (this.phase !== 'running') return
    this.elapsed = Math.max(0, Math.round(at - this.start))
    this.endMs = this.startMs + this.elapsed
    this.source = source
    this.handFrames?.close()
    this.update('stopping', 'Finalizing the local recording…')
    if (!this.capture) return this.failure(new Error(this.warning || 'No recording.'))
    try {
      const blob = await this.capture.stop()
      if (this.closed) return
      this.capture = this.stream = null
      this.blob = blob
      if (this.hold) return this.keep()
      this.readDetails()
      this.analyze()
    } catch (error) {
      this.failure(error)
    }
  }
  // A pair saved before the analysis answers needs the recording details to
  // be reopened. Read only the container, beside the worker, and never
  // replace what the analysis measured.
  async readDetails() {
    const { blob } = this
    // The analysis reports an unreadable recording.
    const info = await inspect(blob).catch(() => null)
    if (!info || this.media || this.blob !== blob) return
    this.media = info
    this.notify()
  }
  async keep() {
    this.update('held', 'Reading the recording…')
    await this.readDetails()
    if (this.phase !== 'held') return
    this.kept = true
    this.update(
      'held',
      this.savable
        ? 'Recorded, not analyzed. Save the recording, then start the next solve.'
        : 'These times do not fit the video, or it cannot be read. Save it, but it may not reopen.',
    )
  }
  failure(error) {
    if (this.closed) return
    this.capture?.discard()
    this.capture = this.stream = null
    this.warning = error.message || 'Could not record this solve.'
    if (this.phase === 'running') {
      // A codec failure does not destroy either timing endpoint.
      this.notify()
      return
    }
    this.handFrames?.close()
    if (this.elapsed == null) return this.update('failed', 'Restart preparation or choose another camera.')
    this.unresolved(this.warning)
  }
  interrupted() {
    this.matchedAt = -Infinity
    if (this.start == null && this.needsFrames) this.failure(new Error('Camera closed before lift.'))
    else if (this.phase === 'running') {
      this.handFrames?.close()
      this.warning = 'Camera closed. Time continues until manual finish.'
      this.notify()
    }
  }

  async load(blob, imported = true) {
    this.blob = blob
    this.imported = imported
    this.update('opening', 'Checking local file…')
    try {
      const info = await inspect(blob)
      if (this.closed) return
      this.media = info
      this.method = imported ? 'import' : 'manual'
      this.source = 'manual'
      this.startMs = 0
      this.endMs = Math.round(info.durationMs)
      this.update(
        'trim',
        'Mark lift and set-down on the original timeline. Check for slow motion before timing.',
      )
    } catch (error) {
      this.failure(error)
    }
  }
  trim(startMs, endMs) {
    // Retiming a solve that has a log makes its finish manual, below.
    if (!marksFit(startMs, endMs, this.media.durationMs, !!this.log || this.source !== 'automatic'))
      throw Error('Choose lift before set-down within this clip.')
    if (this.log) {
      this.method = this.source = 'manual'
      this.stats = null
      this.media = { ...this.media, frames: null }
    }
    this.startMs = startMs
    this.endMs = endMs
    this.elapsed = Math.round(endMs - startMs)
    if (this.hold) this.keep()
    else this.analyze()
  }
  analyze(checkpoints = []) {
    if (!this.blob || this.worker || this.closed) return
    this.hold = this.edited = false
    this.stats = this.refinement = this.wallMs = null
    if (this.media) {
      // Keep what identifies the recording, not the last run's measurements.
      const { durationMs, firstPtsMs, width, height, rotation, codec } = this.media
      this.media = { durationMs, firstPtsMs, width, height, rotation, codec }
    }
    this.log = null
    this.checkpoints = checkpoints
    this.update('analysis', 'Analyzing locally…')
    try {
      const worker = new Analysis()
      this.worker = worker
      worker.onmessage = ({ data }) => {
        if (this.worker !== worker) return
        if (data.progress != null)
          return this.update(
            'analysis',
            (STAGE[data.stage] ??
              (data.maxSide > 640 ? 'Rechecking at higher resolution · ' : 'Analyzing locally · ')) +
              data.progress +
              '%',
          )
        this.stopWorker()
        if (data.error) return this.unresolved(data.error)
        try {
          this.media = data.media
          this.stats = data.stats
          this.refinement = data.refinement
          this.wallMs = data.wallMs
          this.review(readLog(data.log))
        } catch (error) {
          this.unresolved(error.message)
        }
      }
      worker.onerror = (event) => {
        if (this.worker === worker)
          this.unresolved(event.message || 'Analysis worker unavailable. Restart the local server.')
      }
      worker.postMessage({
        blob: this.blob,
        options: {
          initialState: this.initial.state,
          initialPose: this.imported ? null : this.initial.pose,
          initialSource: this.initial.source,
          colors: this.initial.colors ?? DEFAULT,
          startMs: this.startMs,
          endMs: this.endMs,
          source: this.source,
          checkpoints,
        },
      })
    } catch (error) {
      this.unresolved(error.message)
    }
  }
  stopWorker() {
    this.worker?.terminate()
    this.worker = null
  }
  // A late cancel keeps the turns already confirmed.
  cancelAnalysis() {
    if (!this.worker?.settle()) this.unresolved('Analysis canceled')
  }
  unresolved(reason) {
    this.stopWorker()
    this.review(draftLog(this.initial, this.elapsed, this.source, reason), reason)
  }
  review(log, reason = '') {
    this.log = log
    if (this.method) log.events[0].timing = this.method
    this.elapsed = log.elapsedMs
    this.cursor = log.events.length - 1
    this.update('review', reason)
  }
  close() {
    this.handFrames?.close()
    this.closed = true
    this.since = null
    this.stopWorker()
    this.capture?.discard()
    this.capture = this.stream = this.blob = null
  }
}
