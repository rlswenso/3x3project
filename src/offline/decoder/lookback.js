// The reverse reader walks the existing media stream in decreasing PTS
// order. A retry may use only the next second, never the pre-roll.
import { angularDistance } from '../../tracking/pose.js'
import { CLEAR_MS, MAX_INTERVAL_MS } from './recovery.js'

export const LATE_MS = 600
const EXTRA_MS = 1000

export class ReverseLookback {
  constructor({ startMs, endMs }) {
    this.endMs = endMs
    this.first = Math.max(startMs, endMs - LATE_MS - EXTRA_MS)
    this.previous = Infinity
    this.reads = 0
  }

  accepts(pts) {
    return this.observedMs == null && pts >= this.first && pts <= this.endMs - LATE_MS
  }

  // Each input camera must independently match the candidate cube. Keep
  // only the start of the current run and its most recent timestamp.
  observe(pts, camera) {
    if (!this.accepts(pts) || pts >= this.previous) return false
    const delta = this.previous - pts
    this.previous = pts
    this.reads++
    if (!camera) {
      this.run = null
      return false
    }
    const anchor = this.run?.camera
    if (
      !anchor ||
      delta > MAX_INTERVAL_MS ||
      angularDistance(camera, anchor) > 3 ||
      Math.hypot(camera.x - anchor.x, camera.y - anchor.y) > anchor.s * 0.1 ||
      Math.abs(camera.s / anchor.s - 1) > 0.04
    ) {
      this.run = { camera, pts, count: 1 }
      return false
    }
    if (++this.run.count < 3 || this.run.pts - pts < CLEAR_MS) return false
    this.observedMs = pts
    return true
  }

  get summary() {
    if (!this.reads) return undefined
    const { reads, observedMs } = this
    return observedMs == null
      ? { attempts: 1, reads, outcome: 'missed' }
      : { attempts: 1, reads, outcome: 'found', observedMs }
  }

  mark(result) {
    if (this.observedMs == null) return
    // The origin is a checkpoint before the finish. Never certify the
    // missing suffix, even on an early progress report or a later retry.
    result.endView = 'unknown'
    result.blind.push({ from: this.observedMs, to: this.endMs })
  }
}
