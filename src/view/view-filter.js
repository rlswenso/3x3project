// Display only. Measurements flow from the camera to this filter, never
// back into recognition, puzzle state, timestamps or the event log.
import { normals } from '../geometry.js'
import { angularDistance, cross, dot, surfaceFacing } from '../tracking/pose.js'

const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y) / a.s
const scaleChange = (a, b) => Math.abs(Math.log(b.s / a.s))
const mix = (a, b, amount) => a + amount * (b - a)

// Shortest-arc rotation of an orthonormal camera basis. The sum of the
// three cross products is twice sin(angle) times the rotation axis.
function rotateToward(a, b, degrees) {
  const axes = ['r', 'd', 'z'].map((k) => cross(a[k], b[k]))
  const sum = axes[0].map((v, i) => v + axes[1][i] + axes[2][i])
  const length = Math.hypot(...sum)
  if (length < 1e-8) return { r: b.r, d: b.d, z: b.z }
  const axis = sum.map((v) => v / length)
  const angle = (degrees * Math.PI) / 180
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const rotate = (v) => {
    const along = (1 - c) * dot(axis, v)
    const tangent = cross(axis, v)
    return v.map((n, i) => c * n + s * tangent[i] + along * axis[i])
  }
  return { r: rotate(a.r), d: rotate(a.d), z: rotate(a.z) }
}

export class ViewFilter {
  current = null
  target = null
  candidate = null
  cadence = 1000 / 30

  // On a declared gap, stop at the displayed pose immediately. A checkpoint
  // begins a new segment and must never animate through the unknown interval.
  hold() {
    this.target = this.candidate = this.previous = null
    this.cadence = 1000 / 30
  }

  observe(camera, now) {
    const prev = this.target
    let next = camera
    const weak = camera.count === 1 || camera.provisional
    const fresh = !prev || prev.w !== camera.w || prev.h !== camera.h
    // A lone face cannot resolve which edge is up. Keep the last angle
    // for short absences too, while accepting measured position and scale.
    // Checkpoints, new centers and asymmetric sticker patterns can reset it.
    const lone = camera.provisional && camera.faceId != null
    const last = fresh && lone && now - this.seen < 800 ? this.current : prev
    const newFace = last && lone && surfaceFacing(last, normals[camera.faceId]) < 0.12
    if (
      last &&
      last.w === camera.w &&
      last.h === camera.h &&
      weak &&
      !camera.pattern &&
      !newFace &&
      angularDistance(last, camera) > 30
    )
      next = { ...camera, r: last.r, d: last.d, z: last.z }
    if (!fresh) {
      const jump =
        newFace ||
        angularDistance(prev, next) > 42 ||
        distance(prev, next) > 1.6 ||
        scaleChange(prev, next) > 0.32
      if (jump) {
        const other = this.candidate
        if (
          !other ||
          now - other.at > 140 ||
          angularDistance(other.view, next) > 24 ||
          distance(other.view, next) > 0.9 ||
          scaleChange(other.view, next) > 0.2
        ) {
          this.candidate = { view: next, at: now }
          return false
        }
      }
    }
    this.candidate = null
    // Never spin through a long absence or an ambiguous half rotation.
    if (fresh || now - this.seen > 280 || angularDistance(this.current, next) > 125) {
      this.current = next
      this.last = null
      this.previous = null
    } else {
      const interval = now - this.seen
      if (interval >= 12 && interval <= 70) this.cadence = mix(this.cadence, interval, 0.2)
      const a = this.current
      const earlier = this.previous && now - this.previous.at < 140 ? this.previous.view : null
      // Small residuals and back-and-forth jitter need more damping than
      // a clear displacement over two samples. Smooth the delay itself
      // on a log scale so noisy measurements don't modulate frame speed.
      function damping(metric, noise, prior) {
        const travel = Math.max(metric(a, next), earlier ? metric(earlier, next) : 0)
        const delay = (weak ? 12 : 5) + (weak ? 120 : 80) / (1 + (travel / noise) ** 3)
        return earlier ? Math.sqrt(prior * delay) : delay
      }
      this.positionMs = damping(distance, 0.09, this.positionMs)
      this.zoomMs = damping(scaleChange, 0.05, this.zoomMs)
      this.angleMs = damping(angularDistance, 2.8, this.angleMs)
      this.previous = { view: prev, at: this.seen }
    }
    this.elapsed = 0
    this.target = next
    this.seen = now
    return true
  }

  // Tick at display refresh rate. No extrapolation, including during loss.
  step(now, displayTime = now) {
    const a = this.current,
      b = this.target
    if (!b || this.candidate || now - this.seen > 100) return false
    // Use display timestamps for pacing and wall time for freshness.
    // Processing the camera before an animation callback can otherwise
    // make alternating frames appear to last much longer or shorter.
    const dt = this.last === null ? 1000 / 60 : displayTime - this.last
    if (dt <= 0) return false
    const ms = Math.min(32, dt, Math.max(0, now - this.seen) + 1000 / 60)
    this.last = displayTime
    if (a === b) return false
    const turn = angularDistance(a, b),
      shift = distance(a, b),
      zoom = scaleChange(a, b)
    if (turn < 0.14 && shift < 0.006 && zoom < 0.0015) return false
    // Allocate the remaining measured displacement over one camera
    // interval. Advancing by a constant fraction of the original distance
    // avoids alternating large and small steps on faster displays.
    const remaining = Math.max(0, this.cadence - this.elapsed)
    const paced = Math.min(ms, remaining)
    const gain = (extra) => {
      const fraction = paced / (remaining + extra)
      // If the next sample is late, ease the residual toward the last
      // observation, never beyond it.
      return paced === ms ? fraction : 1 - (1 - fraction) * Math.exp((paced - ms) / (extra + 24))
    }
    this.elapsed += ms
    const pos = gain(this.positionMs)
    const angle = Math.min(ms * 0.9, turn * gain(this.angleMs))
    this.current = {
      ...b,
      x: mix(a.x, b.x, pos),
      y: mix(a.y, b.y, pos),
      s: mix(a.s, b.s, gain(this.zoomMs)),
      ...rotateToward(a, b, angle),
    }
    return true
  }
}
