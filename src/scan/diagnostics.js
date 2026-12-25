// Cumulative, image-free counters for one scan including targeted retries.
// Categories overlap. Unobserved patches include possible occlusion, weak
// boundaries and sampling failures. Pixels alone cannot identify a finger.
export class ScanDiagnostics {
  frames = 0
  noGrid = 0
  grids = 0
  rejectedCenters = 0
  clippedCenters = 0
  glints = 0
  glare = 0
  unobserved = 0
  ambiguous = 0
  excluded = 0
  waiting = 0
  partial = 0
  orientation = 0
  invalid = 0
  retries = 0
  corrections = 0

  observe(detections, scanner) {
    this.frames++
    if (!detections.length) this.noGrid++
    this.grids += detections.length
    for (const face of detections) {
      if (face.clipped) this.clippedCenters++
      if (face.glint && face.observed[4]) this.glints++
      if (face.observed?.[4] === false || face.glare?.[4]) this.rejectedCenters++
      else if (face.rgb?.[4]?.length === 3 && scanner.identify(face.rgb[4]) < 0) this.ambiguous++
      for (let i = 0; i < 9; i++) {
        if (face.glare?.[i]) this.glare++
        else if (face.observed?.[i] === false) this.unobserved++
      }
    }
    this.excluded += scanner.model.rejected
  }
}
