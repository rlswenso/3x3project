import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, project } from '../src/cube.js'
import { stickers } from '../src/geometry.js'
import { pixel } from '../src/tracking/pose.js'
import { Preview } from '../src/tracking/preview.js'
import { surfaces } from '../src/tracking/surfaces.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'

const pose = 'LUFRDB'
const view = project(SOLVED, pose)
const classify = classifier(DEFAULT)
const desk = { yaw: -25, pitch: 27, size: 110, seam: 0.015 }

// Withhold grids to isolate the outline check, except in the Ready handoff test.
// The app asks canBridge before the normal surface pass on the new frame.
function image(options, detect = false) {
  const data = renderFree(view, { ...desk, ...options })
  return detect ? detectedFrame(data) : { width: 640, height: 360, data, faces: [] }
}

function prior(options, previous, detect) {
  const frame = image(options, detect)
  frame.surface = surfaces(frame, classify, SOLVED, previous)
  return frame
}

function stationary(options = {}, times = [33, 66]) {
  const fit = acquire(prior(options), SOLVED, DEFAULT)
  assert.equal(fit?.pose, pose)
  const tracker = new FreeTracker(SOLVED, pose, DEFAULT, fit.camera)
  for (const now of times) assert.equal(tracker.read(prior(options, tracker.camera), now), null)
  return tracker
}

test('a stationary three-sided desk view survives a short skip without sticker grids', () => {
  for (const [size, seam] of [
    [90, 0.01],
    [110, 0.015],
    [130, 0.02],
  ]) {
    const options = { size, seam }
    const tracker = stationary(options)
    const next = image(options)
    assert.equal(tracker.canBridge(next), true, tracker.bridgeReason)
    assert.equal(next.surface?.count, 3)
    assert.equal(tracker.read(next, 133), null)
    assert.equal(tracker.canonical, SOLVED)
    assert.equal(tracker.pose, pose)
  }
})

test('the first Ready handoff retains the measured corner across a skipped callback', () => {
  const preview = new Preview()
  const target = { state: SOLVED, pose: FACES, colors: DEFAULT }
  const options = { size: 90, seam: 0.015, noise: 5 }
  for (const now of [0, 33, 66, 99]) {
    const frame = prior({ ...options, seed: now }, preview.fit?.camera, true)
    preview.observe(frame, target, now, true)
  }
  assert.equal(preview.ready, true)
  assert.equal(target.pose, pose)
  const tracker = new FreeTracker(SOLVED, target.pose, DEFAULT, preview.fit.camera)
  assert.equal(tracker.inheritQuiet(preview.tracker, 100), true)
  const next = image({ ...options, seed: 166 }, true)
  assert.equal(tracker.canBridge(next), true, tracker.bridgeReason)
  assert.equal(tracker.read(next, 166), null)
})

test('one observation, stale observations and a stationary two-face silhouette are insufficient', () => {
  for (const times of [[33], [33, 133]]) assert.equal(stationary({}, times).canBridge(image()), false)
  const twoFaces = { pitch: 0 }
  assert.equal(stationary(twoFaces).canBridge(image(twoFaces)), false)
})

test('a layer beginning to turn or reaching a different endpoint cannot bridge the skip', () => {
  const tracker = stationary()
  assert.equal(tracker.canBridge(image()), true)
  for (const face of FACES) {
    // The renderer sees a rotated state, so its action is view-relative.
    const action = FACES[pose.indexOf(face)]
    for (const degrees of [5, -5, 15, -15, 90, -90, 180]) {
      assert.equal(tracker.canBridge(image({ action, degrees })), false, face + ' ' + degrees)
    }
  }
})

test('outlines alone, a missing side, changed pose or a covered strip cannot bridge the skip', () => {
  const tracker = stationary()
  const smooth = image({ seam: 0 })
  assert.equal(tracker.canBridge(smooth), false)
  assert.equal(smooth.surface?.count, 3)
  for (const options of [{ pitch: 0 }, { yaw: 0, pitch: 0 }, { roll: 5 }, { x: 329 }, { size: 120 }])
    assert.equal(tracker.canBridge(image(options)), false, JSON.stringify(options))

  const covered = image()
  for (const index of [18, 19, 20]) {
    const [x, y] = pixel(tracker.camera, stickers[index].center).map(Math.round)
    for (let j = -10; j <= 10; j++)
      for (let i = -10; i <= 10; i++)
        if (i * i + j * j <= 100) covered.data.set([50, 50, 50], 4 * (x + i + (y + j) * covered.width))
  }
  assert.equal(tracker.canBridge(covered), false)
  assert.equal(covered.surface?.count, 3)
  const blank = image()
  blank.data.fill(0)
  assert.equal(tracker.canBridge(blank), false)
})
