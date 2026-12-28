import { FACES, POSES, validate } from '../cube.js'
import { classifier, DEFAULT } from '../vision/colors.js'
import { detect } from '../vision/detect.js'
import { acquire } from '../tracking/acquire.js'
import { clear, measure, rest, sampler, symbols } from '../tracking/evidence.js'
import { angularDistance, closestPose, locate, rotationBetween } from '../tracking/pose.js'
import { surfaces } from '../tracking/surfaces.js'
import { aligned, bodyAligned, Trajectory } from './trajectory.js'
import { bridgeCenter, gripPose, pickupPose, stationaryPair } from './center-bridge.js'
import { deskEvidence } from './desk-match.js'

const MAX_INTERVAL_MS = 120
const HOLD_MS = 165

function assertState(state, pose) {
  const issue = validate(state)
  if (issue || (pose != null && !POSES.includes(pose))) throw new Error(issue || 'Invalid orientation')
}

function matches(camera, read, state) {
  if (!camera) return false
  const evidence = measure(camera, read, symbols(state))(rest, true)
  return clear(evidence) || evidence.supportedGrip
}

// The caller owns the recording and decoder. This analysis retains only
// geometry, numeric hypotheses and the log between push() calls.
export class Reconstructor {
  constructor({
    initialState,
    initialPose = null,
    colors = DEFAULT,
    initialSource = 'scan',
    startMs,
    endMs,
    source = 'manual',
    checkpoints = [],
  }) {
    assertState(initialState, initialPose)
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs)
      throw new RangeError('Invalid solve interval')
    if (!['automatic', 'manual'].includes(source)) throw new RangeError('Invalid finish source')
    this.start = startMs
    this.end = endMs
    this.state = initialState
    this.pose = initialPose
    this.colors = colors
    this.classify = classifier(colors)
    this.source = source
    this.initialSource = initialSource
    this.checkpoints = checkpoints
      .map(({ state, pose, ptsMs }) => {
        assertState(state, pose)
        if (!Number.isFinite(ptsMs) || ptsMs < startMs || ptsMs > endMs || !pose)
          throw new Error('Invalid checkpoint')
        return { state, pose, ptsMs }
      })
      .sort((a, b) => a.ptsMs - b.ptsMs)
    this.log = { initialState, elapsedMs: Math.round(endMs - startMs), events: [] }
    this.stats = {
      frames: 0,
      analyzed: 0,
      matched: 0,
      moves: 0,
      regrips: 0,
      gaps: 0,
      recoveries: 0,
      maxIntervalMs: 0,
      initialVerified: false,
      duplicates: 0,
      bridged: 0,
      gripFrames: 0,
    }
  }

  append(event, pts) {
    const { events, elapsedMs } = this.log
    const atMs = Math.min(elapsedMs, Math.max(events.at(-1)?.atMs ?? 0, Math.round(pts - this.start)))
    events.push({ ...event, atMs })
  }

  begin(camera) {
    if (this.log.events.length) return
    this.pose = camera ? closestPose(camera, this.pose) : (this.pose ?? FACES)
    this.stats.initialVerified = !!camera
    this.append(
      {
        type: 'pose',
        pose: this.pose,
        rotation: null,
        source: camera ? this.initialSource : 'unknown',
      },
      this.start,
    )
    this.camera = this.anchor = camera
  }

  // A camera can spend the entire lead-in exposing for a bright top
  // face. Require two separate grid measurements at the same desk pose.
  // Never use this fallback during the solve or to replace a normal lock.
  checkDesk(frame, pts) {
    const { faces, width, height } = frame
    const camera = locate(faces, this.classify, width, height)
    const previous = this.desk
    if (!deskEvidence(frame, camera, this.classify, symbols(this.state), this.colors)) {
      this.desk = null
      return
    }
    if (
      !previous ||
      previous.camera.w !== width ||
      previous.camera.h !== height ||
      angularDistance(camera, previous.camera) > 3 ||
      Math.hypot(camera.x - previous.camera.x, camera.y - previous.camera.y) > camera.s * 0.1 ||
      Math.abs(camera.s / previous.camera.s - 1) > 0.04
    ) {
      this.desk = { camera, at: pts }
      return
    }
    if (pts - previous.at >= 24) this.lead = { camera, at: pts, bright: true }
  }

  lose(reason, at) {
    if (this.gap) return
    this.begin(null)
    this.append(
      { type: 'gap', reason, lastConfirmedIndex: this.log.events.length - 1 },
      this.motion?.at ?? this.missing ?? at,
    )
    this.stats.gaps++
    this.gap = true
    this.bridge = null
    this.motion = this.crossing = this.rotation = this.missing = null
  }

  // A matching subset can never close a gap. An independent full checkpoint
  // is required, and its visible stickers and pose must still agree.
  recover(frame, pts) {
    const gapStart = this.start + this.log.events.at(-1).atMs
    while (this.checkpoints[0]?.ptsMs < gapStart - 0.5) this.checkpoints.shift()
    const point = this.checkpoints[0]
    if (!point || pts < point.ptsMs) return
    this.checkpoints.shift()
    if (pts - point.ptsMs > MAX_INTERVAL_MS) return
    const fit = acquire(frame, point.state, this.colors)
    if (fit?.pose !== point.pose) return
    this.state = point.state
    this.pose = point.pose
    this.camera = this.anchor = fit.camera
    this.gap = false
    this.append({ type: 'recovery', source: 'manual', state: this.state, pose: this.pose }, pts)
    this.stats.recoveries++
  }

  push(data, width, height, ptsMs) {
    if (this.done) throw new Error('Analysis already finished')
    if (!Number.isFinite(ptsMs) || (this.last != null && ptsMs < this.last))
      throw new RangeError('Expected ordered presentation timestamps')
    if (
      !(data instanceof Uint8ClampedArray) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      data.length !== width * height * 4
    )
      throw new RangeError('Invalid RGBA frame')
    const before = this.last
    this.last = ptsMs
    this.stats.frames++
    if (before === ptsMs) {
      this.stats.duplicates++
      return
    }
    const dt = ptsMs - (before ?? ptsMs)
    this.stats.maxIntervalMs = Math.max(this.stats.maxIntervalMs, dt)
    if (ptsMs < this.start - 400 || ptsMs > this.end + HOLD_MS + MAX_INTERVAL_MS) return
    if (ptsMs > this.end && !this.crossing) return
    if (ptsMs >= this.start && ptsMs <= this.end) {
      if ((before == null || before < this.start) && ptsMs - this.start > MAX_INTERVAL_MS)
        this.lose('Missing video at start', this.start)
      else if (before != null && before >= this.start && dt > MAX_INTERVAL_MS)
        this.lose('Missing recorded interval', before)
      this.lastSolve = ptsMs
    }
    if (this.gap && (!this.checkpoints.length || this.checkpoints[0].ptsMs > ptsMs)) return
    const frame = { data, width, height, faces: detect(data, width, height) }
    this.stats.analyzed++
    if (this.gap) return this.recover(frame, ptsMs)
    if (!this.log.events.length) {
      frame.surface = surfaces(frame, this.classify, this.state, null)
      const lock = acquire(frame, this.state, this.colors)
      if (lock) this.lead = { camera: lock.camera, at: ptsMs }
      if (ptsMs < this.start) {
        if (
          this.start - ptsMs <= MAX_INTERVAL_MS &&
          (!this.lead || this.start - this.lead.at > MAX_INTERVAL_MS)
        )
          this.checkDesk(frame, ptsMs)
        return
      }
      if (
        !this.lead ||
        ptsMs - this.lead.at > MAX_INTERVAL_MS ||
        this.lead.at - this.start > MAX_INTERVAL_MS
      ) {
        if (ptsMs - this.start >= MAX_INTERVAL_MS) this.lose('Starting view not verified', this.start)
        return
      }
      if (!lock && !frame.faces.length && frame.faces.blobs.length < 3)
        return this.lose('Cube covered or out of view', this.start)
      this.begin(this.lead.camera)
      if (this.lead.bright) this.stats.exposureStart = true
      if (lock) {
        this.stats.matched++
        return
      }
    }
    if (this.camera.w !== width || this.camera.h !== height)
      return this.lose('Video dimensions changed', ptsMs)
    const read = sampler(frame, this.classify)
    const prev = this.motion?.camera ?? this.camera
    let fit = locate(frame.faces, this.classify, width, height, prev)
    if (!this.motion && !fit) {
      const surface = surfaces(frame, this.classify, this.state, prev)
      if (surface?.anchored && matches(surface, read, this.state)) fit = surface
    }
    const observation = { fit, read, blobs: frame.faces.blobs }
    if (ptsMs > this.end) {
      if (dt <= MAX_INTERVAL_MS && this.atEndpoint(observation)) this.confirmCrossing(ptsMs, observation)
      else this.lose('Unresolved motion at finish', this.end)
      return
    }
    if (!fit && observation.blobs.length < 3) return this.lose('Cube covered or out of view', ptsMs)
    if (this.bridge && ptsMs - this.bridge.at > MAX_INTERVAL_MS)
      return this.lose('Center remained obscured', this.bridge.at)
    const lifting = this.log.events.length === 1 && ptsMs - this.start < 750
    let rigid
    if (!this.motion) {
      if (matches(fit, read, this.state)) rigid = fit
      else if (
        lifting &&
        !this.bridge &&
        this.missing == null &&
        angularDistance(this.camera, this.lead.camera) < 4 &&
        Math.hypot(this.camera.x - this.lead.camera.x, this.camera.y - this.lead.camera.y) <
          this.camera.s * 0.2 &&
        stationaryPair(this.lead.camera, frame.faces, this.classify, this.state)
      ) {
        rigid = this.lead.camera
        this.stats.stationary = (this.stats.stationary ?? 0) + 1
      } else {
        rigid = gripPose(observation, this.camera, this.state)
        // A slow layer turn can resemble small changes in a rigid camera.
        // Require a measured grip and displacement from the starting view.
        if (
          !rigid &&
          lifting &&
          this.pickup &&
          this.stats.gripFrames &&
          Math.hypot(this.camera.x - this.lead.camera.x, this.camera.y - this.lead.camera.y) >
            this.camera.s * 0.5
        ) {
          rigid = pickupPose(frame, observation, this.pickup, this.camera, dt, this.state)
          if (rigid) this.stats.pickups = (this.stats.pickups ?? 0) + 1
        }
        if (rigid) this.stats.gripFrames++
      }
    }
    if (rigid) {
      if (angularDistance(this.camera, rigid) > 48)
        return this.lose('Orientation changed without visible rotation', ptsMs)
      this.missing = null
      if (this.bridge) {
        this.stats.bridged += this.bridge.count
        this.bridge = null
      }
      this.stats.matched++
      this.pickup = lifting ? { camera: this.camera, dt } : null
      this.rigid(rigid, ptsMs)
      return
    }
    this.pickup = null
    if (!this.motion && this.missing == null) {
      const atStart =
        !this.stats.matched && this.log.events.length === 1 && ptsMs - this.start <= MAX_INTERVAL_MS
      const continuation = bridgeCenter(observation, this.camera, this.state, atStart)
      if (continuation) {
        this.bridge ??= { at: ptsMs, count: 0 }
        this.bridge.count++
        this.camera = continuation
        return
      }
      if (this.bridge) return this.lose('Center not reacquired before motion', this.bridge.at)
    }
    this.advance(observation, ptsMs)
  }

  rigid(camera, pts) {
    const change = angularDistance(camera, this.camera)
    this.camera = camera
    const pose = closestPose(camera, this.pose)
    if (pose === this.pose || angularDistance(this.anchor, camera) < 55) {
      this.rotation = null
      return
    }
    if (pose !== this.rotation?.pose || change > 7 || angularDistance(camera, this.rotation.camera) > 5)
      this.rotation = { pose, camera, at: pts }
    if (pts - this.rotation.at < 60) return
    this.commitRotation()
  }

  commitRotation() {
    const { pose, camera, at } = this.rotation
    this.append({ type: 'pose', pose, rotation: rotationBetween(this.pose, pose) ?? 'view' }, at)
    this.pose = pose
    this.anchor = camera
    this.rotation = null
    this.stats.regrips++
  }

  commit() {
    const { state, camera, move, at, settled } = this.crossing
    // A turn may begin immediately after a regrip. An aligned endpoint
    // can confirm that the rigid basis settled before the layer departed.
    if (
      this.rotation &&
      at - this.rotation.at >= 60 &&
      closestPose(camera, this.pose) === this.rotation.pose &&
      angularDistance(camera, this.rotation.camera) < 12
    )
      this.commitRotation()
    this.rotation = null
    this.append({ type: 'move', move }, at)
    this.stats.moves++
    this.state = state
    this.camera = camera
    this.motion = this.crossing = null
    // Replay the stable part of the regrip only after committing the
    // turn, so a rejected quarter crossing cannot leak a pose event.
    if (settled) {
      this.rigid(settled.camera, settled.at)
      if (settled.lastAt > settled.at) this.rigid(settled.lastCamera, settled.lastAt)
    }
  }

  confirmCrossing(pts, { fit: camera, blobs }) {
    const pending = this.crossing
    const change = angularDistance(camera, pending.lastCamera ?? pending.camera)
    if (change > 48) return this.lose('Orientation changed without visible rotation', pts)
    pending.lastCamera = camera
    if (pts <= this.end) {
      if (!bodyAligned(camera, blobs, pending.move[0])) pending.settled = null
      else if (!pending.settled || change > 7 || angularDistance(camera, pending.settled.camera) > 5)
        pending.settled = { camera, at: pts }
      if (pending.settled) {
        pending.settled.lastCamera = camera
        pending.settled.lastAt = pts
      }
    }
    pending.hold ??= pts
    pending.hits++
    if (pending.hits >= 3 && pts - pending.hold >= HOLD_MS) {
      this.commit()
      this.camera = camera
    }
  }

  atEndpoint({ fit, read, blobs }) {
    return matches(fit, read, this.crossing.state) && aligned(fit, blobs, this.crossing.move[0], 0.045)
  }

  advance(observation, pts) {
    if (this.crossing && this.atEndpoint(observation)) {
      this.confirmCrossing(pts, observation)
      return
    }
    const motion = this.motion ?? new Trajectory(this.state, this.camera, pts)
    if (pts - motion.at > 2000) return this.lose('Motion did not resolve', motion.at)
    const { issue, crossing } = motion.observe(observation)
    if (this.crossing && pts - this.crossing.at < HOLD_MS + MAX_INTERVAL_MS) {
      // A new layer leaving a measured detent can disambiguate a brief
      // quarter-turn stop from an uninterrupted half turn.
      const next = new Trajectory(this.crossing.state, this.crossing.camera, pts)
      const candidate = next.observe(observation)
      if (
        !candidate.issue &&
        next.layer !== this.crossing.move[0] &&
        next.distinct &&
        (issue || next.error + 0.018 < motion.error)
      ) {
        this.commit()
        this.motion = next
        return
      }
      // A few degrees of a new layer can spoil alignment before the
      // onset is distinct. Keep the prior crossing as an alternative
      // only while its measured detent remains a viable hypothesis.
      // These ambiguous frames cannot contribute to a settled endpoint.
      if (!issue && !crossing && motion.atDetent(this.crossing.move) && pts - this.crossing.at <= HOLD_MS) {
        this.crossing.settled = null
        this.crossing.hold = null
        this.crossing.hits = 0
        return
      }
    }
    if (issue && !this.motion) {
      // Under a regrip there may briefly be only one side. Tolerate a
      // short ambiguity but never infer an action from the next endpoint.
      this.missing ??= pts
      if (pts - this.missing > MAX_INTERVAL_MS)
        this.lose(
          observation.fit?.count >= 2 ? issue : 'Insufficient visible stickers during motion',
          this.missing,
        )
      return
    }
    if (issue) return this.lose(issue, pts)
    this.motion = motion
    this.missing = null
    this.crossing = crossing ? { ...crossing, at: pts, hold: pts, hits: 1 } : null
  }

  finish() {
    if (!this.done) {
      if (!this.log.events.length) this.lose('Starting view not verified', this.start)
      if (this.lastSolve == null || this.end - this.lastSolve > MAX_INTERVAL_MS)
        this.lose('Recording ended before finish', this.lastSolve ?? this.start)
      if (this.motion || this.missing != null || this.bridge)
        this.lose('Unresolved motion at finish', this.bridge?.at ?? this.end)
      this.append({ type: 'finish', source: this.source, verified: false }, this.end)
      this.done = true
    }
    return { log: this.log, stats: this.stats }
  }
}
