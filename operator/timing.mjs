import { replay } from './replay.mjs'

// This function runs in Chrome. Feed only observed frames, their timestamps,
// and the supplied scan to the production hand and timing paths.
async function run({
  crops,
  fromMs,
  toMs,
  intervalMs,
  startupMs,
  manualStartMs,
  initial,
  original,
  delegate,
}) {
  const { decode } = await import('/src/offline/media.js')
  const { Solve } = await import('/src/offline/session.js')
  const solve = new Solve(initial, () => {})
  const report = {
    frames: 0,
    duplicateTimestamps: 0,
    bothHands: 0,
    matches: 0,
    readyFrames: 0,
    readyWindows: [],
    hints: {},
    startupMs,
    delegate,
  }
  if (original) {
    report.markedMs = { fromMs, toMs }
    fromMs = 0
    toMs = original.durationMs
  }
  let now,
    last = -Infinity,
    index = 0,
    done = false
  Object.defineProperty(solve, 'matched', { get: () => now - solve.matchedAt <= 200 })
  solve.record = () => {
    solve.capture = true
    report.requestMs = now
    solve.epoch = now + startupMs
    solve.timer.arm(solve.epoch)
    solve.update('record', 'Starting local recording…')
  }
  solve.finish = (at) => {
    report.placementMs = at
    report.confirmedMs = now
    done = true
  }
  const canvas = new OffscreenCanvas(1, 1)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const worker = new Worker('/src/offline/hands-worker.js', {
    type: 'module',
    name: delegate === 'GPU' ? 'warm-gpu' : 'hands',
  })
  function receive() {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Hand worker timeout.')), 30000)
      worker.onerror = () => {
        clearTimeout(timeout)
        reject(Error('Local hand worker failed.'))
      }
      worker.onmessage = ({ data }) => {
        clearTimeout(timeout)
        if (data.error) reject(Error(data.error))
        else resolve(data)
      }
    })
  }
  const stop = Symbol()
  try {
    const init = await receive()
    if (!init.ready) throw Error('Hand worker failed to initialize.')
    await decode(document.querySelector('#localClip').files[0], async (frame, t) => {
      if (t >= toMs || done) throw stop
      if (t === last) report.duplicateTimestamps++
      if (t < fromMs || t <= last || t - last < intervalMs) return
      last = now = t
      while (index + 1 < crops.length && crops[index + 1][0] <= t) index++
      const [, x, y, w, h] = crops[index]
      if (x + w > frame.displayWidth || y + h > frame.displayHeight) throw Error('Crop outside picture.')
      const width = Math.round(w * Math.min(1, 640 / Math.max(w, h))),
        height = Math.round((width * h) / w)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      ctx.drawImage(frame, x, y, w, h, 0, 0, width, height)
      const data = ctx.getImageData(0, 0, width, height).data
      const message = receive()
      worker.postMessage({ data, width, height, atMs: t }, [data.buffer])
      const result = await message
      if (result.atMs !== t) throw Error('Hand observation out of order.')
      report.frames++
      if (result.hands.length === 2) report.bothHands++
      const ready = solve.phase === 'ready'
      if (manualStartMs != null && t >= manualStartMs && !report.manual) {
        if (solve.start != null || !solve.matched)
          throw Error('Manual start requires a current desk match and no earlier lift.')
        // Isolate finish logic in a separate interval. Simulate a recorder
        // already active when the operator clicked Start manually.
        solve.epoch ??= fromMs
        solve.begin(manualStartMs, 'manual')
        report.manual = true
      }
      solve.observe(result.data, width, height, t, result.hands)
      if (solve.matchedAt === t) report.matches++
      if (solve.phase === 'ready') {
        report.readyFrames++
        if (!ready) report.readyWindows.push({ fromMs: t })
      } else if (ready) report.readyWindows.at(-1).untilMs = t
      if (solve.start == null) report.hints[solve.hint] = (report.hints[solve.hint] ?? 0) + 1
    })
  } catch (error) {
    if (error !== stop) throw error
  } finally {
    worker.terminate()
  }
  if (!report.frames) throw Error('No video samples in the selected interval.')
  if (manualStartMs != null && !report.manual) throw Error('Manual mark was never reached.')
  return {
    ...report,
    startMs: solve.start,
    method: solve.method,
    stats: solve.timer.stats,
    searches: solve.searches,
    rechecks: solve.rechecks,
  }
}

await replay(run)
