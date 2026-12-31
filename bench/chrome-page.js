// Test page served on loopback by chrome.mjs. Only generated pixels, the
// scan and clock reach Chrome. The observer keeps the key in Node.
// `spent` receives the time spent waiting for pictures, apart from encoding.
async function encode({ width, height, times, fps }, spent = {}) {
  const { Output, BufferTarget, VideoSample, VideoSampleSource, WebMOutputFormat } =
    await import('/vendor/mediabunny.js')
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
  const source = new VideoSampleSource({ codec: 'vp8', bitrate: 12000000 })
  output.addVideoTrack(source)
  await output.start()
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  spent.pictureMs = 0
  for (const [i, ms] of times.entries()) {
    const asked = performance.now()
    const response = await fetch('/picture/' + i)
    if (!response.ok) throw Error('Missing generated picture ' + i)
    const data = new Uint8ClampedArray(await response.arrayBuffer())
    spent.pictureMs += performance.now() - asked
    context.putImageData(new ImageData(data, width, height), 0, 0)
    const duration = i + 1 < times.length ? times[i + 1] - ms : 1000 / fps
    const sample = new VideoSample(canvas, { timestamp: ms / 1000, duration: duration / 1000 })
    try {
      await source.add(sample)
    } finally {
      sample.close()
    }
  }
  await output.finalize()
  return new Blob([output.target.buffer], { type: 'video/webm' })
}

function analyze(job, progress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/src/offline/worker.js', { type: 'module' })
    worker.onerror = (event) => reject(Error(event.message || 'Worker failed'))
    worker.onmessage = ({ data }) => {
      if (data.error) reject(Error(data.error))
      else if (data.covered != null) progress(data.trace)
      else if (data.progress == null) resolve(data)
    }
    worker.postMessage(job)
  })
}

const report = (value) => (document.title = encodeURIComponent(JSON.stringify(value)))

async function run() {
  const { Analysis, STAGES, merge } = await import('/src/offline/analysis.js')
  const { Readings, endEvidence } = await import('/src/offline/decoder/readings.js')
  const input = await (await fetch('/input')).json()
  const { options } = input
  const start = performance.now()
  const spent = {}
  const blob = await encode(input, spent)
  const encoded = performance.now()
  // The short warm-up exercises the same concurrent workers, retries,
  // agreement checks and early settlement as a Chrome recording.
  if (input.useCoordinator) {
    const { log, media, stats, wallMs } = await new Promise((resolve, reject) => {
      const analysis = new Analysis()
      analysis.onerror = (event) => reject(Error(event.message || 'Analysis failed'))
      analysis.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error))
        else if (data.progress == null) resolve(data)
        // Left in the page if time runs out, to show how far each search got.
        else report({ pending: true, directions: analysis.runs ?? [] })
      }
      analysis.postMessage({ blob, options })
    })
    return {
      browser: navigator.userAgent,
      bytes: blob.size,
      inputMs: encoded - start,
      encodeMs: encoded - start - spent.pictureMs,
      decoded: media.frames,
      lastMs: media.lastMs,
      videoFps: media.fps,
      analysisMs: wallMs,
      directions: stats.decoder?.runs ?? [],
      join: stats.decoder?.join ?? null,
      endEvidence: endEvidence(stats.decoder),
      interruption: stats.decoder?.interruption ?? null,
      stopReason: stats.decoder?.stopReason ?? null,
      suggested: stats.suggestions?.flatMap((s) => s.moves).length ?? 0,
      log,
    }
  }
  const first = await analyze({ blob, options })
  const readings = new Readings(options)
  const directions = []
  // Bound the diagnostic to one serial pair. Keep the worker's progress
  // messages because they can change the set of matches and recorded losses.
  for (const backward of [false, true]) {
    let reports = 0
    const settings = { ...STAGES[0], backward }
    const result = await analyze({ blob, options, settings }, (trace) => {
      reports++
      readings.add(trace, backward)
    })
    const { trace, frames, wallMs } = result
    readings.add(trace, backward)
    readings.finish(trace, backward)
    directions.push({ backward, frames, reports, wallMs, blind: trace.blind, profile: result.profile })
  }
  const { log, stats } = merge({ ...first, options }, readings, directions.length)
  const relative = (ms) => Math.round(ms - options.startMs)
  return {
    browser: navigator.userAgent,
    bytes: blob.size,
    inputMs: encoded - start,
    analysisMs: performance.now() - encoded,
    firstMs: first.wallMs,
    firstMoves: first.stats.moves,
    firstGaps: first.stats.gaps,
    decoded: first.media.frames,
    directions,
    endEvidence: endEvidence(stats.decoder),
    matches: readings.confirmed.map((t) => ({
      moves: t.moves.map((m) => m.move),
      forward: [relative(t.from), relative(t.to)],
      backward: [relative(t.reverseFrom), relative(t.reverseTo)],
    })),
    log,
    suggested: stats.suggestions?.flatMap((s) => s.moves).length ?? 0,
  }
}

// Time since the driver started its limit, on this page's own monotonic clock.
// Counting from before the request can only make a result look later, by at
// most that one exchange.
let finishedMs
try {
  const asked = performance.now()
  const { elapsedMs } = await (await fetch('/clock')).json()
  finishedMs = () => elapsedMs + performance.now() - asked
  const result = await run()
  report({ ...result, finishedMs: finishedMs() })
} catch (error) {
  report({ error: error.stack ?? error.message, finishedMs: finishedMs?.() })
} finally {
  await fetch('/ready')
}
