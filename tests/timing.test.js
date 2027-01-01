import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SOLVED, turn } from '../src/cube.js'
import { Solve } from '../src/offline/session.js'
import { DeskTimer } from '../src/offline/timing.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { acquire } from '../src/tracking/acquire.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'

const mixed = "R U D' F2 B L".split(' ').reduce(turn, SOLVED)
const width = 640,
  height = 360

// Synthetic controls only. The warm ellipses represent visible patches on
// opposite hands. Positions are relative to the desk in cube-edge lengths.
function scene(
  size,
  now,
  {
    state = mixed,
    x = 0,
    y = 0,
    dx = 1.95,
    dy = 0.67,
    left = dy,
    right = dy,
    tone = [177, 110, 81],
    noise = 0,
    background,
    yaw = 31,
    pitch = 22,
    visible = true,
    prop = false,
  } = {},
) {
  const anchor = { x: 320, y: 215, size }
  const data = renderFree(state, {
    size,
    x: anchor.x + x * size,
    y: anchor.y + y * size,
    yaw,
    pitch,
    noise,
    background,
    seed: now + 1,
  })
  if (!visible) data.fill(0)
  if (prop) {
    data.fill(0)
    for (let row = anchor.y - 52; row <= anchor.y + 58; row++)
      for (let col = anchor.x - 58; col <= anchor.x + 58; col++)
        data.set([28, 170, 85, 255], 4 * (row * width + col))
  }
  for (const [sign, v] of [
    [-1, left],
    [1, right],
  ]) {
    if (v == null) continue
    const cx = anchor.x + size * (x + sign * dx)
    const cy = anchor.y + size * v
    const rx = size * 0.52,
      ry = size * 0.41
    for (let j = Math.max(0, Math.floor(cy - ry)); j < Math.min(height, cy + ry); j++)
      for (let i = Math.max(0, Math.floor(cx - rx)); i < Math.min(width, cx + rx); i++)
        if (((i - cx) / rx) ** 2 + ((j - cy) / ry) ** 2 <= 1) data.set(tone, 4 * (j * width + i))
  }
  return { data, anchor }
}

function attempt(size = 88, defaults = {}) {
  const timer = new DeskTimer()
  function frame(now, options = {}, matched = true) {
    const { data, anchor } = scene(size, now, { ...defaults, ...options })
    return timer.read(data, width, height, now, matched ? anchor : null)
  }
  function ready() {
    for (let t = 0; t <= 150; t += 50) frame(t)
    assert.equal(timer.phase, 'record')
    timer.arm(170)
    for (let t = 200; t <= 500; t += 50) frame(t)
    assert.equal(timer.phase, 'ready')
  }
  function start() {
    ready()
    assert.equal(frame(540, { dy: 0.56, dx: 1.87 }).phase, 'ready')
    const lift = frame(570, { dy: 0.38, dx: 1.6 })
    assert.equal(lift.phase, 'start')
    assert.equal(lift.atMs, 540)
  }
  function pickup() {
    start()
    for (let t = 600; t < 760; t += 40) frame(t, { dx: 1.14, dy: -0.55, y: -0.55 }, false)
    assert.ok(timer.picked)
  }
  return { frame, timer, ready, start, pickup }
}

const down = { dx: 1.14, dy: 0.12 }
test('two observed hands start the clock and a released desk placement stops it at first contact', () => {
  for (const size of [60, 88, 110]) {
    const { frame, pickup } = attempt(size)
    pickup()
    for (let t = 760; t < 880; t += 40) assert.equal(frame(t, down, false).phase, 'running')
    assert.equal(frame(880, {}, false).phase, 'running')
    assert.equal(frame(940, {}, false).phase, 'running')
    const result = frame(1020, {}, false)
    assert.equal(result.phase, 'finish')
    assert.equal(result.atMs, 760)
  }
})

test('recording and readiness are separate and require a verified stationary pair', () => {
  for (const options of [
    { left: null, right: null },
    { left: null },
    { visible: false },
    { dx: 1.14, dy: 0 },
    { background: [172, 104, 86] },
  ]) {
    const { frame } = attempt()
    for (let t = 0; t < 600; t += 75) assert.equal(frame(t, options).phase, 'prepare')
  }
  const { frame, timer } = attempt()
  for (let t = 0; t < 600; t += 75) assert.equal(frame(t, {}, false).phase, 'prepare')
  for (let t = 600; t < 1200; t += 75) assert.equal(frame(t, { x: t % 2 ? -0.2 : 0.2 }).phase, 'prepare')
  for (let t = 1200; t < 1350; t += 75) assert.equal(frame(t).phase, 'prepare')
  for (let t = 1350; t < 2400; t += 75) assert.equal(frame(t).phase, 'record')
  timer.arm(2400)
  for (let t = 2400; t < 2700; t += 75) assert.equal(frame(t).phase, 'record')
  assert.equal(frame(2700).phase, 'ready')
})

test('a single hand, a disappearance, horizontal motion, brief jitter or a long skip cannot start timing', () => {
  for (const options of [
    { left: 0.38 },
    { left: null },
    { left: null, right: null },
    { dx: 1.65 },
    { dx: 1.95, dy: 0.64 },
    { dx: 2.35, dy: 0.28 },
    { visible: false },
  ]) {
    const { ready, frame } = attempt()
    ready()
    for (let t = 540; t < 900; t += 40) assert.notEqual(frame(t, options).phase, 'start')
  }
  const { ready, frame } = attempt()
  ready()
  frame(540, { dy: 0.42 })
  assert.equal(frame(800, { dy: 0.31 }).phase, 'prepare')
})

test('brief match dropouts allow a visible lift while stale poses return to preparation', () => {
  const { ready, frame } = attempt()
  ready()
  assert.equal(frame(580, {}, false).phase, 'ready')
  assert.equal(frame(620, { dy: 0.55 }, false).phase, 'ready')
  assert.equal(frame(700, { dy: 0.39 }, false).phase, 'start')
  const stale = attempt()
  stale.ready()
  for (let t = 540; t < 800; t += 40) stale.frame(t, {}, false)
  assert.equal(stale.timer.phase, 'prepare')
})

test('no pickup, a hover, hidden release or a sustained grip cannot finish a solve', () => {
  const { frame, start } = attempt()
  start()
  for (let t = 600; t < 1200; t += 40) assert.equal(frame(t, t < 800 ? down : {}, false).phase, 'running')
  for (const options of [{ dy: 0, y: -0.42 }, { left: null }, { right: null }, { visible: false }, down]) {
    const trial = attempt()
    trial.pickup()
    trial.frame(760, down, false)
    for (let t = 800; t < 1350; t += 50) assert.equal(trial.frame(t, options, false).phase, 'running')
  }
})

test('a visibly released drop above the desk cannot establish a set-down', () => {
  const { frame, pickup } = attempt()
  pickup()
  frame(760, { y: -0.35 }, false)
  for (let t = 800; t < 1200; t += 40) assert.equal(frame(t, {}, false).phase, 'running')
})

test('a bounce discards the first contact and timestamps the later stable placement', () => {
  const { frame, pickup } = attempt()
  pickup()
  frame(760, down, false)
  frame(800, {}, false)
  frame(840, { ...down, y: -0.36 }, false)
  frame(880, down, false)
  for (let t = 920; t < 1080; t += 40) assert.equal(frame(t, {}, false).phase, 'running')
  assert.equal(frame(1080, {}, false).atMs, 880)
})

test('a callback pause preserves time but cannot confirm a hidden endpoint', () => {
  const { frame, timer, pickup } = attempt()
  pickup()
  frame(760, down, false)
  frame(800, {}, false)
  for (let t = 1400; t < 1800; t += 40) assert.equal(frame(t, {}, false).phase, 'running')
  assert.equal(timer.started, 540)
})

test('manual start retains its timestamp even when a desk reference is unavailable', () => {
  const { frame, timer } = attempt()
  timer.start(1200)
  const reading = frame(1300, {}, false)
  assert.equal(reading.phase, 'running')
  assert.match(reading.hint, /Finish/)
  assert.equal(timer.started, 1200)
})

test('a plain colored object at the desk cannot supply a sticker grid at release', () => {
  const { frame, pickup, timer } = attempt()
  pickup()
  frame(760, { ...down, prop: true }, false)
  for (let t = 800; t <= 1400; t += 40) assert.equal(frame(t, { prop: true }, false).phase, 'running')
  assert.ok(timer.checked >= 960)
})

test('a manual start can still use an earlier desk measurement for automatic finish', () => {
  const { frame, timer } = attempt()
  for (let t = 0; t <= 450; t += 50) assert.equal(frame(t, { left: null }).phase, 'prepare')
  timer.start(500)
  for (let t = 540; t < 760; t += 40) frame(t, { dx: 1.14, dy: -0.55, y: -0.55 }, false)
  frame(760, down, false)
  for (let t = 800; t < 960; t += 40) frame(t, {}, false)
  assert.equal(frame(960, {}, false).atMs, 760)
})

test('a detected mixed cube can supply the desk reference with only the visible hand regions', () => {
  const timer = new DeskTimer()
  for (let t = 0; t <= 600; t += 50) {
    const { data } = scene(90, t, { noise: 3 })
    const frame = detectedFrame(data)
    const fit = acquire(frame, mixed, DEFAULT)
    assert.ok(fit)
    const { x, y, s } = fit.camera
    const event = timer.read(data, width, height, t, { x, y, size: 3 * s })
    if (event.phase === 'record') timer.arm(t + 15)
  }
  assert.equal(timer.phase, 'ready')
})

test('placement can finish on a solved or mixed cube, with changing views and hand colors', () => {
  for (const tone of [
    [75, 47, 36],
    [230, 189, 164],
  ]) {
    for (const state of [SOLVED, mixed]) {
      const { frame, pickup } = attempt(82, { noise: 4, tone })
      pickup()
      const moved = { state, yaw: 47, x: 0.4 }
      frame(760, { ...moved, ...down }, false)
      for (let t = 800; t <= 1000; t += 40) {
        const reading = frame(t, moved, false)
        if (t === 1000) assert.equal(reading.atMs, 760)
      }
    }
  }
})

// Synthetic MediaPipe-style ordering, independent of the warm ellipses.
// Only normalized geometry enters the timer. Real palm tracking needs a
// separate camera test and can fail even with two reported skeletons.
function landmarks({ dx = 1.95, dy = 0.67, left = dy, right = dy, x = 0 } = {}) {
  return [-1, 1].map((sign, i) => {
    const at = (u, v) => ({
      x: (320 + 88 * (x + sign * (dx + u))) / width,
      y: (215 + 88 * ((i ? right : left) + v)) / height,
      z: 0,
    })
    const points = [at(0, -0.45), at(-0.14, -0.2), at(-0.27, -0.14), at(-0.39, -0.08), at(-0.53, 0)]
    for (const u of [-0.26, -0.09, 0.09, 0.26]) for (const v of [0, 0.16, 0.34, 0.53]) points.push(at(u, v))
    return points
  })
}

function trackedTrial(classify = classifier(DEFAULT)) {
  const timer = new DeskTimer(classify)
  const frame = (t, options = {}, hands = landmarks(options)) => {
    const { data, anchor } = scene(88, t, { ...options, tone: [38, 42, 44] })
    return timer.read(data, width, height, t, anchor, hands)
  }
  function ready(options = {}) {
    for (let t = 0; t <= 500; t += 50) {
      const event = frame(t, options)
      if (event.phase === 'record') timer.arm(t + 20)
    }
    assert.equal(timer.phase, 'ready')
  }
  function pickup() {
    ready()
    frame(540, { dy: 0.56 })
    assert.equal(frame(580, { dy: 0.4, dx: 1.14 }).atMs, 540)
    for (let t = 620; t <= 740; t += 40) frame(t, { dx: 1.14, dy: -0.55, y: -0.55 })
    assert.ok(timer.picked)
  }
  return { timer, frame, ready, pickup }
}

test('palms and fingertips work independently of warm pixel detection and hand order', () => {
  const { frame, pickup } = trackedTrial()
  pickup()
  for (let t = 780; t <= 860; t += 40) frame(t, down)
  for (let t = 900; t < 1060; t += 40) assert.equal(frame(t, {}, landmarks().reverse()).phase, 'running')
  assert.equal(frame(1060, {}, landmarks().reverse()).atMs, 780)
})

test('a raised wrist can place fingertips on the mat but two hovering hands cannot arm', () => {
  const { ready } = trackedTrial()
  ready({ dy: -0.45 })
  const { frame } = trackedTrial()
  for (let t = 0; t <= 600; t += 50) assert.equal(frame(t, { dy: -1 }).phase, 'prepare')
})

test('empty, partial, duplicate, collapsed or malformed landmark pairs cannot borrow warm patches', () => {
  const [left, right] = landmarks()
  const invalid = structuredClone(left)
  invalid[3].x = NaN
  for (const hands of [
    [],
    null,
    [left],
    [left, left],
    [left.slice(1), right],
    [invalid, right],
    [Array(21).fill(left[1]), right],
  ]) {
    const timer = new DeskTimer()
    for (let t = 0; t <= 600; t += 100) {
      const { data, anchor } = scene(88, t)
      assert.equal(timer.read(data, width, height, t, anchor, hands).phase, 'prepare')
    }
  }
})

test('a missing hand cannot establish landmark lift or release, even with visible cube pixels', () => {
  const trial = trackedTrial()
  trial.ready()
  trial.frame(540, { dy: 0.54 })
  assert.equal(trial.frame(580, {}, []).phase, 'prepare')
  assert.notEqual(trial.frame(620, { dy: 0.38 }).phase, 'start')
  const { frame, pickup } = trackedTrial()
  pickup()
  frame(780, down)
  for (let t = 820; t < 1300; t += 40) assert.equal(frame(t, {}, [landmarks()[0]]).phase, 'running')
})

test('a warm-patch fallback cannot complete a hand lift begun with landmarks', () => {
  const { frame, ready, timer } = trackedTrial()
  ready()
  frame(540, { dy: 0.54 })
  const { data, anchor } = scene(88, 580, { dy: 0.38 })
  assert.equal(timer.read(data, width, height, 580, anchor).phase, 'prepare')
})

function clippedWrists(options) {
  const hands = landmarks(options)
  hands[0][0].x = -0.08
  hands[1][0].x = 1.08
  return hands
}

test('cropped wrists allow preparation and a real approach without creating a spurious lift', () => {
  const { timer, frame } = trackedTrial()
  for (let t = 0; t <= 500; t += 50) {
    const event = frame(t, {}, clippedWrists())
    if (event.phase === 'record') timer.arm(t + 20)
  }
  assert.equal(timer.phase, 'ready')
  // Wrist estimates appearing and disappearing must not move the palm.
  assert.equal(frame(540).phase, 'ready')
  assert.equal(frame(580, {}, clippedWrists()).phase, 'ready')
  // Reposition both hands well away from the cube.
  frame(620, {}, clippedWrists({ dy: 0.55, dx: 1.88 }))
  assert.equal(frame(660, {}, clippedWrists({ dy: 0.44, dx: 1.8 })).phase, 'ready')
  assert.equal(frame(700, {}, clippedWrists()).phase, 'ready')
  frame(740, {}, clippedWrists({ dy: 0.55 }))
  const lift = frame(780, {}, clippedWrists({ dy: 0.4, dx: 1.14 }))
  assert.equal(lift.phase, 'start')
  assert.equal(lift.atMs, 740)
})

test('clipped knuckles, insufficient visible fingers and a collapsed knuckle span prevent readiness', () => {
  for (const edit of [
    (hand) => (hand[9].x = -0.01),
    (hand) => {
      for (const i of [1, 2, 3, 4, 7, 8, 11]) hand[i].y = 1.05
    },
    (hand) => (hand[17] = hand[5]),
  ]) {
    const { frame } = trackedTrial()
    const hands = landmarks()
    edit(hands[0])
    for (let t = 0; t <= 600; t += 60) assert.equal(frame(t, {}, hands).phase, 'prepare')
  }
})

test('a slightly deeper set-down needs a stable grid and a visible release before the hands leave', () => {
  for (const release of ['clear', 'hidden', 'one-sided', 'brief', 'far', 'grip']) {
    const { frame, pickup } = trackedTrial()
    pickup()
    const y = release === 'far' ? -0.48 : -0.21
    for (let t = 780; t <= 1020; t += 40) assert.equal(frame(t, { ...down, y }).phase, 'running')
    let event
    for (let i = 0; i < 2; i++) {
      const opening = clippedWrists({ dx: 1.49, dy: 0.05 })
      const hands = i ? clippedWrists({ dx: 2.05, dy: 0.05 }) : opening
      if (release === 'one-sided') hands[1] = opening[1]
      const hidden = release === 'hidden' || (release === 'brief' && i === 1)
      event = frame(1060 + i * 50, { y }, hidden ? [] : release === 'grip' ? landmarks(down) : hands)
      if (!i) assert.equal(event.phase, 'running')
    }
    if (release === 'clear') {
      assert.equal(event.phase, 'finish')
      assert.equal(event.atMs, 780)
    } else assert.equal(event.phase, 'running')
  }
})

test('a brief stationary dropout holds Ready but cannot create or bridge a lift', () => {
  const { ready, frame, timer } = trackedTrial()
  ready()
  assert.equal(frame(540, {}, []).phase, 'ready')
  assert.equal(frame(580, { visible: false }).phase, 'ready')
  assert.equal(frame(620).phase, 'ready')
  assert.equal(timer.stats.heldReady, 2)
  assert.equal(timer.stats.readyEntries, 1)
  assert.equal(timer.stats.readyLosses, 0)
  assert.equal(frame(660, {}, []).phase, 'ready')
  assert.equal(frame(700, { dy: 0.38, dx: 1.14 }).phase, 'prepare')
  assert.equal(timer.stats.readyLosses, 1)
  assert.equal(timer.started, undefined)

  const lost = trackedTrial()
  lost.ready()
  for (let t = 540; t <= 660; t += 40) lost.frame(t, {}, [])
  assert.equal(lost.timer.phase, 'prepare')
  assert.equal(lost.timer.stats.handMisses, 4)
})

test('a stable hand adjustment retains Ready without backdating the next lift', () => {
  const { ready, frame } = trackedTrial()
  ready()
  for (let t = 540; t <= 900; t += 40) assert.equal(frame(t, { dy: 0.48, dx: 1.88 }).phase, 'ready')
  assert.equal(frame(940, { dy: 0.36, dx: 1.72 }).phase, 'ready')
  const lift = frame(980, { dy: 0.26, dx: 1.14 })
  assert.equal(lift.phase, 'start')
  assert.equal(lift.atMs, 940)
})

// Approximate projected foreshortening as the palm turns edge-on. Keep
// visible thumb and finger positions independent of the knuckle span.
function folded(options, factor) {
  const pair = landmarks(options)
  const p = pair[0]
  const center = (p[5].x + p[17].x) / 2
  for (const i of [5, 9, 13, 17]) p[i].x = center + (p[i].x - center) * factor
  return pair
}

test('a palm rotating down at contact preserves a measured rise only during a two-handed reach', () => {
  for (const scenario of ['grasp', 'horizontal', 'one rise', 'collapsed', 'away']) {
    const { ready, frame } = trackedTrial()
    ready()
    if (scenario !== 'one rise') frame(540, { dy: scenario === 'horizontal' ? 0.67 : 0.55, dx: 1.9 })
    const move = { dy: scenario === 'horizontal' ? 0.67 : 0.4, dx: scenario === 'away' ? 1.95 : 1.6 }
    assert.equal(frame(580, {}, folded(move, scenario === 'collapsed' ? 0.42 : 0.58)).phase, 'ready')
    const result = frame(620, {}, folded({ dx: 1.14, dy: 0.68 }, 0.56))
    if (scenario === 'grasp') {
      assert.equal(result.phase, 'start')
      assert.equal(result.atMs, 540)
    } else assert.notEqual(result.phase, 'start', scenario)
  }
})

test('the top of a raised cube can leave the picture only after a measured two-handed pickup', () => {
  for (const mode of ['partial', 'no grip', 'missing', 'no contact', 'stale', 'not clipped']) {
    const { timer, frame, ready } = trackedTrial()
    ready()
    frame(540, { dy: 0.56 })
    assert.equal(frame(580, { dy: 0.4, dx: 1.14 }).phase, 'start')
    const first = { dx: 1.14, dy: -1.35, y: -1.35 }
    frame(620, first, mode === 'no grip' ? [] : landmarks(first))
    assert.ok(!timer.picked)
    const y = mode === 'not clipped' ? -1.56 : -1.91
    const next = { y, dy: y, dx: mode === 'no contact' ? 1.95 : 1.14 }
    const hands = landmarks(next)
    hands[0][9].y = -0.05
    frame(mode === 'stale' ? 765 : 680, next, mode === 'missing' ? [] : hands)
    assert.equal(timer.picked, mode === 'partial', mode)
  }
})

test('a first grip already in motion needs two prior rises and current contact with a rising cube', () => {
  for (const mode of ['raised', 'slide', 'lowered', 'one rise', 'clear', 'one hand']) {
    const { ready, frame } = trackedTrial()
    ready()
    if (mode !== 'one rise') frame(550, { dy: 0.55 })
    frame(625, { dy: 0.41, dx: 1.6 })
    const x = mode === 'slide' ? 0.18 : 0
    const y = mode === 'slide' ? 0 : mode === 'lowered' ? 0.18 : -0.18
    const options = { x, y, dx: mode === 'clear' ? 1.6 : 1.14, dy: 0.05 }
    const hands = landmarks(options)
    if (mode === 'one hand') hands.pop()
    const event = frame(725, options, hands)
    if (mode === 'raised') assert.equal(event.atMs, 550)
    else assert.notEqual(event.phase, 'start', mode)
  }
})

test('a dropped hand observation during placement restarts the release dwell', () => {
  const { frame, pickup } = trackedTrial()
  pickup()
  frame(780, down)
  frame(820)
  frame(860, {}, [])
  frame(900)
  assert.equal(frame(980).phase, 'running')
  const finish = frame(1040)
  assert.equal(finish.phase, 'finish')
  assert.equal(finish.atMs, 780)
})

test('only an already confirmed bilateral withdrawal can finish as both hands leave the view', () => {
  for (const mode of ['released', 'unconfirmed', 'regrip', 'bounce', 'occluded']) {
    const { frame, pickup } = trackedTrial()
    pickup()
    frame(780, down)
    frame(820, { dx: 1.49, dy: 0.05 })
    const second = mode === 'unconfirmed' ? [] : landmarks({ dx: 2.05, dy: 0.05 })
    assert.equal(frame(860, {}, second).phase, 'running')
    if (mode === 'regrip') frame(900, down)
    else frame(900, { y: mode === 'bounce' ? -0.38 : 0, visible: mode !== 'occluded' }, [])
    const event = frame(980, {}, [])
    if (mode === 'released') assert.equal(event.atMs, 780)
    else assert.equal(event.phase, 'running', mode)
  }
})

test('explicit interruption clears ready and landing evidence while preserving elapsed time', () => {
  const idle = trackedTrial()
  idle.ready()
  assert.equal(idle.timer.interrupt('Camera paused.').phase, 'prepare')
  assert.equal(idle.frame(540).phase, 'prepare')
  assert.equal(idle.timer.stats.readyLosses, 1)
  const { frame, pickup, timer } = trackedTrial()
  pickup()
  frame(780, down)
  assert.equal(timer.interrupt('Camera paused.').phase, 'running')
  assert.equal(timer.stats.landingResets, 1)
  assert.equal(timer.started, 540)
  assert.match(frame(820).hint, /Finish/)
})

test('a slightly clipped pinky can qualify a stationary pair only with the other knuckles in line', () => {
  const options = { dx: 3.4 }
  const { ready, frame } = trackedTrial()
  ready(options)
  // Oscillating at the side boundary must not move the motion reference.
  for (let t = 540; t <= 820; t += 40) assert.equal(frame(t, { dx: t % 80 ? 3.34 : 3.4 }).phase, 'ready')
  for (const edit of [
    (h) => {
      h[17].x = -0.04
    },
    (h) => {
      h[17].y += 0.1
    },
    (h) => {
      h[13].x = -0.01
    },
    (h) => {
      h[17].y = -0.01
    },
  ]) {
    const trial = trackedTrial()
    const hands = landmarks(options)
    edit(hands[0])
    for (let t = 0; t <= 600; t += 60) assert.equal(trial.frame(t, {}, hands).phase, 'prepare')
  }
})

test('slight outward palm motion needs a shorter span and fingers reaching in before lift', () => {
  for (const mode of ['rotate', 'no shrink', 'far', 'no approach', 'one rise']) {
    const { ready, frame } = trackedTrial()
    ready({ dx: 1.7 })
    if (mode !== 'one rise') frame(540, { dy: 0.53, dx: 1.72 })
    const hands = folded({ dy: 0.4, dx: mode === 'far' ? 1.95 : 1.84 }, mode === 'no shrink' ? 1 : 0.7)
    const close = landmarks({ dy: 0.4, dx: 1.13 })
    if (mode !== 'no approach') hands[0][4] = close[0][4]
    hands[1] = close[1]
    const event = frame(580, {}, hands)
    if (mode === 'rotate') assert.equal(event.atMs, 540)
    else assert.notEqual(event.phase, 'start', mode)
  }
})

test('one leading hand requires further bilateral rise and an immediate measured approach', () => {
  for (const mode of [
    'left',
    'right',
    'one hand',
    'tiny',
    'no leader',
    'distant',
    'stale',
    'missing',
    'stall',
    'small',
  ]) {
    const { ready, frame } = trackedTrial()
    ready()
    const lagging = mode === 'one hand' ? 0.67 : mode === 'tiny' ? 0.65 : 0.62
    const leading = mode === 'no leader' ? 0.58 : mode === 'stall' ? 0.45 : 0.53
    assert.equal(
      frame(540, mode === 'left' ? { left: leading, right: lagging } : { left: lagging, right: leading })
        .phase,
      'ready',
    )
    if (mode === 'missing') frame(570, {}, [])
    const event = frame(mode === 'stale' ? 670 : 600, {
      dy: mode === 'small' ? 0.49 : 0.41,
      dx: mode === 'distant' ? 1.75 : 1.14,
    })
    if (mode === 'left' || mode === 'right') assert.equal(event.atMs, 540, mode)
    else assert.notEqual(event.phase, 'start', mode)
  }
})

test('an obscured second grip still needs visible descent, stable contact and bilateral release', () => {
  for (const mode of [
    'left',
    'right',
    'never raised',
    'side switch',
    'no grip',
    'brief',
    'hidden',
    'unilateral',
    'gap',
    'bounce',
    'no grid',
    'no pickup',
  ]) {
    const { frame, ready, pickup, timer } = trackedTrial()
    if (mode === 'no pickup') {
      ready()
      timer.start(540)
    } else pickup()
    const side = mode === 'left' ? 0 : 1
    const travel = { dx: mode === 'no grip' ? 1.95 : 1.14, dy: -0.55, y: -0.55 }
    if (mode !== 'never raised') {
      frame(780, travel, [landmarks(travel)[mode === 'side switch' ? 1 - side : side]])
      frame(820, travel, [landmarks(travel)[mode === 'side switch' ? 1 - side : side]])
    }
    const placed = { prop: mode === 'no grid' }
    const held = [landmarks(down)[side]]
    frame(860, placed, held)
    if (mode !== 'brief') frame(900, placed, held)
    frame(940, mode === 'bounce' ? travel : placed, mode === 'gap' ? [] : [landmarks({ dx: 1.55 })[side]])
    if (mode === 'gap') frame(1010, placed, [])
    const t = mode === 'gap' ? 1080 : 980
    const clear = mode === 'hidden' ? [] : mode === 'unilateral' ? [landmarks()[side]] : landmarks()
    for (let i = 0; i < 160; i += 40) assert.equal(frame(t + i, placed, clear).phase, 'running', mode)
    const event = frame(t + 160, placed, clear)
    if (mode === 'left' || mode === 'right') assert.equal(event.atMs, 860, mode)
    else assert.equal(event.phase, 'running', mode)
  }
})

test('Ready cannot flash on the last frame of an expiring desk match', () => {
  const { timer, frame } = attempt()
  for (let t = 0; t <= 150; t += 50) frame(t)
  timer.arm(170)
  frame(220)
  for (let t = 270; t <= 470; t += 50) assert.notEqual(frame(t, {}, false).phase, 'ready')
  assert.equal(timer.stats.readyEntries, 0)
  assert.equal(frame(485).phase, 'ready')
  assert.equal(timer.stats.readyEntries, 1)
})

test('framing advice is specific to a clipped palm', () => {
  const { frame } = trackedTrial()
  const hands = landmarks()
  hands[0][9].x = -0.1
  assert.match(frame(0, {}, hands).hint, /camera back/)
  hands[0] = landmarks()[0]
  hands[0][17] = hands[0][5]
  assert.doesNotMatch(frame(50, {}, hands).hint, /camera back/)
})

// Generated drops. Heights and distances are cube edges, times ms. A
// 57 mm cube falls 8.6e-5 edges per ms squared. Contact is known exactly.
const GRAVITY = 8.6e-5
const CONTACT = 1000
const grip = (up = 0) => ({ y: -up, hands: landmarks({ dx: 1.14, dy: 0.12 - up }) })

// Both hands open at the release height while the cube falls between them.
function drop({ height = 0.9, bounce = 0, roll = 0, rollMs = 200, x = 0, level = 0, open = 0.006 } = {}) {
  const release = CONTACT - Math.sqrt(height / GRAVITY)
  const flight = 2 * Math.sqrt(bounce / GRAVITY)
  return (t) => {
    const since = t - CONTACT
    let up = 0
    if (since < 0) up = height - GRAVITY * Math.max(0, t - release) ** 2
    else if (since < flight) up = bounce - GRAVITY * (since - flight / 2) ** 2
    const rolled = Math.max(0, Math.min(1, since / rollMs))
    const dx = 1.14 + Math.min(0.9, open * Math.max(0, t - release))
    const hands = landmarks({ dx, dy: 0.12 - height, x })
    return { x: x + roll * rolled, y: -level - up, yaw: 31 + (roll ? 25 * rolled : 0), hands }
  }
}

// Change what the camera sees from a time after the first contact.
const then = (path, after, change) => (t) => ({ ...path(t), ...(t >= CONTACT + after && change(t)) })

// The cube is solved unless a case says otherwise, so that every control
// has to be stopped by its own rule.
function play(path, step = 44, until = 4200, trial = trackedTrial()) {
  const { frame, pickup, timer } = trial
  pickup()
  for (let t = 780; t <= until; t += step) {
    const { hands, ...cube } = path(t)
    const event = frame(t, { state: SOLVED, ...cube }, hands)
    if (event.phase === 'finish') return { atMs: event.atMs, confirmedMs: t }
  }
  assert.equal(timer.phase, 'running')
  return null
}

const drops = {
  'from above the desk': drop(),
  'from just above the desk': drop({ height: 0.4 }),
  'with a bounce': drop({ bounce: 0.2 }),
  'with a high bounce': drop({ height: 1.2, bounce: 0.4 }),
  'with a short roll': drop({ roll: 0.4 }),
  'to one side of the start spot': drop({ x: 1.1, bounce: 0.15, roll: -0.3 }),
  'let go just above the desk': drop({ height: 0.2, bounce: 0.12, open: 0.015 }),
  'let go at the desk, then a bounce': (t) =>
    t < CONTACT ? grip(0.5) : t < CONTACT + 20 ? grip() : drop({ bounce: 0.15 })(t),
  'let go at the desk, then a roll': (t) =>
    t < CONTACT ? grip(0.5) : t < CONTACT + 40 ? grip() : drop({ roll: 0.4 })(t),
  'with a longer roll': drop({ roll: 0.6, rollMs: 400 }),
  'let go at the desk, then a late slip down': (t) => ({
    ...(t < CONTACT ? grip(0.5) : t < CONTACT + 20 ? grip() : { hands: landmarks() }),
    ...(t >= 1180 && { y: 0.12 }),
  }),
  'with two sides in view': (t) => ({ ...drop()(t), ...(t > CONTACT && { yaw: 5 }) }),
  'with one hand unseen for a moment': (t) => ({
    ...drop()(t),
    ...(t > 2000 && t < 2100 && { hands: [landmarks()[0]] }),
  }),
}

// Behind the start spot the desk height is unknown, so the picture cannot
// show when the cube touched down. A hand out of the picture may be on it.
const unsupported = {
  'far behind the start spot': drop({ level: 0.45 }),
  'both hands leave the picture': then(drop({ bounce: 0.2 }), 400, () => ({ hands: [] })),
  'one hand leaves the picture': then(drop(), 300, () => ({ hands: [landmarks()[0]] })),
}

// A cube slips and both hands recoil. After a while they reach back,
// grip it 200 ms later and lift it to go on with the solve.
const slip = (back, bounce) => (t) => {
  const since = t - CONTACT
  if (since > back + 250) return grip(Math.min(0.6, (since - back - 250) / 330))
  const fallen = drop({ height: 0.6, bounce })(t)
  if (since < -84) return fallen
  const away = Math.min(1, (since + 84) / 150, Math.max(0, 1 - (since - back) / 200))
  return { ...fallen, hands: landmarks({ dx: 1.14 + 0.81 * away, dy: 0.12 + 0.18 * away }) }
}

const [clearLeft, clearRight] = landmarks()
const controls = {
  'a held hover': () => grip(0.5),
  'a hover that ends clear of the desk': (t) =>
    t < CONTACT ? grip(0.42) : { y: -0.42, hands: landmarks() },
  'a mid-solve rest in both hands': (t) => (t > 1000 && t < 1900 ? grip() : grip(0.6)),
  'a mid-solve rest with a short regrip': (t) =>
    t < CONTACT || t > 1300 ? grip(0.6) : t > 1090 && t < 1190 ? { hands: landmarks() } : grip(),
  'one hand lifting': (t) =>
    t < CONTACT ? grip(0.5) : t < 1100 ? grip() : { hands: [clearLeft, grip().hands[1]] },
  'a drop with one hand still on the cube': then(drop(), -60, () => ({
    hands: [clearLeft, grip().hands[1]],
  })),
  'an obscured release': (t) => ({ ...drop()(t), ...(t > 880 && t < 1100 && { hands: [] }) }),
  'a release with one hand obscured': (t) => ({
    ...drop()(t),
    ...(t > 880 && t < 1100 && { hands: [clearRight] }),
  }),
  'a fumble picked up at once': then(drop(), 200, (t) => grip(t < 1320 ? 0 : 0.6)),
  'a fumble picked up after half a second': then(drop({ bounce: 0.2 }), 500, (t) =>
    grip(t < 1620 ? 0 : 0.6),
  ),
  'a fumble picked up after 700 ms': then(drop(), 700, (t) => grip(t < 1820 ? 0 : 0.6)),
  'a fumble with one hand back on the cube': then(drop(), 300, () => ({
    hands: [clearLeft, grip().hands[1]],
  })),
  'hands waiting over a dropped cube': then(drop(), -40, () => ({
    hands: landmarks({ dx: 0.9, dy: -1.3 }),
  })),
  'hands lost before they are seen clear': then(drop(), 60, () => ({ hands: [] })),
  'a slow roll that goes on too long': drop({ roll: 0.9, rollMs: 900 }),
  'a hidden hand while the cube moves': then(drop({ roll: 0.4 }), 60, (t) => ({
    hands: t < 1120 ? [clearLeft] : landmarks(),
  })),
  'hands hidden for a while before they are clear': then(drop(), 10, (t) => ({
    hands: t < 1200 ? [] : landmarks(),
  })),
  'unseen hands lifting the cube': then(drop({ height: 0.6 }), 250, (t) => ({
    hands: t < 1950 ? [] : grip(0.6).hands,
    y: t < 1950 ? 0 : -0.6,
  })),
  'hands seen only now and then': then(drop(), 200, (t) => ({ hands: t % 120 < 40 ? landmarks() : [] })),
  'stickers first seen as the hands disappear': then(drop(), 0, (t) => ({
    prop: t < 3300,
    ...(t >= 3300 && { hands: t < 3420 ? [] : grip().hands }),
  })),
  'a fall from a one-hand grip': (t) => {
    if (t < 840) return grip()
    const { hands, ...cube } = drop({ height: 0.6 })(t)
    return { ...cube, hands: [clearLeft, hands[1]] }
  },
  'a cube covered for a moment': then(drop(), 200, (t) => ({ visible: t > 1320 })),
  'a cube that ends above the desk band': then(drop({ level: 0.2 }), 600, () => ({ y: -0.25 })),
  'a small shift as the hands open': (t) => (t < CONTACT ? grip(0.35) : { y: -0.2, hands: landmarks() }),
  'a drop in front of the start spot, moved later': then(drop({ level: -0.32 }), 500, () => ({ y: 0 })),
  'a still cube held by one hand for a moment': then(drop(), 800, (t) => ({
    hands: t < 2500 ? [clearLeft, grip().hands[1]] : landmarks(),
  })),
  'an unsolved cube that later reads as solved': (t) => ({
    ...drop()(t),
    state: t < 3400 ? mixed : SOLVED,
  }),
  'a cube covered after the drop': then(drop(), 200, () => ({ visible: false })),
  'a dropped object without stickers': then(drop(), 0, () => ({ prop: true })),
}

test('a drop finishes at first contact once both hands are clear and the cube has rested', () => {
  for (const [name, path] of Object.entries(drops))
    for (const step of [20, 44, 55]) {
      const finish = play(path, step)
      assert.ok(finish, `${name}, ${step} ms`)
      // The desk band can be entered one view before the exact contact.
      assert.ok(finish.atMs <= CONTACT && finish.atMs >= CONTACT - step, `${name}: ${finish.atMs}`)
    }
})

test('the two second rest starts over when the cube moves or a hand comes near', () => {
  assert.ok(play(drop(), 20).confirmedMs >= CONTACT + 2000)
  assert.ok(play(drops['with a longer roll'], 20).confirmedMs >= CONTACT + 2300)
  const near = then(drop(), 1400, (t) => ({ hands: landmarks(t < 2700 ? { dx: 0.9, dy: -1.3 } : {}) }))
  assert.ok(play(near, 20, 5000).confirmedMs >= 4700)
})

test('known limit: far behind the start spot or with a hand unseen a drop needs the manual finish', () => {
  for (const [name, path] of Object.entries(unsupported)) assert.equal(play(path), null, name)
  // Views too far apart to tell when the cube landed.
  assert.equal(play(drop(), 120), null)
})

test('a fumble leaves nothing behind for the later finish', () => {
  const finish = play((t) => {
    if (t < 1400) return drop({ bounce: 0.2 })(t)
    if (t < 1900) return grip(t < 1500 || t > 1800 ? 0 : 0.6)
    return { hands: landmarks() }
  }, 20)
  assert.equal(finish.atMs, 1820)
})

test('color patches alone cannot establish a drop', () => {
  const { frame, pickup } = attempt()
  pickup()
  for (let t = 780; t <= 2600; t += 44) {
    const { y, yaw } = drop()(t)
    const at = t < 900 ? { dx: 1.14, dy: -0.8 } : {}
    assert.equal(frame(t, { y, yaw, ...at }, false).phase, 'running')
  }
})

test('a slipped cube that is picked up again within two seconds cannot finish', () => {
  for (const back of [900, 1300, 1800])
    for (const bounce of [0, 0.12, 0.3])
      for (const step of [17, 33, 44, 60])
        assert.equal(play(slip(back, bounce), step), null, `${back} ms, bounce ${bounce}, ${step} ms`)
})

test('a hover, a mid-solve rest, one hand, a hidden release or a fumble cannot finish', () => {
  for (const [name, path] of Object.entries(controls))
    for (const step of [20, 44, 55]) assert.equal(play(path, step), null, `${name}, ${step} ms`)
})

const after = (moves) => moves.split(' ').reduce(turn, SOLVED)
// The last one shows two solved sides and a single wrong sticker on a third.
const unsolved = ['U', "U'", 'D', 'R', 'L', 'F', 'B', "F U' F U F U F U' F' U' F2"].map(after)

test('an unsolved cube that is dropped and left alone never finishes', () => {
  for (const state of [mixed, ...unsolved])
    for (const bounce of [0, 0.2])
      assert.equal(
        play((t) => ({ ...drop({ bounce })(t), state }), 44, 6200),
        null,
        `${state}, ${bounce}`,
      )
  for (const back of [2100, 3000, 5000])
    for (const step of [17, 44, 60])
      assert.equal(
        play((t) => ({ ...slip(back, 0.12)(t), state: mixed }), step, 6800),
        null,
        `${back}, ${step}`,
      )
})

test('a drop needs two complete sides of one color each, and a palette to read them', () => {
  // Glare on the bottom row hides every wrong sticker of a D turn.
  const row = [
    [323, 268],
    [297, 260],
    [272, 252],
    [344, 265],
    [358, 252],
    [371, 240],
  ]
  const centers = [
    [320, 174],
    [296, 232],
    [359, 225],
  ]
  const glare = (state, spots, tone = 255) => {
    const trial = trackedTrial()
    const read = trial.timer.read.bind(trial.timer)
    trial.timer.read = (data, w, h, now, ...rest) => {
      if (now > CONTACT + 100)
        for (const [x, y] of spots)
          for (let v = y - 8; v <= y + 8; v++) data.fill(tone, 4 * (v * w + x - 8), 4 * (v * w + x + 9))
      return read(data, w, h, now, ...rest)
    }
    return play((t) => ({ ...drop()(t), state }), 44, 4200, trial)
  }
  assert.ok(glare(SOLVED, centers))
  for (const tone of [0, 255])
    for (const state of [turn(SOLVED, 'D'), SOLVED]) assert.equal(glare(state, row, tone), null)
  assert.equal(play(drop(), 44, 4200, trackedTrial(null)), null)
  // Only one side can be read from straight in front.
  assert.equal(
    play((t) => ({ ...drop()(t), ...(t > CONTACT && { yaw: 0, pitch: 12 }) })),
    null,
  )
})

test('a pending drop asks for clear hands', () => {
  const { frame, pickup } = trackedTrial()
  pickup()
  let hint
  for (let t = 780; t <= 1800; t += 44) {
    const { hands, ...cube } = drop()(t)
    hint = frame(t, cube, hands).hint
  }
  assert.match(hint, /both hands clear/i)
  assert.doesNotMatch(hint, /set the cube down/i)
})

test('the session gives every timer the scanned palette', () => {
  const session = new Solve({ state: SOLVED, colors: [...DEFAULT].reverse() }, () => {})
  assert.equal(session.timer.classify(DEFAULT[0]), 5)
  const { timer } = session
  session.handStats = {}
  session.handFailure()
  assert.notEqual(session.timer, timer)
  assert.equal(session.timer.classify(DEFAULT[0]), 5)
})
