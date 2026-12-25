// Synthetic sensitivity check. Only the fixture receives the face order,
// state or palette. Every sample goes through the normal full-frame detector.
import { Scanner } from '../src/scan/scanner.js'
import { SOLVED, turn } from '../src/cube.js'
import { degrade } from './fixtures/degrade.js'
import { detect } from '../src/vision/detect.js'

const palettes = {
  muted: [
    [205, 202, 195],
    [144, 38, 44],
    [18, 132, 72],
    [210, 206, 77],
    [237, 97, 57],
    [7, 86, 152],
  ],
  vivid: [
    [235, 233, 231],
    [193, 24, 13],
    [30, 177, 96],
    [229, 217, 34],
    [248, 119, 18],
    [16, 96, 216],
  ],
  teal: [
    [221, 221, 220],
    [205, 35, 46],
    [18, 148, 131],
    [222, 218, 55],
    [236, 112, 33],
    [25, 120, 162],
  ],
}
const illuminants = {
  neutral: [1, 1, 1],
  warm: [1.07, 0.96, 0.81],
  cool: [0.83, 0.94, 1.05],
}
const scrambles = ["R F' D L U R2 F B' D", "R' B L2 F R' U2 B F R U2 D' L", "U' F2 B R2 L' U R D2 L2 F"]
const views = [
  [-90, 0],
  [0, 0],
  [90, 0],
  [180, 0],
  [0, 90],
  [0, -90],
]
function trial(state, palette, size, seam, phase) {
  const scanner = new Scanner()
  let i = 0
  for (let step = 0; step < 8; step++) {
    const [yaw, pitch] = views[(step + phase) % views.length]
    for (let k = 0; k < 9; k++, i++) {
      const x = 282 + Math.sin(i / 23) * 111,
        y = 190 + Math.cos(i / 16) * 50
      const data = degrade(state, {
        palette,
        size,
        x,
        y,
        yaw: yaw + Math.sin(i / 3) * 9,
        pitch: pitch + Math.cos(i / 4) * 8,
        roll: 23 + 2 * i,
        seed: 30 + i,
        noise: 5,
        blur: 2,
        seam,
        shadow: seam < 0.03 ? 0.56 : 0.9,
      })
      const result = scanner.read(detect(data, 640, 360), i * 33.33, data)
      if (result) return result.state === state ? 'exact' : 'wrong'
    }
  }
  return (
    'incomplete (' + Object.keys(scanner.faces).join('') + ', ' + (scanner.repair || scanner.message) + ')'
  )
}

let exact = 0,
  wrong = 0,
  total = 0
for (const size of [65, 100, 135]) {
  for (const [type, colors] of Object.entries(palettes)) {
    for (const [light, gain] of Object.entries(illuminants)) {
      const palette = colors.map((row) => row.map((channel, i) => Math.round(channel * gain[i])))
      const phase = total % 3
      const state = scrambles[phase].split(' ').reduce(turn, SOLVED)
      const status = trial(state, palette, size, total % 2 ? 0.019 : 0.065, phase)
      console.log(size, type, light, status)
      exact += +(status === 'exact')
      wrong += +(status === 'wrong')
      total++
    }
  }
}
console.log({ total, exact, wrong, incomplete: total - exact - wrong })
if (wrong) process.exitCode = 1
