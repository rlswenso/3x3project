// Local video only. A session owns every stream, callback and listener it opens.
// The recognizer must finish updating its model synchronously inside onFrame.
export const STALL_MS = 120
// Two 30 fps frame periods plus one display refresh of scheduling jitter.
const SINGLE_SKIP_MS = 85

// A single compositor skip may be checked against the next real pixels.
// Keep the trial event stable, but say which prerequisite failed in stats.
function skipBlocker(session, missed, gapMs, mediaGapMs, enabled, stalled) {
  if (stalled) return 'Frame interval exceeded ' + STALL_MS + ' ms'
  if (missed !== 1) return missed + ' consecutive frames missed'
  if (!enabled) return 'Stationary check disabled'
  if (!session.native) return 'No compositor timing'
  if (session.cleanFrames < 2) return 'Fewer than two uninterrupted callbacks before the skip'
  if (!(mediaGapMs > 0)) return 'Missing or non-advancing video timestamp'
  if (gapMs > SINGLE_SKIP_MS) return 'Callback interval exceeded ' + SINGLE_SKIP_MS + ' ms'
  if (mediaGapMs > SINGLE_SKIP_MS) return 'Video interval exceeded ' + SINGLE_SKIP_MS + ' ms'
  return null
}

function skipDetail(reason, gapMs, mediaGapMs) {
  const video = Number.isFinite(mediaGapMs) ? mediaGapMs.toFixed(1) + ' ms' : 'unavailable'
  return `${reason} (callback ${gapMs.toFixed(1)} ms, video ${video})`
}

function stopTracks(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

function cameraError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera blocked. Allow access in browser and macOS settings, then retry.'
    case 'NotFoundError':
      return 'No camera found. Connect a camera and retry.'
    case 'NotReadableError':
      return 'Camera unavailable. Close other camera apps and retry.'
    case 'AbortError':
      return 'Camera interrupted. Open it again.'
    default:
      return 'Could not start the camera. Check camera access and retry.'
  }
}

class Metrics {
  constructor(start) {
    this.start = start
    this.delivered = this.callbacks = this.processed = this.within150 = this.stalls = 0
    this.bridgedSkips = 0
    this.lastSkipReason = null
    this.latencies = new Map()
    this.latencyOrigin = this.method = 'pending'
    this.clearRecent()
  }

  clearRecent() {
    this.recent = []
    this.lastPoseAt = null
  }

  trim(now) {
    while (this.recent.length && this.recent[0].at <= now - 1000) this.recent.shift()
  }

  record(finish, begin, presentationTime, pose) {
    const presented =
      Number.isFinite(presentationTime) && presentationTime >= 0 && presentationTime <= begin
    const origin = presented ? 'presentation' : 'callback'
    if (this.latencyOrigin === 'pending') this.latencyOrigin = origin
    else if (this.latencyOrigin !== origin) this.latencyOrigin = 'mixed'
    const sourceTime = presented ? presentationTime : begin
    const latency = finish - sourceTime
    this.processed++
    if (latency <= 150) this.within150++
    const bucket = Math.ceil(latency * 10)
    this.latencies.set(bucket, (this.latencies.get(bucket) ?? 0) + 1)
    // Count completed measurements, never display refreshes. Age includes
    // processing time and keeps increasing through losses and stalls.
    this.trim(finish)
    this.recent.push({ at: finish, pose })
    if (pose !== 'none') this.lastPoseAt = sourceTime
  }

  p95() {
    let rank = Math.ceil(this.processed * 0.95)
    for (const bucket of [...this.latencies.keys()].sort((a, b) => a - b)) {
      rank -= this.latencies.get(bucket)
      if (rank <= 0) return bucket / 10
    }
    return null
  }

  snapshot(now) {
    this.trim(now)
    let poseFps = 0,
      pairedPoseFps = 0
    for (const { pose } of this.recent) {
      if (pose !== 'none') poseFps++
      if (pose === 'paired') pairedPoseFps++
    }
    const { delivered, callbacks, processed, within150, stalls, method, latencyOrigin } = this
    const durationMs = now - (this.start ?? now)
    const fps = (count) => (durationMs > 0 ? (count * 1000) / durationMs : 0)
    return {
      durationMs,
      method,
      latencyOrigin,
      delivered,
      callbacks,
      processed,
      skipped: delivered - processed,
      bridgedSkips: this.bridgedSkips,
      lastSkipReason: this.lastSkipReason,
      stalls,
      within150,
      p95Ms: this.p95(),
      deliveredFps: fps(delivered),
      callbackFps: fps(callbacks),
      processedFps: fps(processed),
      recentProcessedFps: this.recent.length,
      poseFps,
      pairedPoseFps,
      poseAgeMs: this.lastPoseAt == null ? null : now - this.lastPoseAt,
    }
  }
}

// Older browsers may have no compositor callback. Never count display refreshes
// alone as frames. Media time is only a proxy when no frame counters exist.
function fallbackFrame(video) {
  if (video.readyState < 2) return null
  const quality = video.getVideoPlaybackQuality?.()
  const count = quality?.totalVideoFrames - quality?.droppedVideoFrames
  const frame = { mediaTime: video.currentTime }
  if (count > 0) frame.presentedFrames = count
  return frame
}

export class Camera {
  constructor(
    videoElement,
    { onFrame, onStatus = () => {}, onLoss = () => {}, verifySingleSkip = false },
    host = globalThis,
  ) {
    this.video = videoElement
    this.onFrame = onFrame
    this.onStatus = onStatus
    this.onLoss = onLoss
    this.verifySingleSkip = verifySingleSkip
    this.host = host
    this.status = 'closed'
    this.session = null
    this.metrics = new Metrics(null)
  }

  resetStats() {
    this.metrics = new Metrics(this.host.performance.now())
  }

  stats() {
    return this.metrics.snapshot(this.host.performance.now())
  }

  setStatus(status, message) {
    this.status = status
    this.onStatus(status, message)
  }

  open(deviceId) {
    if (this.session) return this.session.ready
    const session = { deviceId, abort: new AbortController(), dropUntil: 0, cleanFrames: 0 }
    this.session = session
    const { signal } = session.abort
    this.host.addEventListener('pagehide', () => this.close(), { signal })
    this.host.document.addEventListener(
      'visibilitychange',
      () => {
        if (this.host.document.hidden) {
          session.cleanFrames = 0
          this.onLoss('Tab hidden')
        }
      },
      { signal },
    )
    this.setStatus('opening', 'Waiting for camera access')
    session.ready = this.connect(session)
    return session.ready
  }

  async connect(session) {
    const media = this.host.navigator.mediaDevices
    if (!media?.getUserMedia) {
      this.end('error', 'Camera unavailable. Use localhost in a browser with camera support.')
      return false
    }
    try {
      const stream = await media.getUserMedia({
        video: {
          ...(session.deviceId
            ? { deviceId: { exact: session.deviceId } }
            : { facingMode: { ideal: 'user' } }),
          // Leave height free. Requesting both dimensions can make Chrome
          // crop a taller source even with a preference for native frames.
          width: { ideal: 1280 },
          frameRate: { ideal: 60 },
          resizeMode: { ideal: 'none' },
        },
        audio: false,
      })
      if (session !== this.session) {
        stopTracks(stream)
        return false
      }
      session.stream = stream
      const { signal } = session.abort
      const disconnect = () => {
        this.onLoss('Camera disconnected')
        if (session === this.session) this.end('error', 'Camera disconnected. Reconnect and open it again.')
      }
      const tracks = stream.getVideoTracks()
      if (!tracks.length || tracks.some((track) => track.readyState === 'ended')) {
        disconnect()
        return false
      }
      session.tracks = tracks
      for (const track of tracks) {
        track.addEventListener('ended', disconnect, { signal })
        track.addEventListener(
          'mute',
          () => {
            session.cleanFrames = 0
            this.onLoss('Camera muted')
          },
          { signal },
        )
      }
      stream.addEventListener('inactive', disconnect, { signal })
      this.video.addEventListener('error', disconnect, { signal })
      this.video.muted = true
      this.video.playsInline = true
      this.video.srcObject = stream
      await this.video.play()
      if (session !== this.session) return false
      session.native = typeof this.video.requestVideoFrameCallback === 'function'
      session.lastAt = this.host.performance.now()
      this.metrics.start ??= session.lastAt
      this.schedule(session)
      session.watch = this.host.setInterval(() => {
        if (session === this.session && this.host.performance.now() - session.lastAt > STALL_MS) {
          this.stall(session)
        }
      }, 40)
      this.setStatus('live', 'Camera live')
      return true
    } catch (error) {
      if (session === this.session) this.end('error', cameraError(error))
      return false
    }
  }

  close() {
    if (this.session) this.end('closed', 'Camera closed')
    else if (this.status !== 'closed') this.setStatus('closed', 'Camera closed')
  }

  end(status, message) {
    const session = this.session
    this.session = null
    this.metrics.clearRecent()
    session.abort.abort()
    if (session.watch != null) this.host.clearInterval(session.watch)
    if (session.request != null) {
      if (session.native) this.video.cancelVideoFrameCallback?.(session.request)
      else this.host.cancelAnimationFrame(session.request)
    }
    stopTracks(session.stream)
    if (session.stream && this.video.srcObject === session.stream) {
      this.video.pause()
      this.video.srcObject = null
    }
    this.setStatus(status, message)
  }

  simulateDrop(ms = 500) {
    if (this.status !== 'live' || !Number.isFinite(ms) || ms <= 0) return false
    this.session.dropUntil = this.host.performance.now() + ms
    this.session.dropReported = false
    return true
  }

  stall(session) {
    if (session.stalled) return
    session.cleanFrames = 0
    session.stalled = true
    this.metrics.stalls++
    this.onLoss('Frame interval exceeded ' + STALL_MS + ' ms')
  }

  schedule(session) {
    const receive = (_, metadata) => {
      if (session !== this.session) return
      try {
        this.schedule(session)
        const frame = session.native ? metadata : fallbackFrame(this.video)
        if (frame) this.process(session, frame)
      } catch {
        this.onLoss('Frame processing failed')
        if (session === this.session)
          this.end('error', 'Could not process a frame. Close and reopen the camera.')
      }
    }
    session.request = session.native
      ? this.video.requestVideoFrameCallback(receive)
      : this.host.requestAnimationFrame(receive)
  }

  process(session, frame) {
    const begin = this.host.performance.now()
    const { presentedFrames, mediaTime, presentationTime } = frame
    const counted = Number.isFinite(presentedFrames)
    if (
      !session.native &&
      (counted ? presentedFrames === session.lastCount : mediaTime === session.lastMediaTime)
    )
      return

    const metrics = this.metrics
    const missed =
      counted && session.lastCount != null ? Math.max(0, presentedFrames - session.lastCount - 1) : 0
    const gapMs = begin - session.lastAt
    const mediaGapMs = (mediaTime - session.lastMediaTime) * 1000
    session.lastAt = begin
    session.lastMediaTime = mediaTime
    session.lastCount = presentedFrames
    metrics.method = session.native ? 'video-frame' : counted ? 'playback-quality' : 'media-time'
    metrics.callbacks++
    metrics.delivered += 1 + missed
    // One short, isolated compositor miss can be checked against the next
    // real pixels. A stall, diagnostic, missing media clock or another skip
    // is never eligible. The skipped frame always stays in the counters.
    const meta = { ...frame, gapMs, missed }
    const stalled = session.stalled || gapMs > STALL_MS || mediaGapMs > STALL_MS
    const reason = 'Missed ' + missed + ' presented frame(s)'
    const blocker =
      missed && skipBlocker(session, missed, gapMs, mediaGapMs, this.verifySingleSkip, stalled)
    if (missed) metrics.lastSkipReason = skipDetail(blocker || 'Frame withheld', gapMs, mediaGapMs)
    if (stalled) this.stall(session)
    else if (blocker) this.onLoss(reason, blocker)
    session.cleanFrames = stalled || missed ? 0 : session.cleanFrames + 1
    session.stalled = false
    if (begin < session.dropUntil) {
      session.cleanFrames = 0
      if (!session.dropReported) this.onLoss('Test drop • frames withheld')
      session.dropReported = true
      return
    }
    if (this.host.document.hidden || session.tracks.some((track) => track.muted)) {
      session.cleanFrames = 0
      return
    }
    if (session !== this.session) return
    if (missed && !blocker) {
      let checked = false
      // The app calls this after extraction, before mutating any model.
      // Keep a strict default for missing, asynchronous or uncertain answers.
      meta.checkContinuity = (stationary, detail) => {
        if (checked) return
        checked = true
        if (stationary === true) {
          metrics.bridgedSkips++
          metrics.lastSkipReason = skipDetail('Stationary views before and after', gapMs, mediaGapMs)
        } else {
          const issue = typeof detail === 'string' && detail ? detail : 'No confirmed stationary views'
          metrics.lastSkipReason = skipDetail(issue, gapMs, mediaGapMs)
          this.onLoss(reason, issue)
        }
      }
    }
    // A missing report, frozen view or late callback cannot make an old
    // estimate appear fresh. Read the final report once per processed frame.
    let pose = 'none'
    meta.pose = (kind) => {
      pose = kind === 'paired' || kind === 'partial' ? kind : 'none'
    }
    this.onFrame(this.video, begin, meta)
    meta.checkContinuity?.(false, 'No synchronous stationary check')
    if (session === this.session) metrics.record(this.host.performance.now(), begin, presentationTime, pose)
  }
}
