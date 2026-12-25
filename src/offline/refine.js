// Arbitration is deliberately asymmetric. A larger image can add evidence
// for a small turning strip, but it can also merge or fragment a good grid.
// Do not retry coverage loss, unsupported motion or uncertain clock data.
export function canRefine({ log, stats }, media) {
  const gap = log.events.at(-2)
  if (
    gap?.type !== 'gap' ||
    gap.reason !== 'Insufficient evidence for a unique turn' ||
    stats.gaps !== 1 ||
    stats.recoveries !== 0 ||
    !stats.initialVerified ||
    log.events.some((e) => e.type === 'recovery' || (e.type === 'move' && e.source === 'manual'))
  )
    return false

  // Require headroom for at least 1.5 times as many samples per dimension.
  // Check the complete decode including frames following the original gap.
  const { width, height, fps, maxGapMs, duplicatePts } = media
  return (
    Math.max(width, height) >= 960 &&
    fps > 0 &&
    duplicatePts === 0 &&
    maxGapMs > 0 &&
    maxGapMs <= Math.min(75, 1750 / fps)
  )
}

function sameEvent(a, b) {
  return (
    a.type === b.type &&
    a.atMs === b.atMs &&
    a.source === b.source &&
    a.pose === b.pose &&
    a.rotation === b.rotation &&
    a.move === b.move &&
    a.verified === b.verified
  )
}

// Compare independent runs on the same video, timestamps and solve bounds.
// Keep a whole log, never a splice across hypotheses from different passes.
export function chooseRefinement(first, candidate, media) {
  if (!canRefine(first, media)) return first
  const { log, stats } = candidate
  const prior = first.log.events
  const next = log.events
  if (
    !stats.initialVerified ||
    stats.gaps !== 0 ||
    stats.recoveries !== 0 ||
    stats.moves <= first.stats.moves ||
    stats.matched < first.stats.matched ||
    stats.analyzed < first.stats.analyzed ||
    stats.duplicates !== 0 ||
    stats.maxIntervalMs > Math.min(75, 1750 / media.fps) ||
    log.initialState !== first.log.initialState ||
    log.elapsedMs !== first.log.elapsedMs ||
    next.length < prior.length ||
    !sameEvent(prior.at(-1), next.at(-1)) ||
    next.some(
      (e) => e.type === 'gap' || e.type === 'recovery' || (e.type === 'move' && e.source === 'manual'),
    )
  )
    return first

  const index = prior.length - 2
  for (let i = 0; i < index; i++) if (!sameEvent(prior[i], next[i])) return first
  // Demand a witnessed turn at the original ambiguity. Unchanged views,
  // a regrip or an unrelated later action cannot resolve a lost layer.
  const delay = next[index].atMs - prior[index].atMs
  if (next[index].type !== 'move' || delay <= 0 || delay > 2000) return first
  return candidate
}
