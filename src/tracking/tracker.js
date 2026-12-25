// Compare live pixels with possible layer trajectories at the measured camera
// pose. No crop, scripted sequence, or required U/R/F viewing direction.
import { FACES, turn } from '../cube.js'
import { classifier } from '../vision/colors.js'
import { stickers, normals } from '../geometry.js'
import {
  angularDistance,
  closestPose,
  dot,
  follow,
  locate,
  pixel,
  register,
  rotationBetween,
  surfaceFacing,
} from './pose.js'

import { paths, symbols, rest, restThreshold, sampler, measure, clear } from './evidence.js'
import { continuityIssue, MAX_QUIET_AGE, stationaryEvidence } from './continuity.js'
import { lockFromContours } from './acquire.js'
export { acquire } from './acquire.js'

const MAX_UNCERTAIN = 180

// A broad color patch can look "finished" for several frames as a half
// turn passes 90°. Check that the turning pieces themselves have returned
// to the lattice, using detected sticker centers independent of color.
function aligned(p, blobs, layer) {
  const axis = normals[FACES.indexOf(layer)]
  let seen = 0,
    aligned = 0
  for (const [i, sticker] of stickers.entries()) {
    if (i % 9 === 4 || dot(sticker.center, axis) < 0.5 || surfaceFacing(p, sticker.normal) < 0.14) continue
    seen++
    const [x, y] = pixel(p, sticker.center)
    if (blobs.some(([u, v]) => (u - x) ** 2 + (v - y) ** 2 < (p.s * 0.063) ** 2)) aligned++
  }
  return aligned >= 2 && aligned >= seen * 0.4
}

// During a twist the face pointing along the turn axis rotates with the
// layer. A different, adjacent face can re-form a grid at the detent.
// Trust that pose only if the entire transported strip and the stationary
// body are measured together and the moving corners are independently aligned.
function stripFit(motion, fit, frame, sample, canonical) {
  if (!motion || fit?.count !== 1 || fit.error > 0.045 || fit.provisional) return null
  const { path, progress, witness } = motion
  const step = progress > 6 ? 12 : 6
  if (progress < step - 3 || witness[step / 6 - 1].size < 2) return null
  const axis = normals[FACES.indexOf(path.name)]
  if (dot(axis, normals[fit.faceId]) !== 0) return null
  const endpoint = turn(canonical, notation(path, step))
  const labels = symbols(endpoint)
  for (const face of frame.faces) {
    const registration = register(fit, { ...face, id: fit.faceId })
    if (!registration || registration.pairs.length < 7) continue
    let moving = 0,
      changed = 0,
      corners = 0
    for (const [center, point, i] of registration.pairs) {
      if (
        dot(center, axis) < 0.5 ||
        sample(...point) !== labels[i] ||
        sample.hidden(...point, fit.s * 0.18)
      )
        continue
      moving++
      if (canonical[i] !== endpoint[i]) changed++
      if ((i % 9) % 2 !== 0) continue
      const [x, y] = pixel(fit, center)
      if (frame.faces.blobs?.some(([u, v]) => Math.hypot(x - u, y - v) < fit.s * 0.063)) corners++
    }
    if (moving === 3 && changed >= 2 && corners === 2 && clear(measure(fit, sample, labels)(rest, true)))
      return step
  }
  return null
}

// The turning strip must stand on its own. Only explicit masks on the
// stationary part may explain residual error at a measured detent.
function clearEndpoint(end, p, sample, endpoint, layer) {
  if (clear(end)) return true
  if (end.conflicts || end.centers < 2 || end.seen < 13 || end.slab >= restThreshold) return false
  const check = measure(p, sample, symbols(endpoint))(rest, true)
  const axis = normals[FACES.indexOf(layer)]
  return check.supportedGrip && check.covered.every((i) => dot(stickers[i].center, axis) < 0.5)
}

function analyze(cost) {
  const options = paths.map((path) => {
    const scores = path.steps.map((probes, i) => {
      let best = cost(probes)
      if (best.error > 0 && best.error < 0.23) {
        for (const offset of path.offsets[i]) {
          const candidate = cost(offset)
          if (candidate.error < best.error) best = candidate
        }
      }
      return best
    })
    let k = 0
    for (let i = 1; i < scores.length; i++) if (scores[i].error < scores[k].error) k = i
    return { path, step: k + 1, ...scores[k], scores }
  })
  return options.sort((a, b) => a.error - b.error)
}

// A regrip can expose a narrow third side or hide a strip behind a
// finger. Check whether the apparent twist survives a competing fit of
// the rigid cube. These thresholds govern onset, never a commitment.
function ambiguousRotation(tracker, faces, fit, base, rigid, [best, rival]) {
  const weakBody =
    faces.length < 2 &&
    (!fit || tracker.missing != null || base.centers < 2 || (best.step === 1 && base.seen >= 8))
  if (!tracker.partialRotation && !weakBody) return false

  // A near-frontal regrip can match the first few degrees of an outer
  // turn and its wide variant equally well. Keep the onset unconfirmed
  // while the unturned cube also explains the visible sticker colors.
  if (faces.length < 2 && best.step === 1 && clear(base) && rival.error - best.error < 0.025) return true

  const distinct =
    (faces.length >= 2 || (base.centers >= 2 && base.conflicts > 0)) &&
    !best.path.veto &&
    best.step <= 4 &&
    best.slab < 0.3 &&
    rival.error > best.error + 0.025 &&
    (!rigid || rigid.error > best.error + 0.04)
  if (distinct) return false
  const tied = base.centers < 2 && rival.error < best.error + 0.018
  return tied || best.error > 0.04 || best.slab > 0.12
}

// Some back strips have the same colors at, for example, +30° and −150°.
// Test both signs over time. An isolated match counts against a turn only
// if the opposite path could have reached that angle from previous frames.
function competition(m, candidate, options) {
  let best = 1
  const reachable = new Set()
  for (const o of options) {
    if (o === candidate) continue
    if (o.path.name !== candidate.path.name) {
      best = Math.min(best, o.error)
      continue
    }
    for (const [i, score] of o.scores.entries()) {
      if (![...m.opposite].some((k) => i + 1 >= k - 1 && i + 1 <= k + 4)) continue
      best = Math.min(best, score.error)
      if (score.error < candidate.error + 0.045) reachable.add(i + 1)
    }
  }
  m.opposite = reachable
  // During the second arc also consider reversing the first turn.
  if (candidate.step > 6)
    for (const score of candidate.scores.slice(0, 5)) best = Math.min(best, score.error)
  return best
}

function begin(path, startView, since) {
  return {
    path,
    since,
    startView,
    progress: 0,
    opposite: new Set([0]),
    witness: [new Set(), new Set()],
  }
}

function notation(path, step) {
  return path.name + (step === 12 ? '2' : path.sign === 1 ? '' : "'")
}

// A layer must be back on its lattice before a different layer can turn
// freely. When the solver keeps moving, a *measured* crossing followed by
// a distinct new trajectory can replace a long stationary endpoint hold.
// The previous layer continuing into a half turn, reversing, and the cube
// rotating as a whole all compete here. No inferred intermediate states.
function transition(m, p, blobs, sample, now, previousError) {
  if (!m?.crossing || now - m.crossing.at > 75) return
  const { move, endpoint, view } = m.crossing
  if (angularDistance(view, p) > 15) return
  const labels = symbols(endpoint)
  let cost = measure(p, sample, labels)
  if (cost(rest).error < 0.018) return
  let options = analyze(cost)
  // The old layer's stationary pieces may now be turning. Re-estimate
  // drift from the last measured endpoint without using that assumption.
  if (options[0].error > 0.04 || options[0].slab > 0.25) {
    const fixed = follow(view, blobs, options[0].path.veto ? undefined : options[0].path.name)
    const other = measure(fixed, sample, labels)
    const alternatives = analyze(other)
    if (alternatives[0].error < options[0].error) {
      p = fixed
      options = alternatives
      cost = other
    }
  }
  const candidate = options[0]
  const { path, step, error, slab, moving, scores } = candidate
  if (path.veto || path.name === m.path.name || step > 4 || moving < 8 || error > 0.15 || slab >= 0.32)
    return
  const next = begin(path, view, now)
  const rival = competition(next, candidate, options)
  if (Math.min(cost(rest).error, previousError, rival, scores[5].error) <= error + 0.018) return
  next.progress = step
  next.witness[0].add(step)
  return { move, endpoint, next, camera: p }
}

export class FreeTracker {
  constructor(state, pose, colors, camera) {
    this.colors = colors
    this.classify = classifier(colors)
    this.camera = this.anchor = camera
    this.rebase(state, pose)
  }
  rebase(state, pose) {
    this.canonical = state
    this.state = symbols(state)
    this.pose = pose
    this.motion = this.following?.endpoint === state ? this.following.next : null
    this.following = null
    this.regrip = null
    this.missing = null
    this.uncertainty = null
    this.partialRotation = false
    this.lost = null
    this.quiet = null
    this.bridgeReason = null
  }
  // Acquisition is separate from move recognition. Keep only the measured
  // grid offsets and their timing, never pixels or a pending action.
  primeQuiet(frame, camera, now) {
    const sample = sampler(frame, this.classify)
    const reading = measure(camera, sample, this.state)(rest, true)
    this.quiet = stationaryEvidence(
      frame,
      camera,
      this.camera,
      reading,
      sample,
      this.state,
      this.quiet,
      now,
    )
    this.camera = camera
  }
  inheritQuiet(previous, now) {
    if (
      (!previous?.quiet?.offsets && !previous?.quiet?.repeated) ||
      previous.motion ||
      previous.regrip ||
      previous.lost ||
      previous.missing != null
    )
      return false
    if (
      previous.canonical !== this.canonical ||
      previous.pose !== this.pose ||
      previous.camera !== this.camera ||
      previous.colors !== this.colors
    )
      return false
    const age = now - previous.quiet.at
    if (!(age >= 0 && age <= MAX_QUIET_AGE)) return false
    this.quiet = previous.quiet
    return true
  }
  canBridge(frame) {
    this.bridgeReason = continuityIssue(this, frame)
    return this.bridgeReason === null
  }
  commit(move) {
    // Preserve the observed half-turn arc only for live rendering.
    // Both directions share one canonical event and endpoint.
    this.lastArcSign = this.motion.path.sign
    return { type: 'move', move }
  }
  gap(reason, now) {
    this.lost = { type: 'gap', reason, at: this.motion?.since ?? this.missing ?? now }
    return this.lost
  }
  // Missing grids do not imply a lost cube. Check directly against the
  // projected model, then allow only brief, bounded geometry interruptions.
  uncertain(reason, now, ms = MAX_UNCERTAIN) {
    this.missing ??= now
    this.uncertainty = reason
    if (now - this.missing >= ms) return this.gap(reason, now)
    return null
  }

  read(frame, now) {
    if (this.lost) return this.lost
    if (this.missing == null) this.partialRotation = false
    const before = this.quiet
    this.quiet = null
    const { faces, width, height } = frame
    const sample = sampler(frame, this.classify)
    const prev = this.camera
    let fit = locate(faces, this.classify, width, height, prev)
    // Use an independent contour fit only for a rigid observation of
    // the current state. Never use it as evidence of a turning layer,
    // or a turn endpoint. Short skips have a separate visibility check.
    const surface = frame.surface
    const rigid = surface && !this.motion && measure(surface, sample, this.state)(rest, true)
    const outlineAgrees =
      rigid && (rigid.seen >= 15 || (rigid.seen >= 8 && rigid.error < restThreshold && !rigid.conflicts))
    if (outlineAgrees) this.partialRotation = true
    if (fit?.count !== 2 && rigid && lockFromContours(frame, this.state, sample, rigid)) fit = surface
    const advance = follow(prev, faces.blobs, this.motion?.path.name)
    let p = fit ?? advance
    let cost = measure(p, sample, this.state)
    let base = cost(rest, true)
    const angular = angularDistance(p, prev)
    // A layer leaving the lattice can itself create a partial grid. Compare
    // the raw pixels first so a finger mask cannot swallow the first arc.
    let options
    if (!this.motion && base.error >= restThreshold && (base.supportedGrip || base.hiddenTurn))
      options = analyze(cost)
    const possibleMotion = options && options[0].error < base.error - 0.018
    if (!this.motion && base.hiddenTurn && !possibleMotion)
      return this.uncertain('Covered stickers cannot rule out ' + base.hiddenTurn, now)
    const stationary =
      base.centers >= 1 &&
      base.seen >= 8 &&
      !base.conflicts &&
      (base.error < restThreshold || (base.supportedGrip && !possibleMotion))
    if (
      stationary &&
      !this.motion &&
      fit?.count === 1 &&
      angular > 6 &&
      angularDistance(fit, advance) > 6
    ) {
      // A spin of just the largest face must not drag the whole camera.
      // Compare the alternative motion against the stationary second strip.
      const other = measure(advance, sample, this.state)
      const alt = analyze(other)[0]
      if (
        !alt.path.veto &&
        alt.step <= 4 &&
        alt.error < base.error - 0.012 &&
        alt.error < other(rest).error - 0.018
      ) {
        p = advance
        cost = other
        base = other(rest, true)
      }
    }
    if (stationary && (!fit || fit === p) && !this.motion) {
      if (p === prev && !fit) return this.uncertain('Waiting for a fresh pose measurement', now)
      if (!clear(base) && !base.supportedGrip) {
        this.camera = p
        return this.uncertain('Only one face visible. Hidden turns are unverified', now, 360)
      }
      if (angular > 48) return this.gap('Orientation changed without visible rotation', now)
      this.missing = null
      this.camera = p
      // A pose is a discrete frame. Do not report a regrip on each wobble
      // across a 45-degree boundary. Wait for a supported change and a pause.
      const pose = closestPose(p, this.pose)
      const travel = angularDistance(this.anchor, p)
      if (pose === this.pose || travel < 55) {
        if (fit === p && pose === this.pose)
          this.quiet = stationaryEvidence(frame, p, prev, base, sample, this.state, before, now)
        this.regrip = null
        return null
      }
      if (this.regrip?.pose !== pose || angular > 7 || angularDistance(this.regrip.view, p) > 4)
        this.regrip = { pose, since: now, view: p }
      if (now - this.regrip.since < 60) return null
      const rotation = rotationBetween(this.pose, pose)
      this.anchor = p
      this.regrip = null
      return { type: 'pose', pose, rotation: rotation ?? 'view' }
    }
    if (!fit && (faces.blobs?.length ?? 0) < 3 && base.seen < 5)
      return this.gap('Cube out of view or covered', now)

    // A twisted front layer can itself form a beautiful 3×3 grid. Do not
    // interpret its axes as those of the rigid cube during the twist.
    const strip = angular < 12 && stripFit(this.motion, fit, frame, sample, this.canonical)
    const anchored = strip || (fit && fit.count >= 2 && angular < 22)
    if (!anchored) {
      p = advance
      cost = measure(p, sample, this.state)
      base = cost(rest, true)
      options = null
    }
    options ??= analyze(cost)
    if (fit && p !== advance && options[0].error > 0.07) {
      const other = measure(advance, sample, this.state)
      const alternatives = analyze(other)
      if (alternatives[0].error < options[0].error - 0.025) {
        options = alternatives
        p = advance
        cost = other
        base = cost(rest, true)
      }
    }
    // A large moving face can dominate the first estimate of camera drift.
    // Refit on the stationary pieces and only adopt a better pixel match.
    if (!this.motion && options[0].error > 0.05 && !options[0].path.veto) {
      const fixed = follow(prev, faces.blobs, options[0].path.name)
      const other = measure(fixed, sample, this.state)
      const alternatives = analyze(other)
      if (alternatives[0].error < options[0].error - 0.015) {
        options = alternatives
        p = fixed
        cost = other
        base = cost(rest, true)
      }
    }
    const best = options[0]
    if (!this.motion && ambiguousRotation(this, faces, fit, base, rigid, options))
      return this.uncertain('Partial view during rotation', now, 130)
    const following = transition(this.motion, p, faces.blobs, sample, now, best.error)
    if (following) {
      this.camera = following.camera
      this.following = following
      return this.commit(following.move)
    }
    if (best.error > 0.23 || (base.seen < 4 && !fit && best.error > 0.14))
      return this.uncertain('Lost the sticker pattern during motion', now, 100)
    if (!this.motion) {
      if (best.error > base.error - 0.018) return this.uncertain('Unclear facelet changes', now)
      if (
        (best.error > 0.11 && (best.path.veto || options[1].error - best.error < 0.02)) ||
        best.slab > 0.43
      )
        return this.uncertain('Unclear turn onset', now, 100)
      if (best.path.veto) {
        if (best.path.name.length === 2 || 'MES'.includes(best.path.name))
          return this.gap('Possible slice or wide turn', now)
        return this.uncertain('Could not confirm the orientation', now)
      }
      if (best.step > 4) return this.gap('No visible turn onset', now)
      this.motion = begin(best.path, prev, this.missing ?? now)
    }
    const m = this.motion
    const candidate = options.find((o) => o.path === m.path)
    const { path, scores, step, error, slab, moving } = candidate
    const arc = step > 6 ? 1 : 0
    // A wide turn is equivalent to rotating the whole frame while turning
    // the opposite face. Reject this ambiguity if the centers swing with it.
    if (angularDistance(m.startView, p) > 40)
      return this.gap('Possible wide turn or simultaneous regrip', now)
    if (
      now - m.since > 2000 ||
      step < m.progress - 1 ||
      step > m.progress + 4 ||
      error > best.error + 0.045 ||
      error > 0.23 ||
      moving < 8
    )
      return this.gap('Layer or direction became uncertain', now)
    if (slab > 0.43) return this.uncertain('Lost sight of the turning layer', now, 85)
    this.camera = p
    this.missing = null
    const rival = competition(m, candidate, options)
    m.progress = Math.max(m.progress, step)
    if (step % 6 !== 0) {
      m.hold = null
      const before = arc ? scores[5].error : base.error
      const after = scores[arc * 6 + 5].error
      if (slab < 0.32 && Math.min(rival, before, after) > error + 0.018) {
        m.witness[arc].add(step)
        m.crossing = null
      }
      return null
    }
    if (
      m.witness
        .slice(0, arc + 1)
        .some((set) => set.size < 2 || ![...set].some((k) => k % 6 >= 2 && k % 6 <= 4))
    )
      return this.gap('Too little distinguishing motion', now)
    const end = cost(path.steps[step - 1], true)
    const move = notation(path, step)
    const endpoint = turn(this.canonical, move)
    if (
      !fit ||
      !clearEndpoint(end, p, sample, endpoint, path.name) ||
      (!(strip === step && p === fit) && !aligned(p, faces.blobs ?? [], path.name))
    ) {
      m.hold = null
      return null
    }
    if (
      options.some(
        (o) =>
          o !== candidate &&
          [5, 11].some(
            (i) =>
              !(step === 12 && i === 11 && path.name === o.path.name) && o.scores[i].error <= error + 0.026,
          ),
      )
    )
      return this.gap('More than one turn fits the visible stickers', now)
    if (m.hold?.step !== step) m.hold = { step, start: now, count: 0 }
    m.crossing = { move, endpoint, view: p, at: now }
    if (++m.hold.count < 4 || now - m.hold.start < 95) return null
    return this.commit(move)
  }
}
