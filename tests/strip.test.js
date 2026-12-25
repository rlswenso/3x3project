// A side-on camera can resolve one complete moving strip even when the
// uniform face above it stops producing separate sticker detections.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SOLVED, project, turn } from '../src/cube.js'
import { Trial } from '../src/trial.js'
import { classifier, DEFAULT } from '../src/vision/colors.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'

const classify = classifier(DEFAULT)
const view = 'LUFRDB'
const scene = project(SOLVED, view)
const camera = { x: 333, y: 242, yaw: -23, pitch: 27, size: 91, seam: 0.027 }

function observe(degrees) {
  return detectedFrame(renderFree(scene, { ...camera, action: 'U', degrees }))
}

function run(angle, step, corners) {
  const initial = acquire(observe(0), SOLVED, DEFAULT)
  assert.equal(initial.pose, view)
  const trial = new Trial(SOLVED, view, 0, new FreeTracker(SOLVED, view, DEFAULT, initial.camera), 'scan')
  let t = 0
  for (let degrees = step; degrees < Math.abs(angle); degrees += step) {
    trial.observe(observe(Math.sign(angle) * degrees), (t += 33))
  }
  const frame = observe(angle)
  const front = frame.faces.find((face) => classify(face.rgb[4]) === 2)
  const ends = front.points.filter((_, i) => i % 2 === 0 && classify(front.rgb[i]) !== 2)
  assert.equal(ends.length, 2)
  frame.faces = [front]
  // The solver's test case exposes both ends of a new row. Only these
  // detections remain available to the independent alignment check.
  frame.faces.blobs = ends.slice(0, corners)
  for (let k = 0; k < 7; k++) trial.observe(frame, (t += 33))
  trial.finish(t + 10)
  return trial
}

test('a measured strip in a single grid confirms the center-relative direction after two witnesses', () => {
  for (const [degrees, expected] of [
    [-90, "L'"],
    [90, 'L'],
    [180, 'L2'],
  ]) {
    const trial = run(degrees, 30, 2)
    assert.deepEqual(
      trial.record.events.map((e) => e.move ?? e.type),
      ['pose', expected, 'finish'],
    )
    assert.equal(trial.state, turn(SOLVED, expected))
  }
})

test('one corner or an unseen arc cannot confirm the same endpoint', () => {
  for (const [step, corners] of [
    [30, 1],
    [90, 2],
  ]) {
    const trial = run(-90, step, corners)
    assert.deepEqual(
      trial.record.events.map((e) => e.type),
      ['pose', 'gap', 'finish'],
    )
    assert.equal(trial.state, SOLVED)
  }
})
