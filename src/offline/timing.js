import { deskRegions } from './desk-regions.js'
import { detect } from '../vision/detect.js'

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const hold = 'Rest both hands beside the cube on a contrasting mat.'
const waiting = 'Keep the cube still and both hands in view.'
const ready = 'Lift both hands toward the cube.'
const solving = 'Set the cube down near its starting spot and move both hands clear.'
const resting = 'Keep both hands clear until the time stops.'
const manual = 'Use Finish. The desk position is unavailable.'

// A wrist can project well above the desk even with fingers resting
// on the mat. Check distance in both dimensions for landmark samples.
const gapTo = (points, cube) =>
  Math.min(
    ...points.map(([u, v]) => Math.max(cube.left - u, u - cube.right, cube.top - v, v - cube.bottom)),
  )

function handPair(hands, cube, size) {
  const pair = []
  for (const sign of [-1, 1]) {
    const choices = hands.filter((h) => {
      const dx = sign * (h.x - cube.x)
      return dx > 0.32 * size && dx < 4.5 * size && Math.abs(h.y - cube.y) < 2.3 * size
    })
    if (choices.length !== 1) return null
    const { x, y, area, points, bottom, left, right } = choices[0]
    const gap = points ? gapTo(points, cube) : sign < 0 ? cube.left - right : left - cube.right
    pair.push({ x, y, area, gap: gap / size, low: points ? bottom : y, tracked: !!points })
  }
  return pair
}

function clear(pair, cube, size) {
  return pair.every((h) => (h.tracked ? h.gap > 0.1 && Math.abs(h.x - cube.x) > size : h.gap > 0.24))
}

function approaching(pair) {
  // A small lift while moving both hands to a new resting position can
  // look like a start. Confirm that both hands reached toward the cube.
  return pair.every((h) => !h.tracked || h.gap <= 0.2)
}

// A palm can rotate down as the thumb reaches the cube. Once both
// hands have visibly risen twice, allow contact on the next part of
// that reach only if both hands have also closed in substantially.
function grasp(motion, from, pair, size) {
  return (
    motion?.count >= 2 &&
    motion.peak > 0.15 &&
    pair.every(
      (h, i) => h.tracked && from[i].gap - h.gap > 0.12 && (h.x - from[i].x) * (i ? -1 : 1) > 0.2 * size,
    )
  )
}

// A fast withdrawal can leave only two clear frames before a hand
// leaves the picture. Require growing clearance AND outward palm travel
// on both sides, or wait for a sustained clear view. Never infer release
// from a missing hand.
function released(landing, pair, cube, size, now) {
  if (!clear(pair, cube, size)) {
    landing.release = null
    return false
  }
  if (landing.released) return true
  const first = (landing.release ??= { pair, at: now })
  if (now - first.at >= 130) return true
  if (landing.partial) return false
  return pair.every((hand, i) => {
    const outward = (hand.x - first.pair[i].x) * (i ? 1 : -1)
    return hand.tracked && hand.gap > 0.4 && hand.gap - first.pair[i].gap > 0.15 && outward > size * 0.15
  })
}

// Measure upward motion on *each* side. A hand that shrinks out of view,
// an inward slide on the desk or a single raised hand is insufficient.
function lift(from, to, size) {
  let rise = Infinity
  for (let i = 0; i < 2; i++) {
    const a = from[i],
      b = to[i]
    const inward = (b.x - a.x) * (i ? -1 : 1)
    // Turning the palm edge-on while grasping can halve the projected
    // knuckle span (quarter the squared span). Accept this only with
    // independent evidence of the fingers closing on the cube.
    const closing = b.tracked && a.gap - b.gap > 0.12
    // The palm center can move out slightly while the fingers move in.
    // Bound that allowance by half the measured loss in knuckle span.
    const rotation =
      closing && b.gap <= 0.2 ? Math.min(0.1, Math.max(0, (Math.sqrt(a.area) - Math.sqrt(b.area)) / 2)) : 0
    if (
      inward < -size * (0.1 + rotation) ||
      b.area < a.area * (closing ? 0.25 : 0.55) ||
      b.area > a.area * 1.6
    )
      return 0
    rise = Math.min(rise, (a.y - b.y) / size)
  }
  return rise
}

// The far hand is sometimes hidden behind a foreshortened grip. After
// pickup only, follow the visible hand from above the desk into contact.
// A stationary cube with a hand beside it cannot establish this path.
function descent(previous, hand, cube, size, above, onDesk, now) {
  if (
    previous &&
    (now - previous.last > 100 ||
      now - previous.at > 750 ||
      Math.abs(cube.x - previous.high.x) > 0.5 * size)
  )
    previous = null
  if (previous?.touch && (!onDesk || distance(previous.touch.cube, cube) > 0.09 * size))
    previous.touch = null
  if (!hand) return previous
  const dx = (hand.x - cube.x) / size
  const side = dx < 0 ? 0 : 1
  if (Math.abs(dx) < 0.32 || Math.abs(dx) > 4.5 || Math.abs(hand.y - cube.y) > 2.3 * size) return null
  const overlaps = gapTo(hand.points, cube) <= 0
  if (above > 0.3 && cube.area > 0.45 && overlaps) return { side, high: cube, at: now, last: now }
  if (!previous || previous.side !== side) return null
  previous.last = now
  if (
    overlaps &&
    onDesk &&
    cube.bottom - previous.high.bottom >= 0.2 * size &&
    cube.y - previous.high.y >= 0.15 * size
  ) {
    if (previous.touch && now - previous.touch.last > 100) previous.touch = null
    const touch = (previous.touch ??= { cube, at: now })
    touch.last = now
    touch.x = hand.x
  }
  return previous
}

// Require explicit withdrawal of the known hand and both hands clear
// together. The normal stationary placement and grid checks still apply.
function withdrawal(trace, pair, cube, size, now) {
  const touch = trace.touch
  if (
    !touch ||
    now - trace.last > 100 ||
    now - touch.last > 250 ||
    touch.last - touch.at < 30 ||
    distance(touch.cube, cube) > 0.09 * size ||
    !clear(pair, cube, size)
  )
    return null
  const hand = pair[trace.side]
  if (hand.gap <= 0.2 || (hand.x - touch.x) * (trace.side ? 1 : -1) <= 0.15 * size) return null
  return { cube: touch.cube, at: touch.at, partial: true }
}

const touched = (hands, cube, size) => hands.some((h) => gapTo(h.points, cube) <= 0.1 * size)

// A dropped cube can bounce or roll before it rests. Keep the time of its
// first contact only while both hands are seen off the moving cube. A
// touch, a hidden hand during motion or a long roll ends the candidate.
// Only time between views of both hands clear of a still cube is rest.
function settle(drop, cube, hands, pair, size, now) {
  const moved = distance(drop.still, cube) > 0.09 * size
  const counting = drop.clear
  drop.clear = false
  if (touched(hands, cube, size)) {
    drop.last = now
    return drop.free != null || moved ? null : drop
  }
  // An unseen hand may be on the cube.
  if (!pair) return moved || now - drop.last > 140 ? null : drop
  drop.clear = clear(pair, cube, size)
  if (moved || !drop.clear) drop.rest = 0
  else if (counting) drop.rest += now - drop.last
  drop.last = now
  drop.free ??= now
  if (moved) {
    // Hands opening just above the desk: it was not down yet, so the
    // contact is where the fall ends.
    if (drop.gripped && now - drop.free <= 100 && cube.bottom - drop.cube.bottom > 0.09 * size) {
      drop.cube = cube
      drop.at = now
    }
    if (now - drop.at > 500) return null
    drop.still = cube
  }
  return drop
}

// The sticker lattices on the stationary object, checked at a putative
// stop only, with the positions actually observed on it.
function grids(data, desk, cube) {
  const margin = desk.size * 0.15
  return detect(data, desk.width, desk.height).map(({ rgb, points, observed }) => ({
    rgb,
    seen: points.map(
      ([x, y], i) =>
        observed[i] &&
        x > cube.left - margin &&
        x < cube.right + margin &&
        y > cube.top - margin &&
        y < cube.bottom + margin,
    ),
  }))
}

// A partial face is enough for a placement. Neither color order nor a
// solved state is required.
const hasGrid = (faces) => faces.some(({ seen }) => seen.filter(Boolean).length >= 5)

// Any side with two colors is unsolved. Two neighboring sides together
// cross all six layers, so two complete ones show every single turn. Only a
// printed center may be unread. Null means there is too little to tell.
function readsSolved(faces, classify) {
  const complete = new Set()
  for (const { rgb, seen } of faces) {
    const read = rgb.map((color, i) => (seen[i] ? classify(color) : -1))
    if (new Set(read.filter((id) => id >= 0)).size > 1) return false
    if (read.every((id, i) => id >= 0 || i === 4)) complete.add(read[0])
  }
  return complete.size >= 2 || null
}

// One instance per attempt. Times are monotonic presentation timestamps
// in ms. arm() is a positive acknowledgement from the recorder. Starting
// the recorder and starting the solve are deliberately separate events.
// classify maps a color to a scanned center. Without it no drop can finish.
export class DeskTimer {
  constructor(classify = null) {
    this.classify = classify
    this.phase = 'prepare'
    this.armedAt = null
    this.last = null
    this.stats = {
      readyEntries: 0,
      readyLosses: 0,
      heldReady: 0,
      handMisses: 0,
      cubeMisses: 0,
      matchMisses: 0,
      gaps: 0,
      landingResets: 0,
    }
  }

  arm(nowMs) {
    if (Number.isFinite(nowMs) && this.armedAt == null) this.armedAt = nowMs
  }

  start(nowMs) {
    this.phase = 'running'
    this.started = nowMs
    this.rest = this.lifting = null
    this.descent = this.landing = this.raised = this.heldAt = this.air = this.drop = null
    this.picked = false
  }

  result(phase, hint, atMs) {
    if (phase === 'ready' && this.phase !== 'ready') this.stats.readyEntries++
    if (phase === 'prepare' && this.phase === 'ready') this.stats.readyLosses++
    this.phase = phase
    return { phase, hint, atMs }
  }

  reset(hint) {
    this.rest = this.lifting = null
    return this.result('prepare', hint)
  }

  // A momentary dropout can preserve an established rest, never a lift.
  // Measure the hold from the last good observation, not the first miss.
  // Reappearance away from the rest requires a new stationary pair.
  missing(hint, now) {
    if (this.phase === 'ready' && this.rest && !this.lifting && now - this.rest.last <= 140) {
      this.stats.heldReady++
      this.rest.interrupted = true
      this.rest.lead = null
      return this.result('ready', ready)
    }
    return this.reset(hint)
  }

  interrupt(hint) {
    this.stats.gaps++
    this.desk = this.last = null
    if (this.started == null) return this.reset(hint)
    this.clearPlacement()
    return this.result('running', hint)
  }

  clearPlacement() {
    if (this.landing) this.stats.landingResets++
    this.descent = this.landing = this.raised = this.heldAt = this.air = this.drop = null
  }

  read(data, width, height, now, anchor, landmarks) {
    if (this.phase === 'finish') return this.result('finish', 'Cube set down.', this.finishedAt)
    if (!Number.isFinite(now) || (this.last != null && now <= this.last))
      return this.started == null ? this.reset(waiting) : this.result('running', solving)
    const tracked = landmarks !== undefined
    const gap = this.last != null && (now - this.last > 180 || this.tracked !== tracked)
    if (gap) this.stats.gaps++
    this.tracked = tracked
    this.last = now
    if (this.started != null) {
      if (now <= this.started) return this.result('running', solving)
      if (gap) this.clearPlacement()
      if (!this.desk || width !== this.desk.width || height !== this.desk.height) {
        this.desk = null
        return this.result('running', manual)
      }
      return this.solve(data, now, landmarks)
    }
    return this.prepare(data, width, height, now, gap, anchor, landmarks)
  }

  prepare(data, width, height, now, gap, anchor, landmarks) {
    if (gap || width !== this.desk?.width || height !== this.desk?.height) {
      this.rest = this.lifting = this.desk = null
    }
    if (
      anchor &&
      Number.isFinite(anchor.x) &&
      Number.isFinite(anchor.y) &&
      anchor.size >= 24 &&
      anchor.size < height
    ) {
      if (
        !this.desk ||
        distance(anchor, this.desk) > anchor.size * 0.12 ||
        Math.abs(anchor.size / this.desk.size - 1) > 0.12
      ) {
        this.rest = this.lifting = null
        this.desk = { x: anchor.x, y: anchor.y, size: anchor.size, width, height }
      }
      this.verifiedAt = now
    } else this.stats.matchMisses++
    if (!this.desk || now - this.verifiedAt > 250) {
      this.desk = null
      return this.reset('Show the scanned cube resting on the desk.')
    }
    const { size } = this.desk
    const { hands, cubes } = deskRegions(data, width, height, size, landmarks)
    const visible = cubes.filter(
      (c) => !c.clippedTop && distance(c, this.desk) < size * 0.3 && c.area > 0.4,
    )
    if (visible.length !== 1) {
      this.stats.cubeMisses++
      return this.missing('Keep the cube visible against a contrasting mat.', now)
    }
    const cube = visible[0]
    // A manual start can still use a measured desk height, even when
    // the hand pair could not qualify the automatic start.
    if (!this.rest) this.desk.bottom = cube.bottom
    const pair = handPair(hands, cube, size)
    if (!pair) {
      this.stats.handMisses++
      if (!this.tracked) return this.missing(hold, now)
      if (landmarks?.length !== 2) return this.missing('Show both hands beside the cube.', now)
      if (hands.length < 2) {
        const clipped = landmarks.some((hand) =>
          [5, 9, 13, 17].some((i) => {
            const p = hand?.[i]
            return p && (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)
          }),
        )
        return this.missing(
          clipped
            ? 'Move the camera back to fit both hands.'
            : 'Keep the knuckles and fingers of both hands in view.',
          now,
        )
      }
      return this.missing('Place one hand on each side of the cube.', now)
    }
    if (this.rest && distance(cube, this.rest.cube) > 0.1 * size) {
      // With wider frame spacing the first simultaneous grip can already
      // be moving up. Require the bilateral rise *before* that displacement
      // and both hands on the current object. Sliding is insufficient.
      const liftingCube =
        cube.y < this.rest.cube.y &&
        cube.bottom < this.rest.cube.bottom &&
        pair.every((h) => h.gap <= 0.1) &&
        grasp(this.lifting, this.rest.pair, pair, size)
      if (!liftingCube) return this.missing(waiting, now)
    }
    if (this.phase === 'ready' && this.rest) {
      if (this.rest.interrupted) {
        if (
          now - this.rest.last > 180 ||
          !clear(pair, cube, size) ||
          pair.some((h, i) => distance(h, this.rest.pair[i]) > size * 0.1)
        )
          return this.reset(waiting)
        this.rest.interrupted = false
      }
      this.rest.last = now
      return this.checkLift(pair, cube, now)
    }
    if (!clear(pair, cube, size)) return this.reset('Leave a gap between each hand and the cube.')
    if (pair.some((h) => h.low < cube.y - size * 0.2)) return this.reset('Lower both hands to the mat.')
    if (!this.rest || pair.some((h, i) => distance(h, this.rest.pair[i]) > size * 0.1))
      this.rest = { pair, cube, at: now }
    this.desk.bottom = this.rest.cube.bottom
    if (now - this.rest.at < 150) return this.result('prepare', waiting)
    if (this.armedAt == null || now - Math.max(this.rest.at, this.armedAt) < 300)
      return this.result('record', waiting)
    // Reserve at least half of the desk grace period for the reach.
    // Otherwise Ready can appear on the very last eligible frame.
    if (now - this.verifiedAt > 125)
      return this.result('prepare', 'Show the scanned cube resting on the desk.')
    this.rest.last = now
    return this.result('ready', ready)
  }

  checkLift(pair, cube, now) {
    const { size } = this.desk
    const rise = lift(this.rest.pair, pair, size)
    // One hand can lead slightly. Credit that observation only on the
    // very next sample, when both hands have risen further and arrived.
    const lead = this.rest.lead
    this.rest.lead = null
    if (
      lead &&
      now - lead.at <= 100 &&
      rise > 0.2 &&
      approaching(pair) &&
      pair.every((h, i) => lead.pair[i].y - h.y > size * 0.07)
    ) {
      this.lifting = { at: lead.at, peak: rise, count: 1 }
    } else if (
      !this.lifting &&
      this.tracked &&
      rise > 0.04 &&
      rise <= 0.07 &&
      pair.some((h, i) => this.rest.pair[i].y - h.y > size * 0.12)
    ) {
      this.rest.lead = { at: now, pair }
    }
    const reaching = grasp(this.lifting, this.rest.pair, pair, size)
    if (rise > 0.07 || reaching) {
      const motion = (this.lifting ??= { at: now, peak: 0, count: 0 })
      if (rise > 0.07) {
        motion.peak = Math.max(motion.peak, rise)
        motion.count++
      }
      if (!motion.pair || pair.some((h, i) => distance(h, motion.pair[i]) > size * 0.1)) {
        motion.pair = pair
        motion.stillSince = now
      }
      if (now - motion.at > 250) {
        // Both palms can settle a little higher without ever approaching
        // the cube. Rebase only a still, low pair, never a moving reach.
        if (
          now - motion.stillSince < 150 ||
          !clear(pair, cube, size) ||
          pair.some((h, i) => h.low < cube.y - size * 0.2 || distance(h, this.rest.pair[i]) > size * 0.45)
        )
          return this.reset(waiting)
        this.rest.pair = pair
        this.lifting = null
        return this.result('ready', ready)
      }
      // The thumbs can arrive a frame apart. Allow a slightly larger
      // second gap when the first is on the cube and both palms moved in.
      const contact = reaching && pair.some((h) => h.gap <= 0) && pair.every((h) => h.gap <= 0.25)
      if (motion.peak > 0.15 && motion.count >= 2 && (approaching(pair) || contact)) {
        const at = motion.at
        this.start(at)
        return this.result('start', solving, at)
      }
      return this.result('ready', ready)
    }
    this.lifting = null
    if (pair.some((h, i) => distance(h, this.rest.pair[i]) > size * 0.45)) return this.reset(waiting)
    return this.result('ready', ready)
  }

  solve(data, now, landmarks) {
    const { width, height, size, bottom } = this.desk
    if (bottom == null) return this.result('running', manual)
    const { hands, cubes } = deskRegions(data, width, height, size, landmarks)
    const candidates = cubes.filter(
      (c) =>
        Math.abs(c.x - this.desk.x) < size * 2 &&
        c.bottom < bottom + size * 0.35 &&
        (!c.clippedTop ||
          (this.tracked && !this.picked && c.area > 0.45 && c.bottom < bottom - size * 0.3)),
    )
    const cube = candidates.length === 1 && candidates[0]
    if (!cube) {
      this.clearPlacement()
      return this.result('running', solving)
    }
    const pair = handPair(hands, cube, size)
    const above = (bottom - cube.bottom) / size
    const held = pair?.every((h) => h.gap <= (h.tracked ? 0.1 : 0.22))
    if (!this.picked) {
      this.pickup(cube, hands, held, above, now)
      return this.result('running', solving)
    }
    // A grip observed high above the desk cannot qualify a subsequent
    // free fall. Require a grip at or immediately before desk height.
    if (held && Math.abs(above) <= 0.3) this.heldAt = now
    else if (Math.abs(above) > 0.3) this.heldAt = null
    const before = this.landing
    // A placement slightly farther away can shift both the projected
    // center and the lower edge. Only use the wider desk band if
    // landmarks are available and a grip was measured near desk height.
    const onDesk =
      Math.abs(above) <= (this.tracked ? 0.28 : 0.17) &&
      Math.abs(cube.y - this.desk.y) < size * 0.28 &&
      cube.area > 0.45
    if (this.tracked && !pair) {
      const hand = landmarks?.length === 1 ? hands[0] : null
      this.descent = descent(this.descent, hand, cube, size, above, onDesk, now)
    } else if (this.descent) {
      if (onDesk && pair) this.landing ??= withdrawal(this.descent, pair, cube, size, now)
      this.descent = null
    }
    if (
      !onDesk ||
      (this.landing &&
        (distance(this.landing.cube, cube) > size * 0.09 ||
          (this.landing.missed && now - this.landing.last > 180)))
    ) {
      if (this.landing) this.stats.landingResets++
      this.landing = null
    }
    if (pair && onDesk && !this.landing && this.heldAt != null && now - this.heldAt <= 100)
      this.landing = { cube, at: now }
    const landing = this.landing
    if (this.tracked) this.follow(cube, hands, pair, above, onDesk, landing !== before, now)
    const { drop } = this
    if (!pair) this.heldAt = null
    if (!landing) {
      // Much longer than a placement needs. A finish in the middle of a
      // solve loses the rest of it, and a fumble starts out the same way.
      if (drop?.clear && onDesk && drop.rest >= 2000) return this.confirm(data, cube, drop.at, now, true)
      return this.result('running', drop?.clear ? resting : solving)
    }
    if (pair) {
      landing.last = now
      landing.missed = false
      landing.released = released(landing, pair, cube, size, now)
    } else {
      // A missed pair cannot contribute to the release dwell. Once both
      // hands have visibly withdrawn, a stationary grid can still satisfy
      // the remaining placement dwell as the hands leave the picture.
      landing.release = null
      landing.missed = true
      if (now - landing.last > 140 || (landing.released && landmarks?.length !== 0)) {
        this.clearPlacement()
        return this.result('running', solving)
      }
    }
    // After a bounce the drop still holds the earlier, first contact.
    if (landing.released && now - landing.at >= 200)
      return this.confirm(data, cube, drop?.at ?? landing.at, now)
    return this.result('running', solving)
  }

  confirm(data, cube, at, now, dropped = false) {
    if (this.checked == null || now - this.checked >= 200) {
      this.checked = now
      const faces = grids(data, this.desk, cube)
      const solved = !dropped || (this.classify && readsSolved(faces, this.classify))
      // A fumble in the middle of a solve. Do not look again.
      if (solved === false) this.drop = null
      if (solved && hasGrid(faces)) {
        this.finishedAt = at
        return this.result('finish', 'Cube set down.', at)
      }
    }
    return this.result('running', 'Show the sticker seams or use Finish.')
  }

  // A drop starts with both hands gripping the cube above the desk, then
  // both seen off it at the first view of it down. Any contact uses up that
  // grip, so a later bounce can never pass for the first contact.
  follow(cube, hands, pair, above, onDesk, placed, now) {
    const { size } = this.desk
    if (this.drop) this.drop = settle(this.drop, cube, hands, pair, size, now)
    if (above > 0.3) {
      if (pair?.every((h) => h.gap <= 0.1)) this.air = { cube }
      if (this.air) this.air.last = now
    } else if (onDesk) {
      const { air } = this
      this.air = null
      const fell = air && now - air.last <= 100 && cube.bottom - air.cube.bottom >= 0.2 * size
      if (fell && pair && !touched(hands, cube, size))
        this.drop = { cube, still: cube, at: now, rest: 0, last: now, free: now }
      else if (placed && this.landing)
        this.drop ??= { cube, still: cube, at: this.landing.at, rest: 0, last: now, gripped: true }
    }
  }

  pickup(cube, hands, held, above, now) {
    const { size } = this.desk
    if (above > 0.3 && held && cube.y < this.desk.y - 0.22 * size) {
      this.raised ??= { at: now, cube }
      if (now - this.raised.at >= 30) this.picked = true
      return
    }
    // A fast pickup can cross the top of the image before a second
    // complete pair fits. The first elevated grip must have both hands.
    // Confirm it only if the visible lower edge rises further, with one
    // observed hand still on the same-sized object. Never time a release
    // or a start with this partial view.
    if (this.raised && cube.clippedTop && hands.length === 1) {
      const { at, cube: first } = this.raised
      if (
        now - at >= 30 &&
        now - at <= 120 &&
        Math.abs(cube.x - first.x) < size * 0.35 &&
        first.bottom - cube.bottom > size * 0.15 &&
        cube.area > first.area * 0.65 &&
        cube.area < first.area * 1.5 &&
        gapTo(hands[0].points, cube) <= 0.1 * size
      )
        this.picked = true
    }
    this.raised = null
  }
}
