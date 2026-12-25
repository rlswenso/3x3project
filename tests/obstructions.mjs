// Independent synthetic perturbations to isolated turns. No pixels leave
// memory. The tracker receives detected regions and the current frame only.
import { surfaces } from '../src/tracking/surfaces.js'
import { SOLVED, FACES, turn } from '../src/cube.js'
import { DEFAULT } from '../src/vision/colors.js'
import { detectedFrame } from './fixtures/frame.js'
import { renderFree } from './fixtures/free-fixture.js'
import { acquire, FreeTracker } from '../src/tracking/tracker.js'
const width = 640,
  height = 360
function image(state, action, degrees, i, cover, shine) {
  const x = 262 + i * 2,
    y = 180 + i
  const data = renderFree(state, {
    size: 120,
    pitch: 28,
    yaw: 35,
    roll: 12,
    x,
    y,
    seam: 0.024,
    noise: 4,
    focal: 515,
    action,
    degrees,
  })
  const original = data.slice()
  for (let v = y - 105; v < y + 110; v++)
    for (let u = x - 110; u < x + 110; u++) {
      const k = 4 * (width * v + u)
      const glare = (u - x + 44) ** 2 + (v - y + 27) ** 2 < shine ** 2
      const grip = (u - x + 47) ** 2 + (v - y - 61) ** 2 < cover ** 2
      for (let c = 0; c < 3; c++) {
        const p = k + c
        data[p] = grip
          ? [177, 126, 91][c]
          : glare
            ? 255
            : (2 * original[p] +
                original[p - 4] +
                original[p + 4] +
                original[p - 2560] +
                original[p + 2560]) /
              6
      }
    }
  return detectedFrame(data, width, height)
}

for (const [cover, shine] of [
  [24, 12],
  [12, 22],
  [24, 24],
]) {
  let correct = 0,
    wrong = 0,
    unconfirmed = 0
  const missed = []
  for (const state of [SOLVED, "R U' D F2 B L".split(' ').reduce(turn, SOLVED)]) {
    const fit = acquire(image(state, '', 0, 0, cover, shine), state, DEFAULT)
    for (const action of FACES)
      for (const angle of [90, -90, 180, -180]) {
        const expected = action + (angle === 90 ? '' : angle === -90 ? "'" : '2')
        let event
        if (fit) {
          const tracker = new FreeTracker(state, fit.pose, DEFAULT, fit.camera)
          for (let i = 0; !event && i <= Math.abs(angle) / 15 + 6; i++) {
            const a = Math.sign(angle) * Math.min(Math.abs(angle), i * 15)
            const obs = image(state, action, a, i, cover, shine)
            if (!tracker.motion)
              obs.surface = surfaces(obs, tracker.classify, tracker.canonical, tracker.camera)
            event = tracker.read(obs, i * 34)
          }
        }
        if (event?.move === expected) correct++
        else if (event && event.type !== 'gap') wrong++
        else {
          unconfirmed++
          missed.push(expected)
        }
      }
  }
  console.log('Synthetic obstructions only', { cover, shine, correct, wrong, unconfirmed, missed })
  if (wrong) process.exitCode = 1
}
