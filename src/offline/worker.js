import { decode } from './media.js'
import { decodeSolve, decodeSpan } from './decoder/video.js'
import { Reconstructor } from './reconstruct.js'
import { canRefine, chooseRefinement } from './refine.js'
import { detect } from '../vision/detect.js'
import { oppositeDeskView } from '../tracking/pose.js'
import { GAP_SAMPLE_MS, RELEASE_MS, GapSearch } from './suggestions.js'

// The main thread owns the blob and terminates this worker on cancel.
// Keep the native frame only for the duration of the decoder callback.
async function analyze(blob, options, maxSide, crop) {
  const reconstructor = new Reconstructor(options)
  const canvas = new OffscreenCanvas(1, 1)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  let lastProgress = -Infinity
  let search,
    sampledAt = -Infinity
  let progressStart
  const automatic = options.source === 'automatic'
  const searchEnd = options.endMs + (automatic ? RELEASE_MS : 0)
  const media = await decode(
    blob,
    (frame, pts, duration) => {
      progressStart ??= pts
      if (performance.now() - lastProgress > 125) {
        const progress = Math.floor((100 * (pts - progressStart)) / Math.max(1, duration - progressStart))
        self.postMessage({ progress: Math.max(0, Math.min(99, progress)), maxSide })
        lastProgress = performance.now()
      }
      // The normal tracker needs a full state. After an open gap, continue
      // sampling on the smaller pass for unverified review suggestions only.
      if (pts < options.startMs - 450 || pts > options.endMs + 300) return
      const lost = reconstructor.gap && !reconstructor.checkpoints.length
      if (lost) {
        if (maxSide !== 640 || pts > searchEnd || pts - sampledAt < GAP_SAMPLE_MS) return
        if (!reconstructor.stats.initialVerified && !reconstructor.stats.recoveries) return
        const gap = reconstructor.log.events.at(-1)
        search ??= new GapSearch(
          reconstructor.state,
          gap.atMs,
          reconstructor.classify,
          automatic ? reconstructor.log.elapsedMs : Infinity,
        )
        sampledAt = pts
      }
      // Only the local screen-replay harness supplies a source rectangle.
      const rect = crop?.(pts, frame)
      const w = rect?.[2] ?? frame.displayWidth
      const h = rect?.[3] ?? frame.displayHeight
      const scale = Math.min(1, maxSide / Math.max(w, h))
      const width = Math.max(1, Math.round(w * scale))
      const height = Math.max(1, Math.round(h * scale))
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      // Start from opaque black. Otherwise a transparent picture keeps the
      // previous one, and a faint one is read back at almost full color.
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, width, height)
      if (rect) ctx.drawImage(frame, ...rect, 0, 0, width, height)
      else ctx.drawImage(frame, 0, 0, width, height)
      const pixels = ctx.getImageData(0, 0, width, height).data
      if (lost) search.observe(detect(pixels, width, height), Math.round(pts - options.startMs))
      else reconstructor.push(pixels, width, height, pts)
    },
    options.startMs,
  )
  const result = reconstructor.finish()
  if (search) {
    result.stats.gapFrames = search.frames
    result.stats.suggestions = search.finish()
    result.stats.search = search.stats
    if (
      result.stats.suggestions.length &&
      reconstructor.lead &&
      !result.stats.regrips &&
      !result.stats.recoveries
    )
      result.stats.deskView = oppositeDeskView(reconstructor.lead.camera)
  }
  return { ...result, media }
}

export async function reconstructVideo(blob, options, crop) {
  const began = performance.now()
  const first = await analyze(blob, options, 640, crop)
  let selected = first
  let refinement
  if (!options.checkpoints?.length && canRefine(first, first.media)) {
    try {
      const candidate = await analyze(blob, options, 1280, crop)
      if (
        ['frames', 'firstPtsMs', 'decodedFromMs', 'lastMs', 'maxGapMs', 'duplicatePts'].every(
          (k) => candidate.media[k] === first.media[k],
        )
      )
        selected = chooseRefinement(first, candidate, first.media)
      refinement = selected === first ? 'kept the original gap' : 'used the larger view'
    } catch {
      refinement = 'recheck failed, kept the original gap'
    }
  }
  return { ...selected, refinement, wallMs: performance.now() - began }
}

self.onmessage = async ({ data: { blob, options, settings } }) => {
  try {
    const report = (state) => self.postMessage(state)
    self.postMessage(
      settings
        ? await (settings.span ? decodeSpan : decodeSolve)(blob, options, settings, null, report)
        : await reconstructVideo(blob, options),
    )
  } catch (error) {
    self.postMessage({ error: error.message || 'Could not analyze the video.', lookback: error.lookback })
  }
}
