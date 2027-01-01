import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SOLVED } from '../src/cube.js'
import { DeskTimer } from '../src/offline/timing.js'
import { DEFAULT } from '../src/vision/colors.js'
import { acquire } from '../src/tracking/acquire.js'
import { detectedFrame } from './fixtures/frame.js'
import { height, landmarks, mixed, scene, width } from './fixtures/desk-scene.js'

function attempt(size = 88, defaults = {}) {
  const timer = new DeskTimer()
  function frame(now, options = {}, matched = true) {
    const { data, anchor } = scene(size, now, { ...defaults, ...options })
    return timer.read(data, width, height, now, matched ? anchor : null)
  }
  function ready(from = 0) {
    for (let t = 0; t <= 150; t += 50) frame(from + t)
    assert.equal(timer.phase, 'record')
    timer.arm(from + 170)
    for (let t = 200; t <= 500; t += 50) frame(from + t)
    assert.equal(timer.phase, 'ready')
  }
  // The cube stays up for a while before 760, where the finish cases go on.
  function pickup() {
    ready(-600)
    frame(-60, { dy: 0.56, dx: 1.87 })
    frame(-30, { dy: 0.38, dx: 1.6 })
    for (let t = 0; t < 760; t += 40) frame(t, { dx: 1.14, dy: -0.55, y: -0.55 }, false)
    assert.equal(timer.started, -60)
    assert.ok(timer.picked)
  }
  return { frame, timer, ready, pickup }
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
  const { ready, frame, timer } = attempt()
  ready()
  assert.equal(frame(580, {}, false).phase, 'ready')
  assert.equal(frame(620, { dy: 0.55 }, false).phase, 'ready')
  assert.equal(frame(700, { dy: 0.39, dx: 1.14 }, false).phase, 'ready')
  for (let t = 740; t <= 1280; t += 40) frame(t, { dx: 1.14, dy: -0.55, y: -0.55 }, false)
  assert.equal(timer.started, 620)
  const stale = attempt()
  stale.ready()
  for (let t = 540; t < 800; t += 40) stale.frame(t, {}, false)
  assert.equal(stale.timer.phase, 'prepare')
})

test('no pickup, a hover, hidden release or a sustained grip cannot finish a solve', () => {
  const { frame, ready, timer } = attempt()
  ready()
  timer.start(540)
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
  assert.equal(timer.started, -60)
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

function trackedTrial() {
  const timer = new DeskTimer()
  const frame = (t, options = {}, hands = landmarks(options)) => {
    const { data, anchor } = scene(88, t, { ...options, tone: [38, 42, 44] })
    return timer.read(data, width, height, t, anchor, hands)
  }
  function ready(options = {}, from = 0) {
    for (let t = from; t <= from + 500; t += 50) {
      const event = frame(t, options)
      if (event.phase === 'record') timer.arm(t + 20)
    }
    assert.equal(timer.phase, 'ready')
  }
  function raise(from, to) {
    for (let t = from; t <= to; t += 40) frame(t, { dx: 1.14, dy: -0.55, y: -0.55 })
  }
  function pickup() {
    ready({}, -600)
    frame(-60, { dy: 0.56 })
    frame(-20, { dy: 0.4, dx: 1.14 })
    raise(20, 740)
    assert.equal(timer.started, -60)
    assert.ok(timer.picked)
  }
  return { timer, frame, ready, raise, pickup }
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
  for (let t = 580; t <= 1300; t += 40) trial.frame(t, { visible: t > 900, y: -0.55 }, [])
  assert.equal(trial.timer.phase, 'prepare')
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
  frame(780, {}, clippedWrists({ dy: 0.4, dx: 1.14 }))
  const up = { dx: 1.14, dy: -0.55, y: -0.55 }
  for (let t = 820; t <= 1340; t += 40) frame(t, up, clippedWrists(up))
  assert.equal(timer.started, 740)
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

test('a brief stationary dropout holds Ready but a longer one ends it', () => {
  const { ready, frame, timer } = trackedTrial()
  ready()
  assert.equal(frame(540, {}, []).phase, 'ready')
  assert.equal(frame(580, { visible: false }).phase, 'ready')
  assert.equal(frame(620).phase, 'ready')
  assert.equal(timer.stats.heldReady, 2)
  assert.equal(timer.stats.readyEntries, 1)
  assert.equal(timer.stats.readyLosses, 0)
  assert.equal(timer.started, undefined)

  const lost = trackedTrial()
  lost.ready()
  for (let t = 540; t <= 660; t += 40) lost.frame(t, {}, [])
  assert.equal(lost.timer.phase, 'prepare')
  assert.equal(lost.timer.stats.handMisses, 4)
})

test('a stable hand adjustment retains Ready without backdating the next lift', () => {
  const { ready, frame, raise, timer } = trackedTrial()
  ready()
  for (let t = 540; t <= 900; t += 40) assert.equal(frame(t, { dy: 0.48, dx: 1.88 }).phase, 'ready')
  assert.equal(frame(940, { dy: 0.36, dx: 1.72 }).phase, 'ready')
  frame(980, { dy: 0.26, dx: 1.14 })
  raise(1020, 1540)
  assert.equal(timer.started, 940)
})

test('the top of a raised cube can leave the picture only after a measured two-handed pickup', () => {
  for (const mode of ['partial', 'no grip', 'missing', 'no contact', 'stale', 'not clipped']) {
    const { timer, frame, ready } = trackedTrial()
    ready()
    timer.start(540)
    frame(580, { dy: 0.4, dx: 1.14 })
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
  assert.equal(timer.started, -60)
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
