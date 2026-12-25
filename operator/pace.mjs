// Replay at file speed through the live worker and its bounded queue.
// This is a scheduling experiment. Neither getUserMedia nor MediaRecorder
// runs here. Decoding the source competes for CPU and GPU time.
import { replay } from './replay.mjs'

async function run({ initial, crops, original, delegate, fromMs, toMs, manualStartMs, startupMs }) {
  const { decode } = await import('/src/offline/media.js')
  const { Solve } = await import('/src/offline/session.js')
  const { HandFrames } = await import('/src/offline/hands.js')
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const clip = document.querySelector('#localClip').files[0]
  const warm = delegate === 'GPU' ? HandFrames.warm() : null
  while (warm && !warm.ready && !warm.closed) await sleep(10)
  const solve = new Solve(initial, () => {}, { getVideoTracks: () => [] }, warm)
  const canvas = new OffscreenCanvas(1, 1)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const stop = Symbol()
  const report = { requested: delegate, lateInput: 0, startupMs }
  let epoch,
    index = 0,
    watchdog
  if (original) {
    fromMs = 0
    toMs = original.durationMs
  }
  solve.record = () => {
    solve.capture = { discard() {} }
    solve.epoch = performance.now() + startupMs
    solve.timer.arm(solve.epoch)
  }
  solve.finish = (at) => {
    report.placementMs = at - epoch
    report.confirmedMs = performance.now() - epoch
    solve.handFrames?.close()
    solve.phase = 'stopping'
  }
  try {
    while (solve.handFrames && !solve.handFrames.ready) await sleep(10)
    if (!solve.handFrames) throw Error('The local detector failed to start.')
    watchdog = setInterval(() => solve.expire(performance.now()), 16)
    await decode(clip, async (frame, t) => {
      if (t < fromMs) return
      if (t >= toMs || !solve.needsFrames) throw stop
      epoch ??= performance.now() - t
      const stamp = epoch + t
      const delay = stamp - performance.now()
      if (delay > 0) await sleep(delay)
      const now = performance.now()
      if (now - stamp > 16) {
        report.lateInput++
        return
      }
      if (!solve.needsFrames) throw stop
      if (manualStartMs != null && t >= manualStartMs && !report.manual) {
        if (solve.start != null || !solve.matched) throw Error('No manual start available.')
        solve.epoch ??= epoch + fromMs
        solve.begin(epoch + manualStartMs, 'manual')
        report.manual = true
      }
      if (!solve.preview(now, { mediaTime: t / 1000, presentationTime: stamp })) return
      while (crops[index + 1]?.[0] <= t) index++
      const [, x, y, w, h] = crops[index]
      if (x + w > frame.displayWidth || y + h > frame.displayHeight) throw Error('Crop outside picture.')
      const scale = Math.min(1, 640 / Math.max(w, h))
      const width = Math.round(w * scale),
        height = Math.round((width * h) / w)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      ctx.drawImage(frame, x, y, w, h, 0, 0, width, height)
      solve.frame(ctx.getImageData(0, 0, width, height).data, width, height, stamp)
    })
  } catch (error) {
    if (error !== stop) throw error
  } finally {
    clearInterval(watchdog)
    while (solve.handFrames?.pending) await sleep(10)
    solve.close()
  }
  if (epoch == null) throw Error('No video samples in the selected interval.')
  return {
    ...report,
    startMs: solve.start == null ? null : solve.start - epoch,
    timer: solve.timer.stats,
    handWorker: solve.handStats,
    preview: solve.metrics.snapshot(),
    searches: solve.searches,
    rechecks: solve.rechecks,
  }
}

await replay(run)
