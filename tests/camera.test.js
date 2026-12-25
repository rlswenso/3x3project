// Simulated browser interfaces and monotonic clock. No device or camera access.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Camera } from '../src/camera.js'
import { FreeTracker, acquire } from '../src/tracking/tracker.js'
import { Preview } from '../src/tracking/preview.js'
import { pixel } from '../src/tracking/pose.js'
import { stickers } from '../src/geometry.js'
import { Trial } from '../src/trial.js'
import { detectedFrame } from './fixtures/frame.js'
import { DEFAULT } from '../src/vision/colors.js'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { renderFree } from './fixtures/free-fixture.js'

function stream(count = 1) {
  const tracks = Array.from({ length: count }, () =>
    Object.assign(new EventTarget(), {
      readyState: 'live',
      muted: false,
      stops: 0,
      stop() {
        this.readyState = 'ended'
        this.stops++
      },
    }),
  )
  return Object.assign(new EventTarget(), {
    tracks,
    getTracks: () => tracks,
    getVideoTracks: () => tracks,
  })
}

function setup(verifySingleSkip = false) {
  const device = stream(2)
  const callbacks = new Map()
  const timers = new Map()
  const status = []
  const log = []
  const constraints = []
  let id = 0
  const host = Object.assign(new EventTarget(), {
    now: 0,
    performance: { now: () => host.now },
    document: Object.assign(new EventTarget(), { hidden: false }),
    navigator: {
      mediaDevices: {
        getUserMedia: async (opts) => {
          constraints.push(opts)
          return device
        },
      },
    },
    setInterval(fn) {
      timers.set(++id, fn)
      return id
    },
    clearInterval: (i) => timers.delete(i),
    requestAnimationFrame(fn) {
      callbacks.set(++id, fn)
      return id
    },
    cancelAnimationFrame: (i) => callbacks.delete(i),
  })
  const video = Object.assign(new EventTarget(), {
    srcObject: null,
    readyState: 4,
    currentTime: 0,
    requestVideoFrameCallback: host.requestAnimationFrame,
    cancelVideoFrameCallback: host.cancelAnimationFrame,
    async play() {
      this.playing = true
    },
    pause() {
      this.playing = false
    },
  })
  const camera = new Camera(
    video,
    {
      verifySingleSkip,
      onStatus: (state, message) => status.push([state, message]),
      onLoss: (reason) => log.push(reason),
      onFrame(element, now, meta) {
        assert.equal(element, video)
        assert.equal(now, host.now)
        log.push(meta)
        host.now += 3
      },
    },
    host,
  )
  function frame(now, presentedFrames, more = {}) {
    host.now = now
    const [key, callback] = callbacks.entries().next().value
    callbacks.delete(key)
    callback(now, { mediaTime: now / 1000, presentationTime: now - 2, presentedFrames, ...more })
  }
  return { camera, host, video, device, callbacks, timers, frame, status, log, constraints }
}

test('open once, request video only, process synchronously, release all tracks, reopen', async () => {
  const { camera, video, device, host, frame, callbacks, timers, constraints, status } = setup()
  assert.equal(camera.status, 'closed')
  assert.equal(camera.stats().p95Ms, null)
  const pending = camera.open()
  assert.equal(camera.status, 'opening')
  assert.equal(camera.open(), pending)
  assert.equal(await pending, true)
  assert.equal(constraints.length, 1)
  assert.equal(constraints[0].audio, false)
  assert.equal(constraints[0].video.facingMode.ideal, 'user')
  assert.deepEqual(constraints[0].video.resizeMode, { ideal: 'none' })
  assert.equal(constraints[0].video.height, undefined)
  assert.equal(video.srcObject, device)
  assert.equal(video.playing, true)
  frame(40, 45)
  frame(80, 46)
  host.now = 100
  assert.deepEqual(camera.stats(), {
    durationMs: 100,
    method: 'video-frame',
    latencyOrigin: 'presentation',
    delivered: 2,
    callbacks: 2,
    processed: 2,
    skipped: 0,
    bridgedSkips: 0,
    lastSkipReason: null,
    stalls: 0,
    within150: 2,
    p95Ms: 5,
    deliveredFps: 20,
    callbackFps: 20,
    processedFps: 20,
    recentProcessedFps: 2,
    poseFps: 0,
    pairedPoseFps: 0,
    poseAgeMs: null,
  })
  const oldFrame = callbacks.values().next().value
  camera.close()
  camera.close()
  assert.equal(video.srcObject, null)
  assert.equal(video.playing, false)
  assert.equal(callbacks.size + timers.size, 0)
  for (const track of device.tracks) assert.equal(track.stops, 1)
  const next = stream()
  host.navigator.mediaDevices.getUserMedia = async () => next
  assert.equal(await camera.open(), true)
  device.dispatchEvent(new Event('inactive'))
  oldFrame(110, {})
  assert.equal(camera.stats().processed, 2)
  assert.equal(callbacks.size, 1)
  assert.equal(video.srcObject, next)
  host.dispatchEvent(new Event('pagehide'))
  assert.equal(next.tracks[0].stops, 1)
  assert.deepEqual(
    status.map((s) => s[0]),
    ['opening', 'live', 'closed', 'opening', 'live', 'closed'],
  )
})

test('late permission grant after pagehide cannot replace a new camera session', async () => {
  const { camera, host, video } = setup()
  const late = stream(3)
  const active = stream()
  const grant = Promise.withResolvers()
  host.navigator.mediaDevices.getUserMedia = () => grant.promise
  const first = camera.open()
  host.dispatchEvent(new Event('pagehide'))
  host.navigator.mediaDevices.getUserMedia = async () => active
  await camera.open()
  grant.resolve(late)
  assert.equal(await first, false)
  for (const track of late.tracks) assert.equal(track.stops, 1)
  assert.equal(video.srcObject, active)
  assert.equal(camera.status, 'live')
  camera.close()
})

test('closing while play() is pending does not leak or revive a stream', async () => {
  const { camera, device, video, callbacks } = setup()
  const play = Promise.withResolvers()
  video.play = () => play.promise
  const first = camera.open()
  await Promise.resolve()
  assert.equal(video.srcObject, device)
  camera.close()
  play.resolve()
  assert.equal(await first, false)
  for (const track of device.tracks) assert.equal(track.stops, 1)
  assert.equal(video.srcObject, null)
  assert.equal(callbacks.size, 0)
})

test('unavailable API, permission denial, playback rejection and retry', async () => {
  const { camera, host, device, video, status } = setup()
  delete host.navigator.mediaDevices
  assert.equal(await camera.open(), false)
  assert.match(status.at(-1)[1], /localhost/)
  camera.close()
  host.navigator.mediaDevices = {
    getUserMedia: async () => {
      throw new DOMException('denied', 'NotAllowedError')
    },
  }
  assert.equal(await camera.open(), false)
  assert.equal(camera.status, 'error')
  assert.match(status.at(-1)[1], /blocked/)
  host.navigator.mediaDevices.getUserMedia = async () => device
  video.play = async () => {
    throw new DOMException('unavailable', 'AbortError')
  }
  assert.equal(await camera.open(), false)
  for (const track of device.tracks) assert.equal(track.stops, 1)
  assert.equal(video.srcObject, null)
  host.navigator.mediaDevices.getUserMedia = async () => stream()
  video.play = async () => {}
  assert.equal(await camera.open(), true)
  camera.close()
})

test('mute, visibility loss, disconnect and inactivation release or withhold as appropriate', async () => {
  const { camera, host, device, frame, log, callbacks } = setup()
  await camera.open()
  const track = device.tracks[0]
  track.muted = true
  track.dispatchEvent(new Event('mute'))
  frame(30, 1)
  track.muted = false
  host.document.hidden = true
  host.document.dispatchEvent(new Event('visibilitychange'))
  frame(60, 2)
  host.document.hidden = false
  frame(90, 3)
  assert.equal(camera.stats().skipped, 2)
  assert.equal(camera.stats().processed, 1)
  track.dispatchEvent(new Event('ended'))
  device.dispatchEvent(new Event('inactive'))
  assert.equal(camera.status, 'error')
  assert.equal(callbacks.size, 0)
  assert.deepEqual(
    log.filter((v) => typeof v === 'string'),
    ['Camera muted', 'Tab hidden', 'Camera disconnected'],
  )
  for (const track of device.tracks) assert.equal(track.stops, 1)
  const replacement = stream()
  host.navigator.mediaDevices.getUserMedia = async () => replacement
  await camera.open()
  replacement.dispatchEvent(new Event('inactive'))
  assert.equal(camera.status, 'error')
  assert.equal(replacement.tracks[0].stops, 1)
})

test('already ended tracks and a video element error both allow a fresh attempt', async () => {
  const { camera, host, video, device } = setup()
  device.tracks[0].readyState = 'ended'
  assert.equal(await camera.open(), false)
  assert.equal(camera.status, 'error')
  assert.equal(device.tracks[1].stops, 1)
  const replacement = stream()
  host.navigator.mediaDevices.getUserMedia = async () => replacement
  await camera.open()
  video.dispatchEvent(new Event('error'))
  assert.equal(replacement.tracks[0].stops, 1)
  assert.equal(camera.status, 'error')
  host.navigator.mediaDevices.getUserMedia = async () => stream()
  assert.equal(await camera.open(), true)
  camera.close()
})

test('missing frames trigger loss before next processing, timeout and media jump counted once each', async () => {
  const { camera, host, frame, timers, log } = setup()
  await camera.open()
  frame(32, 4)
  frame(64, 7)
  assert.match(log[1], /Missed 2/)
  assert.equal(log[2].missed, 2)
  assert.equal(log[2].gapMs, 32)
  host.now = 240
  for (const run of timers.values()) {
    run()
    run()
  }
  assert.match(log[3], /interval/)
  frame(280, 8)
  assert.equal(log[4].presentedFrames, 8)
  frame(320, 9, { mediaTime: 0.6 })
  assert.match(log[5], /interval/)
  assert.equal(camera.stats().stalls, 2)
  assert.equal(camera.stats().skipped, 2)
  assert.equal(camera.stats().delivered, 6)
  camera.close()
})

test('drop diagnostic explicitly withholds processing while counting delivered frames', async () => {
  const { camera, host, frame, log } = setup()
  assert.equal(camera.simulateDrop(), false)
  await camera.open()
  frame(30, 1)
  camera.resetStats()
  assert.equal(camera.simulateDrop(70), true)
  frame(60, 2)
  frame(90, 3)
  frame(120, 4)
  assert.match(log[1], /Test drop/)
  assert.equal(log[2].presentedFrames, 4)
  assert.equal(host.now, 123)
  assert.equal(camera.stats().durationMs, 90)
  assert.equal(camera.stats().delivered, 3)
  assert.equal(camera.stats().processed, 1)
  assert.equal(camera.stats().skipped, 2)
  camera.close()
})

test('p95 nearest rank and 150 ms boundary use synchronous processing completion', async () => {
  const { camera, host, frame } = setup()
  await camera.open()
  host.now = 1000
  camera.resetStats()
  for (let i = 1; i <= 20; i++) {
    const now = 1000 + i * 30
    frame(now, i, { presentationTime: now - (i === 20 ? 147.01 : 147) })
  }
  assert.equal(camera.stats().p95Ms, 150)
  assert.equal(camera.stats().within150, 19)
  frame(1630, 21, { presentationTime: 1470 })
  assert.equal(camera.stats().p95Ms, 150.1)
  frame(1660, 22, { presentationTime: undefined })
  assert.equal(camera.stats().latencyOrigin, 'mixed')
  camera.close()
})

test('fallback ignores duplicate frames and identifies estimated cadence', async () => {
  const { camera, video, callbacks, frame, log } = setup()
  delete video.requestVideoFrameCallback
  await camera.open()
  video.readyState = 1
  frame(10)
  video.readyState = 4
  video.currentTime = 0.1
  frame(20)
  frame(40)
  assert.equal(log.length, 1)
  assert.equal(camera.stats().method, 'media-time')
  assert.equal(camera.stats().latencyOrigin, 'callback')
  assert.equal(camera.stats().p95Ms, 3)
  let count = 8
  video.getVideoPlaybackQuality = () => ({ totalVideoFrames: count, droppedVideoFrames: 1 })
  frame(60)
  frame(80)
  count += 2
  frame(100)
  assert.equal(camera.stats().method, 'playback-quality')
  assert.equal(camera.stats().processed, 3)
  assert.equal(camera.stats().skipped, 1)
  camera.close()
  assert.equal(callbacks.size, 0)
})

test('a recognizer exception signals loss and cleans up', async () => {
  const { camera, device, frame, log, callbacks } = setup()
  camera.onFrame = () => {
    throw new Error('test failure')
  }
  await camera.open()
  frame(30, 1)
  assert.equal(camera.status, 'error')
  assert.match(log[0], /processing failed/)
  assert.equal(camera.stats().skipped, 1)
  assert.equal(callbacks.size, 0)
  for (const track of device.tracks) assert.equal(track.stops, 1)
})

test('only one short isolated compositor skip is eligible and it stays in the counters', async () => {
  const { camera, frame, log } = setup(true)
  let checks = 0
  camera.onFrame = (_, now, meta) => {
    if (meta.checkContinuity) {
      checks++
      meta.checkContinuity(true)
    }
  }
  await camera.open()
  frame(33, 1)
  frame(66, 2)
  frame(133, 4)
  assert.equal(checks, 1)
  assert.deepEqual(log, [])
  assert.equal(camera.stats().bridgedSkips, 1)
  assert.match(camera.stats().lastSkipReason, /Stationary views.*67\.0 ms/)
  const { delivered, callbacks, processed, skipped } = camera.stats()
  assert.deepEqual([delivered, callbacks, processed, skipped], [4, 3, 3, 1])
  frame(200, 6) // two consecutive skips cannot be excused
  assert.match(camera.stats().lastSkipReason, /two uninterrupted callbacks/)
  frame(233, 7)
  frame(266, 8)
  frame(360, 10) // even without the 120 ms stall threshold
  assert.match(camera.stats().lastSkipReason, /Callback interval exceeded 85 ms.*94\.0 ms/)
  frame(393, 11)
  frame(426, 12)
  frame(492, 14, { mediaTime: 0.52 }) // overlong interval on the media clock
  assert.match(camera.stats().lastSkipReason, /Video interval exceeded 85 ms.*94\.0 ms/)
  frame(525, 15)
  frame(558, 16)
  frame(690, 18)
  assert.match(camera.stats().lastSkipReason, /Frame interval exceeded 120 ms/)
  assert.equal(checks, 1)
  assert.deepEqual(log.slice(0, 3), Array(3).fill('Missed 1 presented frame(s)'))
  assert.match(log[3], /interval/)
  assert.equal(camera.stats().stalls, 1)
  assert.equal(camera.stats().skipped, 5)
  assert.equal(camera.stats().bridgedSkips, 1)
  camera.resetStats()
  assert.equal(camera.stats().bridgedSkips, 0)
  assert.equal(camera.stats().lastSkipReason, null)
  camera.close()
})

test('a skip defaults to loss without synchronous affirmative evidence', async () => {
  for (const answer of [false, undefined, Promise.resolve(true), 'omitted']) {
    const { camera, frame, log } = setup(true)
    camera.onFrame = (_, now, meta) => {
      if (answer !== 'omitted') meta.checkContinuity?.(answer)
    }
    await camera.open()
    frame(30, 1)
    frame(63, 2)
    frame(130, 4)
    assert.deepEqual(log, ['Missed 1 presented frame(s)'])
    assert.equal(camera.stats().bridgedSkips, 0)
    assert.match(
      camera.stats().lastSkipReason,
      answer === 'omitted' ? /No synchronous stationary check/ : /No confirmed stationary views/,
    )
    camera.close()
  }
})

test('each skipped-frame loss reports the triggering reason even if later skips replace diagnostics', async () => {
  const { camera, frame } = setup(true)
  const reasons = []
  camera.onLoss = (reason, cause) => reasons.push([reason, cause])
  camera.onFrame = (_, now, meta) => meta.checkContinuity?.(false, 'Visible sticker colors changed')
  await camera.open()
  frame(33, 1)
  frame(66, 2)
  frame(133, 4)
  frame(200, 6)
  assert.deepEqual(reasons, [
    ['Missed 1 presented frame(s)', 'Visible sticker colors changed'],
    ['Missed 1 presented frame(s)', 'Fewer than two uninterrupted callbacks before the skip'],
  ])
  assert.match(camera.stats().lastSkipReason, /two uninterrupted callbacks/)
  camera.close()
})

test('actual detector and tracker permit stationary pixels but freeze before a changed image or motion', async () => {
  function image(opts = {}) {
    const data = renderFree(SOLVED, opts)
    return detectedFrame(data)
  }
  const still = image()
  const fit = acquire(still, SOLVED, DEFAULT)
  for (const [before, after, allowed] of [
    [still, image({ x: 321 }), true],
    [still, image({ action: 'R', degrees: 15 }), false],
    [image({ action: 'R', degrees: 30 }), still, false],
    [still, image({ action: 'B', degrees: 90 }), false],
    [still, image({ action: 'y', degrees: 12 }), false],
    [still, image({ yaw: 0, pitch: 0 }), false],
    [still, image({ x: 345 }), false],
    [still, image({ roll: 8 }), false],
  ]) {
    const { camera, frame, host } = setup(true)
    const tracker = new FreeTracker(SOLVED, fit.pose, DEFAULT, fit.camera)
    const trial = new Trial(SOLVED, fit.pose, 0, tracker)
    let current = still
    camera.onLoss = (reason) => trial.lose(reason, host.now)
    camera.onFrame = (_, now, meta) => {
      meta.checkContinuity?.(tracker.canBridge(current), tracker.bridgeReason)
      if (meta.missed) assert.equal(trial.gap, !allowed)
      trial.observe(current, now)
    }
    await camera.open()
    frame(33, 1)
    assert.equal(tracker.canBridge(still), false)
    frame(66, 2)
    current = before
    frame(99, 3)
    current = after
    frame(166, 5)
    assert.equal(trial.gap, !allowed)
    assert.equal(trial.state, SOLVED)
    assert.equal(trial.elapsed(300), 300)
    assert.equal(camera.stats().skipped, 1)
    assert.equal(camera.stats().bridgedSkips, +allowed)
    if (!allowed) assert.ok(camera.stats().lastSkipReason.startsWith(tracker.bridgeReason))
    if (before !== still) assert.equal(trial.record.events.at(-1).atMs, 99)
    camera.close()
  }
})

test('fresh pose cadence excludes held models, duplicate reports and late callbacks', async () => {
  const { camera, host, frame } = setup()
  let report
  camera.onFrame = (_, now, meta) => {
    report = meta.pose
    if (meta.presentedFrames === 1) {
      meta.pose('paired')
      meta.pose('paired')
    } else if (meta.presentedFrames === 2) meta.pose('partial')
    else if (meta.presentedFrames === 3) meta.pose('none')
    else if (meta.presentedFrames === 4) meta.pose('unknown')
    host.now = now + 3
  }
  function recent() {
    const { recentProcessedFps, poseFps, pairedPoseFps, poseAgeMs } = camera.stats()
    return [recentProcessedFps, poseFps, pairedPoseFps, poseAgeMs]
  }
  await camera.open()
  assert.deepEqual(recent(), [0, 0, 0, null])
  frame(40, 1)
  assert.deepEqual(recent(), [1, 1, 1, 5])
  frame(80, 2)
  frame(120, 3)
  frame(160, 4)
  frame(200, 5)
  report('paired') // outside the synchronous processing window
  assert.deepEqual(recent(), [5, 2, 1, 125])
  // The one-second window expires on wall time even if video stalls.
  host.now = 1043
  assert.deepEqual(recent(), [4, 1, 0, 965])
  host.now = 1083
  assert.deepEqual(recent(), [3, 0, 0, 1005])
  host.now = 1220
  assert.deepEqual(recent(), [0, 0, 0, 1142])
  assert.equal(camera.stats().processed, 5)
  camera.close()
})

test('pose age falls back to callback time, survives dropped frames and resets on a new trial or stream', async () => {
  const { camera, host, frame } = setup()
  camera.onFrame = (_, now, meta) => {
    meta.pose('partial')
    host.now = now + 4
  }
  await camera.open()
  frame(40, 1, { presentationTime: undefined })
  assert.equal(camera.stats().poseAgeMs, 4)
  camera.simulateDrop(100)
  frame(80, 2)
  assert.equal(camera.stats().poseAgeMs, 40)
  camera.resetStats()
  assert.equal(camera.stats().poseAgeMs, null)
  assert.equal(camera.stats().recentProcessedFps, 0)
  frame(160, 3)
  assert.equal(camera.stats().poseAgeMs, 6)
  camera.close()
  assert.equal(camera.stats().poseAgeMs, null)
  assert.equal(camera.stats().poseFps, 0)
  host.navigator.mediaDevices.getUserMedia = async () => stream()
  await camera.open()
  assert.equal(camera.stats().poseAgeMs, null)
  assert.equal(camera.stats().recentProcessedFps, 0)
  assert.equal(camera.stats().processed, 1)
  camera.close()
})

// Dark circular occluders are applied to synthetic pixels before detection.
// The expected state and sticker indices never enter the camera frame.
function masked(state, options, indices, radius) {
  const data = renderFree(state, options)
  const fit = acquire(detectedFrame(data), state, DEFAULT)
  for (const i of indices) {
    const [x, y] = pixel(fit.camera, stickers[i].center).map(Math.round)
    for (let j = -radius; j <= radius; j++)
      for (let k = -radius; k <= radius; k++)
        if (j * j + k * k <= radius ** 2) data.set([50, 50, 50], 4 * (x + k + (y + j) * 640))
  }
  return detectedFrame(data)
}

function stationary(state, options = {}) {
  const frame = detectedFrame(renderFree(state, options))
  const fit = acquire(frame, state, DEFAULT)
  const tracker = new FreeTracker(state, fit.pose, DEFAULT, fit.camera)
  tracker.read(frame, 33)
  tracker.read(frame, 66)
  assert.equal(tracker.canBridge(frame), true)
  return { tracker, frame }
}

test('one neutral occlusion can bracket a short miss while a hidden center or strip cannot', () => {
  const { tracker, frame } = stationary(SOLVED)
  const partial = masked(SOLVED, {}, [18], 16)
  assert.ok(partial.faces.some((f) => f.partial))
  assert.equal(tracker.canBridge(partial), true)
  assert.equal(tracker.read(partial, 99), null)
  assert.equal(tracker.canBridge(frame), true)
  assert.equal(tracker.canBridge(masked(SOLVED, {}, [22], 16)), false)
  assert.match(tracker.bridgeReason, /Center obscured/)
  assert.equal(tracker.canBridge(masked(SOLVED, {}, [18, 21, 24], 16)), false)
  assert.match(tracker.bridgeReason, /More than two stickers/)
})

test('a single hidden distinguishing facelet rejects a skip even if the other 17 match', () => {
  // Only R sticker 3 (index 11) differs between these two visible endpoints.
  const state = "B' R B' R' B' R'".split(' ').reduce(turn, SOLVED)
  const turned = turn(state, "B'")
  assert.deepEqual(
    [...state].flatMap((c, i) => (i >= 9 && i < 27 && c !== turned[i] ? [i] : [])),
    [11],
  )
  const options = { pitch: 0 }
  const { tracker, frame } = stationary(state, options)
  assert.equal(tracker.canBridge(masked(state, options, [17], 9)), true)
  for (const endpoint of [state, turned]) {
    assert.equal(tracker.canBridge(masked(endpoint, options, [11], 9)), false)
    assert.match(tracker.bridgeReason, /cannot rule out B'/)
  }
  tracker.read(masked(state, options, [11], 9), 99)
  assert.equal(tracker.canBridge(frame), false)
  assert.match(tracker.bridgeReason, /cannot rule out B'/)
  const gap = tracker.read(masked(state, options, [11], 9), 283)
  assert.equal(gap.type, 'gap')
  assert.equal(gap.at, 99)
  assert.match(gap.reason, /cannot rule out B'/)
})

test('uniform colors cannot conceal small layer motion or a changed endpoint across the skip', () => {
  const options = { pitch: 0 }
  const { tracker } = stationary(SOLVED, options)
  for (const action of FACES)
    for (const degrees of [5, 15, 90, -90, 180]) {
      const frame = detectedFrame(renderFree(SOLVED, { ...options, action, degrees }))
      assert.equal(tracker.canBridge(frame), false, action + ' ' + degrees)
    }
})

test('fresh trial inherits only compatible quiet observations and no action or history', () => {
  const { tracker: prior, frame } = stationary(SOLVED)
  const fresh = () => new FreeTracker(SOLVED, prior.pose, DEFAULT, prior.camera)
  assert.equal(fresh().inheritQuiet(prior, 152), false)
  assert.equal(fresh().inheritQuiet(prior, 65), false)
  assert.equal(
    new FreeTracker(SOLVED, prior.pose, DEFAULT, { ...prior.camera }).inheritQuiet(prior, 67),
    false,
  )
  assert.equal(
    new FreeTracker(SOLVED, prior.pose, [...DEFAULT], prior.camera).inheritQuiet(prior, 67),
    false,
  )
  assert.equal(
    new FreeTracker(turn(SOLVED, 'U'), prior.pose, DEFAULT, prior.camera).inheritQuiet(prior, 67),
    false,
  )
  const trial = new Trial(SOLVED, prior.pose, 67, fresh())
  assert.equal(trial.tracker.inheritQuiet(prior, 67), true)
  assert.equal(trial.tracker.canBridge(frame), true)
  assert.equal(trial.record.events.length, 1)
  trial.lose('Interrupted', 72)
  trial.recover(SOLVED, prior.pose, 80)
  assert.equal(trial.tracker.canBridge(frame), false)
  prior.read(detectedFrame(renderFree(SOLVED, { action: 'R', degrees: 30 })), 99)
  assert.equal(fresh().inheritQuiet(prior, 100), false)
})

test('first Ready preserves two-sided quiet evidence, never resumes a lost trial automatically', async () => {
  const still = detectedFrame(renderFree(SOLVED))
  const partial = masked(SOLVED, {}, [18], 16)
  const moved = detectedFrame(renderFree(SOLVED, { action: 'B', degrees: 90 }))
  for (const [next, expectedGap] of [
    [still, false],
    [partial, false],
    [moved, true],
  ]) {
    const { camera, host, frame } = setup(true)
    const practice = new Preview()
    const initial = { state: SOLVED, pose: FACES, colors: DEFAULT }
    let current = still,
      trial
    camera.onLoss = (reason) => trial.lose(reason, host.now)
    camera.onFrame = (_, now, meta) => {
      if (!trial) return practice.observe(current, initial, now, true)
      if (meta.checkContinuity) {
        const prior = trial.tracker
        meta.checkContinuity(prior.canBridge(current), prior.bridgeReason)
      }
      trial.observe(current, now)
    }
    await camera.open()
    frame(33, 1)
    frame(66, 2)
    frame(99, 3)
    assert.equal(practice.ready, false)
    frame(132, 4)
    assert.equal(practice.ready, true)
    camera.resetStats()
    const tracker = new FreeTracker(initial.state, initial.pose, DEFAULT, practice.fit.camera)
    trial = new Trial(initial.state, initial.pose, host.now, tracker)
    assert.equal(tracker.inheritQuiet(practice.tracker, host.now), true)
    current = next
    frame(199, 6)
    assert.equal(trial.gap, expectedGap)
    assert.equal(camera.stats().skipped, 1)
    assert.equal(camera.stats().bridgedSkips, +!expectedGap)
    assert.equal(trial.record.events.length, expectedGap ? 2 : 1)
    if (!expectedGap) trial.lose('Deliberate interruption', 200)
    current = still
    frame(232, 7)
    frame(265, 8)
    assert.equal(trial.gap, true)
    assert.deepEqual(
      trial.record.events.map((e) => e.type),
      ['pose', 'gap'],
    )
    trial.recover(SOLVED, initial.pose, 266)
    assert.equal(trial.gap, false)
    assert.deepEqual(
      trial.record.events.map((e) => e.type),
      ['pose', 'gap', 'recovery'],
    )
    assert.equal(tracker.canBridge(still), false)
    camera.close()
  }
})

test('a partial third face needs the same two complete grids and all 18 alternatives ruled out', async () => {
  const state = ['F', 'U', 'R2', 'L', 'B', "D'"].reduce(turn, SOLVED)
  const options = { yaw: -152, pitch: -22 }
  // Positions 6 and 9 on D are obscured in the synthetic camera image.
  const partial = masked(state, options, [32, 35], 10)
  const fit = acquire(partial, state, DEFAULT)
  const tracker = new FreeTracker(state, fit.pose, DEFAULT, fit.camera)
  const support = Object.fromEntries(
    partial.faces.map((f) => [FACES[tracker.classify(f.rgb[4])], f.observed.filter(Boolean).length]),
  )
  assert.deepEqual(support, { B: 9, L: 9, D: 7 })
  const { camera, frame, log } = setup(true)
  camera.onFrame = (_, now, meta) => {
    meta.checkContinuity?.(tracker.canBridge(partial), tracker.bridgeReason)
    assert.equal(tracker.read(partial, now), null)
  }
  await camera.open()
  for (let i = 1; i <= 30; i++) frame(33 * i, i)
  frame(33 * 32, 32)
  assert.deepEqual(log, [])
  assert.equal(camera.stats().bridgedSkips, 1)
  assert.equal(camera.stats().skipped, 1)
  camera.close()

  for (const mask of [[32, 35, 45], [32, 35, 36], [32, 35, 29], [36, 39], [45]])
    assert.equal(tracker.canBridge(masked(state, options, mask, 10)), false, String(mask))
  for (const face of FACES)
    for (const suffix of ['', "'", '2']) {
      const move = face + suffix
      const changed = masked(turn(state, move), options, [32, 35], 10)
      assert.equal(tracker.canBridge(changed), false, move)
    }

  const pair = stationary(SOLVED, { pitch: 0 })
  assert.equal(pair.tracker.canBridge(masked(SOLVED, { pitch: 0 }, [18, 21], 10)), false)
  assert.match(pair.tracker.bridgeReason, /two other complete faces/)
})

test('a joined center and neighbor need pixel boundaries on both and three visible sides', () => {
  const options = { yaw: -152, pitch: -22 }
  // Interrupt the B seam at its midpoint so the detector sees one connected
  // component while the remaining edge profiles still bound both colors.
  function joined(radius, opts = options) {
    const base = masked(SOLVED, opts, opts.pitch ? [32, 35] : [], 10)
    const { camera } = acquire(base, SOLVED, DEFAULT)
    const seam = stickers[49].center.map((u, i) => (u + stickers[48].center[i]) / 2)
    const [x, y] = pixel(camera, seam).map(Math.round)
    for (let i = -radius; i <= radius; i++)
      for (let j = -radius; j <= radius; j++)
        if (i * i + j * j <= radius ** 2) base.data.set(DEFAULT[5], 4 * (x + i + (y + j) * 640))
    return detectedFrame(base.data)
  }
  const frame = joined(4)
  const fit = acquire(frame, SOLVED, DEFAULT)
  const tracker = new FreeTracker(SOLVED, fit.pose, DEFAULT, fit.camera)
  const support = Object.fromEntries(
    frame.faces.map((f) => [
      FACES[tracker.classify(f.rgb[4])],
      [f.observed.filter(Boolean).length, f.bounded.filter(Boolean).length],
    ]),
  )
  assert.deepEqual(support, { B: [9, 2], L: [9, 0], D: [7, 0] })
  for (let i = 1; i <= 30; i++) assert.equal(tracker.read(frame, i * 33), null)
  assert.equal(tracker.canBridge(frame), true)
  assert.equal(tracker.quiet.offsets.size, 23)
  for (const i of [48, 49, 32, 35]) assert.equal(tracker.quiet.offsets.has(i), false)
  assert.equal(tracker.canBridge(joined(8)), false)
  const alternate = joined(4)
  const back = alternate.faces.find((f) => tracker.classify(f.rgb[4]) === 5)
  back.bounded[4] = false
  assert.equal(tracker.canBridge(alternate), false)
  const pairOpts = { ...options, pitch: 0 }
  const pair = stationary(SOLVED, pairOpts)
  assert.equal(pair.tracker.canBridge(joined(4, pairOpts)), false)
})
