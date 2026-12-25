// Match a known state to the visible stickers. Only explicit warmup enables
// live turns. No preview events are written to a trial.
import { turn } from '../cube.js'
import { FreeTracker, acquire } from './tracker.js'
import { closestPose, previewView } from './pose.js'

// This display path is deliberately downstream of the recognizer. A
// retained tracker camera is a state anchor, never a new measurement.
export function measuredView(frame, classify, state, previous, fresh, flow, now) {
  if (fresh) return flow.update(frame, fresh, now)
  const last = previous?.sparse ? null : previous
  const surface = frame.surface
  const plane = surface?.count >= 2 ? surface : previewView(frame, classify, last, state)
  return flow.update(frame, plane ?? surface, now)
}

export class Preview {
  constructor() {
    this.history = []
    this.sequence = []
    this.blocked = ''
    this.losses = 0
    this.lastLoss = ''
    this.reset()
  }
  reset(reason) {
    if (reason && this.tracker) {
      this.losses++
      this.lastLoss = reason
    }
    if (this.tracker?.motion)
      this.blocked = 'The camera lost a turn. Scan again or verify all six faces manually.'
    this.tracker = null
    this.quietTracker = null
    this.fit = null
    this.since = null
    this.ready = false
  }
  observe(frame, target, now, warmup) {
    if (this.blocked) return
    if (!this.tracker) {
      const previousPose = this.fit?.pose
      this.fit = acquire(frame, target.state, target.colors, this.fit?.camera)
      if (!this.fit) {
        this.quietTracker = null
        this.since = null
        this.ready = false
        return
      }
      if (previousPose !== this.fit.pose) this.since = now
      target.pose = this.fit.pose
      this.ready = now - this.since >= 90
      if (warmup) {
        // Collect stationary evidence during the dwell. A trial may start
        // on the first Ready frame, before the first practice action.
        if (this.quietTracker?.pose !== this.fit.pose)
          this.quietTracker = new FreeTracker(target.state, target.pose, target.colors, this.fit.camera)
        this.quietTracker.primeQuiet(frame, this.fit.camera, now)
        if (this.ready) {
          this.tracker = new FreeTracker(target.state, target.pose, target.colors, this.fit.camera)
          this.tracker.inheritQuiet(this.quietTracker, now)
          this.quietTracker = null
        }
      }
      return
    }
    const t = this.tracker
    const e = t.read(frame, now)
    if (e?.type === 'gap') {
      if (t.motion || /turn onset|slice or wide/.test(e.reason))
        this.blocked = e.reason + '. Scan again or verify all six faces manually.'
      this.reset(e.reason)
      return
    }
    if (e) {
      if (e.type === 'move') {
        target.state = turn(target.state, e.move)
        this.history = [...this.history.slice(-7), e.move]
      } else target.pose = e.pose
      const token = e.type === 'move' ? e.move : '[' + (e.rotation ?? 'view') + ']'
      this.sequence = [...this.sequence.slice(-11), token]
      t.rebase(target.state, target.pose)
    }
    this.fit = { camera: t.camera, pose: closestPose(t.camera, target.pose) }
    this.ready = !t.motion && t.missing == null && !t.regrip
    if (this.ready) target.pose = this.fit.pose
  }
}
