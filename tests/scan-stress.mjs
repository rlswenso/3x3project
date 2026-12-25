// Holdout conditions. Keep the random source, execution and reference
// states here, outside the browser. A timeout counts as incomplete.
import { ScanScore } from './fixtures/scan-score.js'
import { SOLVED, FACES, turn } from '../src/cube.js'
import { detect } from '../src/vision/detect.js'
import { Scanner } from '../src/scan/scanner.js'
import { degrade } from './fixtures/degrade.js'

const score = new ScanScore()

const initialSeed = Number(process.env.SCAN_SEED || 61819)
let seed
console.log('seed', initialSeed)
function rand(n = 1) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return (seed / 4294967296) * n
}

const centers = [
  [223, 221, 215],
  [172, 28, 34],
  [22, 157, 92],
  [213, 202, 56],
  [238, 100, 35],
  [17, 92, 183],
]
const views = [
  [0, 90],
  [90, 0],
  [0, 0],
  [0, -90],
  [-90, 0],
  [180, 0],
]
function run() {
  let state = SOLVED
  for (let i = 0; i < 30; i++)
    state = turn(state, FACES[Math.floor(rand(6))] + ['', "'", '2'][Math.floor(rand(3))])
  const size = Math.round(60 + rand(70))
  const seam = 0.013 + rand(0.055)
  const hue = rand(0.32) - 0.16
  const gains = [1 + hue, 0.98, 1 - hue]
  const palette = centers.map((rgb) =>
    rgb.map((v, c) => Math.max(0, Math.round((v + rand(28) - 14) * gains[c]))),
  )
  const noise = 3 + rand(6)
  const blur = 1 + Math.floor(rand(3))
  const scanner = new Scanner()
  const order = [0, 1, 2, 3, 4, 5]
  for (let i = 5; i > 0; i--) {
    const j = Math.floor(rand(i + 1))
    ;[order[j], order[i]] = [order[i], order[j]]
  }
  const start = rand(360)
  let i = 0
  for (const face of order.concat(order.slice().reverse())) {
    const [yaw, pitch] = views[face]
    const x = 170 + rand(290),
      y = 115 + rand(120)
    for (let t = 0; t < 8; t++, i++) {
      const data = degrade(state, {
        yaw: yaw + 16 * Math.sin(i / 5),
        pitch: pitch + 13 * Math.cos(i / 9),
        roll: start + 1.7 * i,
        size,
        x: x + t,
        y: y + t / 2,
        seam,
        noise,
        blur,
        palette,
        seed,
      })
      // White reflection and a moving hand-colored partial cover.
      const r = size * 0.105
      const u = x + Math.cos(i / 7) * size * 0.41,
        v = y + Math.sin(i / 9) * size * 0.26
      for (let j = -Math.floor(r); j <= r; j++)
        for (let k = -Math.floor(r); k <= r; k++) {
          if (j * j + k * k > r * r) continue
          data.set([255, 255, 255], 4 * (640 * Math.round(v + j) + Math.round(u + k)))
          data.set(
            [176, 128, 94],
            4 * (640 * Math.round(y + size * 0.4 + j) + Math.round(x + size * 0.22 + k)),
          )
        }
      const result = scanner.read(detect(data, 640, 360), (i * 1000) / 30, data)
      if (result) {
        const status = score.record(scanner, state, (i * 1000) / 30)
        return status === 'exact' ? (i < 48 ? 'first' : 'second') : status
      }
    }
  }
  console.log('incomplete', {
    size,
    seam: seam.toFixed(3),
    cast: hue.toFixed(2),
    blur,
    faces: Object.keys(scanner.faces).join(''),
    reason: scanner.message,
    stats: scanner.stats,
  })
  return score.record(scanner, state, ((i - 1) * 1000) / 30)
}
const results = { first: 0, second: 0, incomplete: 0, wrong: 0 }
// An early acceptance cannot change the next test case.
for (let trial = 0; trial < 24; trial++) {
  seed = (initialSeed + Math.imul(trial, 0x9e3779b9)) >>> 0
  results[run()]++
}
console.log(results)
score.report()
