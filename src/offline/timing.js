import { deskRegions } from './desk-regions.js'
import { detect } from '../vision/detect.js'

const DIAGONAL = 1.42
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const hold = 'Rest both hands beside the cube on a contrasting mat.'
const waiting = 'Keep the cube still and both hands in view.'
const ready = 'Pick the cube up with both hands.'
const starting = 'Keep the cube up in both hands.'
const solving = 'Set the cube down near its starting spot and move both hands clear.'
const manual = 'Use Finish. The desk position is unavailable.'

// A wrist can project well above the desk even with fingers resting
// on the mat. Check distance in both dimensions for landmark samples.
const gapTo = (points, cube) =>
  Math.min(
    ...points.map(([u, v]) => Math.max(cube.left - u, u - cube.right, cube.top - v, v - cube.bottom)),
  )

// The hand on each side of the cube. A side with no hand or several has none.
function handSides(hands, cube, size) {
  return [-1, 1].map((sign) => {
    const choices = hands.filter((h) => {
      const dx = sign * (h.x - cube.x)
      return dx > 0.32 * size && dx < 4.5 * size && Math.abs(h.y - cube.y) < 2.3 * size
    })
    if (choices.length !== 1) return null
    const { x, y, area, points, bottom, left, right } = choices[0]
    const gap = points ? gapTo(points, cube) : sign < 0 ? cube.left - right : left - cube.right
    return { x, y, area, gap: gap / size, low: points ? bottom : y, tracked: !!points }
  })
}
const both = (sides) => (sides.every(Boolean) ? sides : null)
const handPair = (hands, cube, size) => both(handSides(hands, cube, size))

function clear(pair, cube, size) {
  return pair.every((h) => (h.tracked ? h.gap > 0.1 && Math.abs(h.x - cube.x) > size : h.gap > 0.24))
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

// The cube near its resting place or above it, around `x` where it was last
// seen. Fingers can split the silhouette, so its pieces count together.
function whole(cubes, from, size, x) {
  const pieces = cubes.filter((c) => Math.abs(c.x - x) < size && c.bottom < from.bottom + 0.35 * size)
  if (pieces.length < 2) return pieces[0]
  const [left, top] = ['left', 'top'].map((side) => Math.min(...pieces.map((c) => c[side])))
  const [right, bottom] = ['right', 'bottom'].map((side) => Math.max(...pieces.map((c) => c[side])))
  const clippedTop = pieces.some((c) => c.clippedTop)
  return { x: (left + right) / 2, y: (top + bottom) / 2, left, right, top, bottom, clippedTop }
}

// How far the lower or the upper edge moved, whichever moved more. A cube
// that slides or turns in place does not count as moving.
const shifted = (a, b) => Math.max(Math.abs(a.top - b.top), Math.abs(a.bottom - b.bottom))

// The highest a push along the desk, by one cubie, brings a cube up the
// picture. That depends on how steeply the camera looks down. Beyond 45 degrees
// the pose has another face on top, and the slope is negative.
const deskHeight = (slope = 1) => (slope < 0 ? 0.3 : Math.min(0.3, Math.max(0.22, slope / 3 + 0.07)))

// How far the cube is above its rest. Hands can cover its lower edge and a
// tilt can raise its upper edge, so both must rise.
function risen(cube, from) {
  return Math.min(cube.clippedTop ? Infinity : from.top - cube.top, from.bottom - cube.bottom)
}

// A lift toward the camera barely rises in the picture, but the cube grows.
// Coming nearer on the desk lowers its outline by about half the distance it
// came or more, so what is missing from that drop is height. Only width beyond
// the diagonal counts, since a turn on the desk cannot give more. 0.9 is a
// usual focal length for a webcam, in picture widths.
function raisedNearer(cube, from, size, width) {
  const grown = (cube.right - cube.left) / Math.max(DIAGONAL * size, from.right - from.left)
  if (grown <= 1) return 0
  return (risen(cube, from) + 0.5 * 0.9 * width * (1 - 1 / grown)) / size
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

// At a putative stop only, check that the stationary object has a sticker
// lattice. A partial face is enough. Neither color order nor a solved state
// is required. Suppress repeated checks on a featureless object.
function hasGrid(data, desk, cube) {
  const margin = desk.size * 0.15
  return detect(data, desk.width, desk.height).some((face) => {
    const inside = face.points.filter(
      ([x, y], i) =>
        face.observed[i] &&
        x > cube.left - margin &&
        x < cube.right + margin &&
        y > cube.top - margin &&
        y < cube.bottom + margin,
    )
    return inside.length >= 5
  })
}

// One instance per attempt. Times are monotonic presentation timestamps
// in ms. arm() is a positive acknowledgement from the recorder. Starting
// the recorder and starting the solve are deliberately separate events.
export class DeskTimer {
  constructor() {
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

  // A confirmed lift is also the pickup that a finish needs.
  start(nowMs, picked = false) {
    this.phase = 'running'
    this.started = nowMs
    this.rest = this.lifting = null
    this.descent = this.landing = this.raised = this.heldAt = null
    this.picked = picked
  }

  // The longest pause in the pictures that keeps what was seen before it.
  // A cube on its way up is still up or down after it, so a lift can wait.
  get patience() {
    return this.started == null && this.lifting ? 600 : 180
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
    this.descent = this.landing = this.raised = this.heldAt = null
  }

  read(data, width, height, now, anchor, landmarks) {
    if (this.phase === 'finish') return this.result('finish', 'Cube set down.', this.landing.at)
    if (!Number.isFinite(now) || (this.last != null && now <= this.last))
      return this.started == null ? this.reset(waiting) : this.result('running', solving)
    const tracked = landmarks !== undefined
    const gap = this.last != null && (now - this.last > this.patience || this.tracked !== tracked)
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
    if (this.phase === 'ready' && this.rest) {
      const event = this.reach(data, now, landmarks)
      if (event) return event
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
        const low = deskHeight(anchor.slope)
        this.desk = { x: anchor.x, y: anchor.y, size: anchor.size, width, height, low }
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
    if (this.rest && distance(cube, this.rest.cube) > 0.1 * size) return this.missing(waiting, now)
    if (this.phase === 'ready' && this.rest) {
      this.rest.last = now
      // A finger can reach the cube while the knuckles stay at rest.
      if (pair.every((h) => h.gap > 0)) this.rest.touched = null
      else if (now - (this.rest.touched ??= now) > 300)
        return this.reset('Leave a gap between each hand and the cube.')
      return this.result('ready', ready)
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

  // From Ready, follow the hands from their rest until the cube has left the
  // desk in them. Nothing but the cube can confirm a start, and the time is
  // when it left its place. Returns nothing with both hands at rest.
  reach(data, now, landmarks) {
    const { rest } = this
    const { size, width, height } = this.desk
    const { hands, cubes } = deskRegions(data, width, height, size, landmarks)
    const place = this.lifting?.place ?? rest.cube
    const seen = whole(cubes, place, size, this.lifting?.x ?? place.x)
    const cube = seen ?? place
    const sides = handSides(hands, cube, size)
    const pair = both(sides)
    if (!pair && !this.lifting) return
    const motion = (this.lifting ??= {
      at: now,
      seen: now,
      pair,
      stillSince: now,
      on: [null, null],
      palms: [...rest.pair],
      rested: rest.last,
      // Where the cube rests. Hands can move it on the desk before the lift.
      place,
      x: cube.x,
      cubeAt: now,
      // How long it has been up, and how long of that in both hands.
      proof: 0,
      carried: 0,
    })
    // Pictures without the cube, behind the hands, neither count against the
    // lift nor confirm it. But hands seen back at the height where they held
    // it on the desk have put it down.
    if (seen) this.weigh(motion, seen, now)
    else {
      motion.hidden = true
      if (motion.shown && pair?.every((hand, i) => Math.abs(hand.y - motion.palms[i].y) < 0.08 * size))
        motion.lowered = now
    }
    const up = seen && risen(seen, motion.place) / size
    for (const [i, hand] of sides.entries()) {
      if (!hand) continue
      if (motion.off == null) motion.palms[i] = hand
      const near = hand.gap <= Math.max(0.2, rest.pair[i].gap * 0.5)
      if (near) motion.seen = now
      // Once the cube is up, only a hand that went up with it is on it. Before
      // that, one that came to the cube from its rest counts until it is seen
      // away again, since the cube or the other hand can hide it from then on.
      const along = up > 0.22 ? hand.gap < 0.05 || motion.palms[i].y - hand.y > 0.4 * up * size : null
      if (along === false || (!near && hand.gap > 0.35)) motion.on[i] = null
      else if (near && (along || distance(hand, rest.pair[i]) > 0.1 * size)) motion.on[i] = now
    }
    if (pair) {
      motion.seen = now
      if (pair.every((hand, i) => distance(hand, rest.pair[i]) < size * 0.05)) {
        this.lifting = null
        return
      }
      if (pair.some((hand, i) => distance(hand, motion.pair?.[i] ?? rest.pair[i]) > size * 0.1)) {
        motion.pair = pair
        motion.stillSince = now
      }
      if (clear(pair, cube, size) && !(up > 0.3)) {
        // The cube was moved on the desk and let go.
        if (distance(cube, rest.cube) > size * 0.1) return this.reset(waiting)
        // Hands that settle again beside the cube have a new resting place.
        if (now - motion.at > 250 && now - motion.stillSince >= 150) {
          rest.pair = pair
          this.lifting = null
          return
        }
      }
    }
    const held = motion.on.every((at) => at != null && at >= (motion.off ?? now) - 1000)
    motion.held = held
    motion.shown = motion.off != null && held && (motion.shown || up > 0.3)
    if (motion.carried >= 1 && held) {
      this.start(motion.off, true)
      return this.result('start', solving, motion.off)
    }
    // Hands can wait on the cube. After ten seconds it may have been turned.
    // A lift before that has three more to be confirmed.
    const lost = !held && now - motion.seen > 600
    // A cube held up without both hands on it is no start either.
    const idle = !held && motion.proof >= 1 && now - motion.off > 3000
    if (lost || idle || now - motion.at > (motion.off == null ? 10000 : 13000)) return this.reset(waiting)
    // A lift that ended while the cube was hidden is dropped once it shows.
    return motion.shown && !motion.lowered
      ? { ...this.result('ready', starting), sinceMs: motion.off }
      : this.result('ready', ready)
  }

  // Add up how long the cube has been seen off its place. A pause in the
  // pictures counts for little, so it can delay a start but not confirm one.
  weigh(motion, seen, now) {
    const { size, width } = this.desk
    if (motion.lowered) this.lower(motion, motion.lowered)
    this.settle(motion, seen, now)
    const up = risen(seen, motion.place) / size
    const nearer = raisedNearer(seen, motion.place, size, width)
    const passed = Math.min(now - motion.cubeAt, 100)
    const before = motion.up
    motion.cubeAt = now
    motion.x = seen.x
    motion.up = up > 0.22 || nearer > 0.15
    if (Math.max(up, nearer) > 0.08) {
      motion.off ??= (motion.rested + now) / 2
      motion.back = motion.hidden = false
      // The time since the last picture counts only if the cube was up in both.
      const gain = !motion.up ? -1 / 600 : !before ? 0 : up > 0.3 ? 1 / 600 : 1 / 1200
      motion.proof = Math.max(0, motion.proof + passed * gain)
      // A second hand can come late, but what one hand did alone is no start.
      if (gain < 0 || motion.held) motion.carried = Math.max(0, motion.carried + passed * gain)
      // A cube moved about low for longer was not being lifted yet.
      if (motion.proof === 0) motion.off = Math.max(motion.off, now - 1000)
      return
    }
    // One odd outline does not put the cube down, unless it is the first one
    // after the cube was hidden and all of it is back.
    const found = motion.hidden && shifted(seen, motion.place) <= 0.08 * size
    if (motion.off == null || motion.back || found) this.lower(motion, now)
    motion.back = true
    motion.hidden = false
  }

  // The cube was on the desk at this time. Nothing before it counts.
  lower(motion, at) {
    motion.off = motion.lowered = null
    motion.proof = motion.carried = 0
    motion.up = false
    motion.rested = at
  }

  // A cube that stays at one height for 250 ms, no higher than a push along the
  // desk can bring it, rests there. A lift is measured and timed from there.
  settle(motion, seen, now) {
    const { size, width, low } = this.desk
    const { place, still } = motion
    if (!still || shifted(seen, still.cube) > 0.08 * size) {
      motion.still = { cube: seen, at: now }
      return
    }
    if (now - still.at < 250) return
    motion.still = { cube: seen, at: now }
    const { cube } = still
    if (risen(cube, place) > low * size || raisedNearer(cube, place, size, width) > 0.15) return
    motion.place = cube
    motion.off = null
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
    if (!pair) this.heldAt = null
    if (!landing) return this.result('running', solving)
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
    if (landing.released && now - landing.at >= 200) {
      if (this.checked == null || now - this.checked >= 200) {
        this.checked = now
        if (hasGrid(data, this.desk, cube)) return this.result('finish', 'Cube set down.', this.landing.at)
      }
      return this.result('running', 'Show the sticker seams or use Finish.')
    }
    return this.result('running', solving)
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
