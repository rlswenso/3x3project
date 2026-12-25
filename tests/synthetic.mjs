// Observer-side integration stress test. All photos are synthetic and ephemeral.
// No action tokens or fixture state labels are sent to the recognizer.
import { trials, summarizeLog } from '../operator/score.mjs'
import { FACES, SOLVED, project, regrip, turn } from '../src/cube.js'
import { DEFAULT } from '../src/vision/colors.js'
import { Trial } from '../src/trial.js'
import { renderFree } from './fixtures/free-fixture.js'
import { detectedFrame } from './fixtures/frame.js'
import { surfaces } from '../src/tracking/surfaces.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'

// Vary position, distance and orientation continuously, independently
// of the ground truth action. Only measured pixels reach the tracker.
function frame(state, action, degrees, now) {
  const t = now / 800
  const data = renderFree(state, {
    action,
    degrees,
    x: 320 + 80 * Math.sin(t),
    y: 180 + 28 * Math.cos(1.2 * t),
    size: 120 + 14 * Math.sin(0.6 * t),
    yaw: 29 + 5 * Math.sin(t),
    pitch: 23 + 4 * Math.cos(t),
    roll: 9 * Math.sin(0.9 * t),
  })
  return detectedFrame(data)
}

for (const stride of [15, 30, 90]) {
  let exact = 0,
    wrong = 0,
    gaps = 0,
    emitted = 0,
    incomplete = 0
  for (const [id, { view, expected }] of trials) {
    let physical = SOLVED,
      pose = FACES,
      now = 0
    const start = acquire(frame(SOLVED, '', 0, 0), SOLVED, DEFAULT)
    const tracker = new Trial(
      SOLVED,
      start.pose,
      now,
      new FreeTracker(SOLVED, start.pose, DEFAULT, start.camera),
    )
    for (const [i, action] of view.split(' ').entries()) {
      const name = action[0],
        suffix = action.slice(1)
      const angle = suffix === '2' ? 180 : 90
      const prior = tracker.record.events.length
      const state = project(physical, pose)
      const frames = Array.from({ length: angle / stride }, (_, k) => (k + 1) * stride)
      for (const a of frames.concat(Array(5).fill(angle))) {
        now += 33
        if (tracker.gap) continue
        const obs = frame(state, name, suffix === "'" ? -a : a, now)
        // Only the last confirmed state and pose may guide the contour pass.
        const live = tracker.tracker
        if (!live.motion) obs.surface = surfaces(obs, live.classify, tracker.state, live.camera)
        tracker.observe(obs, now)
      }
      if (FACES.includes(name)) physical = turn(physical, pose[FACES.indexOf(name)] + suffix)
      else pose = regrip(pose, action)
      const tokens = tracker.record.events
        .slice(prior)
        .map((e) => e.move ?? e.rotation)
        .filter(Boolean)
      emitted += tokens.length
      wrong += tokens.filter((t, j) => j > 0 || t !== expected.split(' ')[i]).length
    }
    tracker.finish(now)
    const log = summarizeLog(tracker.record)
    if (!log.gaps && log.transcript === expected && tracker.state === physical && tracker.pose === pose)
      exact++
    else {
      incomplete++
      if (stride !== 90)
        console.log(
          'Synthetic loss',
          id,
          log.transcript,
          tracker.record.events.find((e) => e.type === 'gap'),
        )
    }
    gaps += log.gaps
  }
  console.log('SYNTHETIC ONLY', { degreesPerFrame: stride, exact, incomplete, emitted, wrong, gaps })
  if (wrong || (stride === 90 && emitted)) process.exitCode = 1
}
