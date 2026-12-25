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

function interpolate(a, b, position, scale, degrees) {
  return {
    x: mix(a.x, b.x, position),
    y: mix(a.y, b.y, position),
    s: mix(a.s, b.s, scale),
    ...rotateToward(a, b, degrees),
  }
}

export class ViewFilter {
  current = null
  target = null
  candidate = null
  seen = -Infinity
  cadence = 1000 / 30

  // On a declared gap, stop at the displayed pose immediately. A checkpoint
  // begins a new segment and must never animate through the unknown interval.
  hold() {
    this.target = this.candidate = this.reference = null
    this.cadence = 1000 / 30
  }

  // The source time is in performance.now() milliseconds. Use it for
  // spacing and freshness, independent of variable detector runtime.
  observe(camera, now, sampleTime = now) {
    const at = Math.min(now, sampleTime)
    if (!Number.isFinite(at) || now - at > 100 || at <= (this.candidate?.at ?? this.seen)) return false
    const prev = this.target
    let next = camera
    const weak = camera.count === 1 || camera.provisional || camera.translationOnly
    const fresh = !prev || prev.w !== camera.w || prev.h !== camera.h
    // A lone face cannot resolve which edge is up. Keep the last angle
    // for short absences too, while accepting measured position and scale.
    // Checkpoints, new centers and asymmetric sticker patterns can reset it.
    const lone = !camera.translationOnly && camera.provisional && camera.faceId != null
    const last = fresh && lone && at - this.seen < 800 ? this.current : prev
    const newFace = last && lone && surfaceFacing(last, normals[camera.faceId]) < 0.12
    if (camera.translationOnly) {
      // No angle was measured. Freeze exactly where the previous tick
      // left the model, even if an earlier rotation was still settling.
      const held = this.current
      if (!held || fresh) return false
      next = { ...camera, r: held.r, d: held.d, z: held.z }
    } else if (
      last &&
      last.w === camera.w &&
      last.h === camera.h &&
      weak &&
      !camera.pattern &&
      !newFace &&
      angularDistance(last, camera) > 30
    )
      next = { ...camera, r: last.r, d: last.d, z: last.z, translationOnly: true }
    if (!fresh) {
      const jump =
        newFace ||
        (!camera.translationOnly && angularDistance(prev, next) > 42) ||
        distance(prev, next) > 1.6 ||
        scaleChange(prev, next) > 0.32
      if (jump) {
        const other = this.candidate
        if (
          !other ||
          at - other.at > 140 ||
          angularDistance(other.view, next) > 24 ||
          distance(other.view, next) > 0.9 ||
          scaleChange(other.view, next) > 0.2
        ) {
          this.candidate = { view: next, at }
          return false
        }
      }
    }
    this.candidate = null
    // Never spin through a long absence or an ambiguous half rotation.
    if (fresh || at - this.seen > 280 || angularDistance(this.current, next) > 125) {
      this.current = next
      this.last = null
      this.reference = null
    } else {
      const interval = at - this.seen
      if (interval >= 12 && interval <= 70) this.cadence = mix(this.cadence, interval, 0.2)
      // Dampen around a slowly moving reference. Small consistent steps
      // accumulate across frames, while jitter around a fixed pose does not.
      // The reference only chooses damping. The destination is always the
      // latest measurement, including after a sudden change of direction.
      const reference = interval < 100 && this.reference
      const anchor = reference || prev
      const gain = -Math.expm1(-interval / 180)
      const delay = (metric, noise) => {
        // A reversal can pass through the reference. Count half the
        // remaining displacement to react to it without doubling jitter.
        const travel = Math.max(metric(this.current, next) * 0.5, metric(anchor, next))
        const floor = !reference ? 5 : weak ? 4 : 1
        return floor + (weak ? 140 : 98) / (1 + (travel / noise) ** 5)
      }
      this.positionMs = delay(distance, 0.09) // cubies
      this.zoomMs = delay(scaleChange, 0.05) // log scale
      this.angleMs = delay(angularDistance, 3.2) // degrees
      this.reference = interpolate(anchor, next, gain, gain, angularDistance(anchor, next) * gain)
    }
    this.elapsed = 0
    this.target = next
    this.seen = at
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
    const ms = Math.min(32, dt, Math.max(0, displayTime - this.seen) + 1000 / 60)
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
    this.current = { ...b, ...interpolate(a, b, pos, gain(this.zoomMs), angle) }
    return true
  }
}
