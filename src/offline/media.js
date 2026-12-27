// The camera owns the track. Capture only owns a recorder and temporary chunks.
// No dependency on canvas drawing, rVFC cadence or the analysis loop.
const byteLimit = 512 * 1024 * 1024
const timeLimit = 5 * 60 * 1000

export class Capture {
  constructor(stream, onError = () => {}) {
    this.track = stream.getVideoTracks().find((track) => track.readyState === 'live')
    this.onError = onError
    this.chunks = []
    this.bytes = 0
  }

  async start() {
    if (this.error) throw this.error
    if (this.recorder) throw new Error('Recording already started.')
    if (!this.track || this.track.readyState !== 'live' || !this.track.enabled || this.track.muted)
      throw new Error('No live video track. Reopen the camera.')
    if (!globalThis.MediaRecorder) throw new Error('Recording is unavailable in this browser.')
    const mimeType = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/mp4'].find((type) =>
      MediaRecorder.isTypeSupported(type),
    )
    if (!mimeType) throw new Error('No supported video recorder. Try Chrome.')

    const recorder = new MediaRecorder(new MediaStream([this.track]), {
      mimeType,
      videoBitsPerSecond: 12000000,
    })
    this.recorder = recorder
    const started = Promise.withResolvers()
    this.starting = started
    recorder.onstart = (event) => {
      // Chrome dispatches start near the first encoded picture. Its event
      // timestamp is only an estimate of the clip origin on the page clock.
      const epoch = Math.max(requested, Math.min(performance.now(), event.timeStamp))
      this.starting = null
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.fail(new Error('Recording reached five minutes.')), timeLimit)
      started.resolve(epoch)
    }
    recorder.ondataavailable = ({ data }) => {
      if (!data.size) return
      if (this.bytes + data.size > byteLimit)
        return this.fail(new Error('Recording reached the 512 MiB limit.'))
      this.bytes += data.size
      this.chunks.push(data)
    }
    recorder.onerror = (event) => this.fail(event.error ?? new Error('Camera recording failed.'))
    recorder.onstop = () => {
      if (!this.stopping) return this.fail(new Error('Camera recording ended unexpectedly.'))
      if (!this.bytes) return this.fail(new Error('Camera returned an empty recording.'))
      // stop follows the final dataavailable. Individual chunks need not be playable.
      const blob = new Blob(this.chunks, { type: recorder.mimeType || mimeType })
      this.stopping.resolve(blob)
      this.release()
    }
    const requested = performance.now()
    this.timer = setTimeout(() => this.fail(new Error('Camera recording did not start.')), 5000)
    try {
      recorder.start(500)
    } catch (error) {
      this.fail(error)
    }
    return started.promise
  }

  async stop() {
    if (this.starting) await this.starting.promise
    if (this.error) throw this.error
    if (this.stopping) return this.stopping.promise
    if (this.recorder?.state !== 'recording') throw new Error('No recording in progress.')
    const stopped = Promise.withResolvers()
    this.stopping = stopped
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.fail(new Error('Camera recording did not finish.')), 5000)
    try {
      this.recorder.stop()
    } catch (error) {
      this.fail(error)
    }
    return stopped.promise
  }

  release() {
    clearTimeout(this.timer)
    const r = this.recorder
    if (r) {
      r.ondataavailable = r.onstart = r.onstop = r.onerror = null
      // A recorder fault can also make stop throw. Retain the original error.
      try {
        if (r.state !== 'inactive') r.stop()
      } catch {
        // Only the camera can release the source track.
      }
    }
    this.starting = this.stopping = this.track = this.recorder = null
    this.chunks.length = this.bytes = 0
  }

  fail(error, discarded = false) {
    if (this.error) return
    this.error = error
    const pending = this.starting ?? this.stopping
    this.release()
    if (pending) pending.reject(error)
    else if (!discarded) this.onError(error)
  }

  discard() {
    this.fail(new DOMException('Recording discarded.', 'AbortError'), true)
  }
}

// Load the pinned demuxer only when inspecting or analyzing a local Blob.
// No URL or playlist input. Decode only the primary video track.
async function withVideo(blob, consume) {
  if (!(blob instanceof Blob) || !blob.size) throw new Error('Choose a nonempty video file.')
  if (!globalThis.VideoDecoder) throw new Error('Video decoding requires WebCodecs. Try Chrome.')
  const { BlobSource, Input, WEBM, MP4, QTFF, VideoSampleSink, EncodedPacketSink, Logging } =
    await import('../../vendor/mediabunny.js')
  const input = new Input({ formats: [WEBM, MP4, QTFF], source: new BlobSource(blob) })
  // This pinned demuxer only applies the first edit and no speed changes.
  // Refuse unsupported timelines instead of treating playback as elapsed time.
  let edited = false
  const unsubscribe = Logging.on('warn', ([message]) => {
    if (typeof message === 'string' && message.startsWith('Unsupported edit list')) edited = true
  })
  try {
    if (!(await input.canRead())) throw new Error('Choose a readable WebM, MP4 or MOV video.')
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('File has no video track.')
    const codec = await track.getCodec()
    if (!(await track.canDecode()))
      throw new Error('Cannot decode this ' + (codec ?? 'unknown') + ' video. Try an H.264 original.')
    const [start, last, width, height, rotation] = await Promise.all([
      track.getFirstTimestampOrNull(),
      new EncodedPacketSink(track).getPacket(Infinity, { metadataOnly: true }),
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.getRotation(),
    ])
    if (edited) throw new Error('Unsupported video edits. Choose the original unedited recording.')
    const end = last && last.timestamp + last.duration
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= Math.max(0, start))
      throw new Error('Video has no usable timeline.')
    const firstPtsMs = Math.max(0, start * 1000)
    const info = { durationMs: end * 1000 - firstPtsMs, firstPtsMs, width, height, rotation, codec }
    return await consume(info, new VideoSampleSink(track), last.timestamp * 1000, start)
  } finally {
    unsubscribe()
    input.dispose()
  }
}

export async function inspect(blob) {
  return withVideo(blob, (info) => info)
}

// toVideoFrame preserves the coded picture. Carry the track rotation (e.g.
// portrait iPhone) and horizontal flip into Canvas drawImage as well.
function displayFrame(sample) {
  const frame = sample.toVideoFrame()
  if (!sample.rotation && !sample.flip) return frame
  try {
    return new VideoFrame(frame, { rotation: sample.rotation, flip: sample.flip })
  } finally {
    frame.close()
  }
}

export async function decode(blob, onFrame, startMs = 0) {
  return withVideo(blob, async (info, sink, expectedLast, origin) => {
    let frames = 0,
      decodedFromMs = 0,
      lastMs = 0,
      maxGapMs = 0,
      duplicatePts = 0
    // The sink reorders B frames and bounds its decode queue. Await processing
    // before releasing each borrowed frame, including when analysis throws.
    async function read(fromMs = 0) {
      const samples = fromMs ? sink.samples(fromMs / 1000) : sink.samples()
      for await (const sample of samples) {
        let frame
        try {
          if (sample.timestamp < 0) continue
          const absoluteMs = sample.microsecondTimestamp / 1000
          if (!frames && fromMs) {
            // The range includes the picture covering the requested instant.
            // A late first picture would silently shorten the lead-in.
            if (!(absoluteMs > 0 && absoluteMs <= fromMs + 0.001)) return
            decodedFromMs = absoluteMs
          } else if (!frames) {
            if (info.firstPtsMs > 0 && absoluteMs - info.firstPtsMs > 1)
              throw new Error('Missing opening video frames.')
            info.durationMs += info.firstPtsMs - absoluteMs
            info.firstPtsMs = absoluteMs
          }
          const ptsMs = Math.round((absoluteMs - info.firstPtsMs) * 1000) / 1000
          if (!Number.isFinite(ptsMs) || ptsMs < lastMs) throw new Error('Invalid video timestamps.')
          if (frames) {
            if (ptsMs === lastMs) duplicatePts++
            maxGapMs = Math.max(maxGapMs, ptsMs - lastMs)
          }
          lastMs = ptsMs
          frames++
          frame = displayFrame(sample)
          await onFrame(frame, ptsMs, info.durationMs)
        } finally {
          frame?.close()
          sample.close()
        }
      }
    }
    // Keep the original clip clock. Negative preroll or a shifted origin
    // needs the full decode to establish the first displayed timestamp.
    if (origin === 0 && Number.isFinite(startMs) && startMs > 8000 && startMs <= expectedLast) {
      try {
        const first = await sink.getSample(0)
        const verified = first?.microsecondTimestamp === 0
        first?.close()
        if (verified) await read(startMs - 1000)
      } catch (error) {
        // Only retry a failed seek before handing any frames to the caller.
        if (frames) throw error
      }
    }
    if (!frames) await read()
    if (!frames) throw new Error('No video frames could be decoded.')
    if (Math.abs(info.firstPtsMs + lastMs - expectedLast) > 1)
      throw new Error('Final video frame missing. Choose a complete recording.')
    const span = lastMs - decodedFromMs
    const fps = span ? ((frames - 1) * 1000) / span : 0
    return { ...info, decodedFromMs, frames, lastMs, maxGapMs, duplicatePts, fps }
  })
}

// Read a stretch of the clip, by default from its end to its start. Pictures
// only decode forward, so each short piece is prepared in full and then handed
// over in order. The callback for prepare owns the frame only during the call.
export async function decodeRange(blob, { fromMs, toMs, pieceMs = 500, backward = true }, prepare, use) {
  return withVideo(blob, async (info, sink) => {
    const { firstPtsMs } = info
    const last = Math.min(toMs, info.durationMs + 1)
    const pieces = Math.max(0, Math.ceil((last - fromMs) / pieceMs))
    for (let n = 0; n < pieces; n++) {
      const end = last - pieceMs * (backward ? n : pieces - 1 - n)
      const start = Math.max(fromMs, end - pieceMs)
      const piece = []
      for await (const sample of sink.samples((start + firstPtsMs) / 1000, (end + firstPtsMs) / 1000)) {
        let frame
        try {
          const ptsMs = Math.round(sample.microsecondTimestamp - firstPtsMs * 1000) / 1000
          // The first sample may begin before the piece. It belongs to the next one.
          if (ptsMs < start || ptsMs >= end || ptsMs <= piece.at(-1)?.ptsMs) continue
          frame = displayFrame(sample)
          piece.push({ ptsMs, picture: prepare(frame, ptsMs) })
        } finally {
          frame?.close()
          sample.close()
        }
      }
      while (piece.length) {
        const { ptsMs, picture } = backward ? piece.pop() : piece.shift()
        if (picture) await use(picture, ptsMs)
      }
    }
    return info
  })
}
