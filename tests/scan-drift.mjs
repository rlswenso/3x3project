// Change the camera channel gains between visits. Show the white center
// last, after the strongest warm cast has subsided. No retries or manual input.
import { reference } from '../operator/scan.mjs'
import { Scanner } from '../src/scan/scanner.js'
import { detect } from '../src/vision/detect.js'
import { renderFree } from './fixtures/free-fixture.js'
import { ScanScore } from './fixtures/scan-score.js'

const seed = Number(process.env.SCAN_SEED || 693817)
const score = new ScanScore()
const views = [
  [-90, 0],
  [180, 0],
  [90, 0],
  [0, 0],
  [0, -90],
  [0, 90],
]
const plastic = [
  [230, 230, 230],
  [201, 21, 24],
  [16, 176, 66],
  [236, 224, 19],
  [242, 106, 13],
  [19, 91, 185],
]
const casts = [
  [0.945, 0.79],
  [0.97, 0.87],
  [0.995, 0.95],
]

for (let trial = 0; trial < 24; trial++) {
  let value = seed + Math.imul(trial, 0x9e3779b9)
  const rand = (n) => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296) * n
  const moves = Array.from(
    { length: 24 },
    () => 'URFDLB'[Math.floor(rand(6))] + ['', "'", '2'][Math.floor(rand(3))],
  )
  const state = reference(moves.join(' '))
  const scanner = new Scanner()
  const size = Math.round(72 + rand(80))
  const noise = 2 + rand(5)
  let now
  for (const [visit, [yaw, pitch]] of views.entries()) {
    const [g, b] = casts[Math.floor(visit / 2)]
    const exposure = 0.87 + rand(0.17)
    const gains = [1, g + rand(0.03) - 0.015, b + rand(0.05) - 0.025]
    const palette = plastic.map((rgb) => rgb.map((v, j) => Math.round(v * exposure * gains[j])))
    const roll = rand(360),
      x = 180 + rand(280)
    for (let frame = 0; frame < 6 && !scanner.result; frame++) {
      const data = renderFree(state, {
        size,
        noise,
        palette,
        seed: value + frame,
        yaw: yaw + frame,
        pitch: pitch - frame,
        roll: roll + frame * 2,
        x: x + frame,
        y: 180 + frame,
      })
      now = 450 * visit + 40 * frame
      scanner.read(detect(data, 640, 360), now, data)
    }
  }
  const status = score.record(scanner, state, now)
  if (status !== 'exact') console.log({ trial, size, status, reason: scanner.message })
}
console.log({ seed })
score.report()
