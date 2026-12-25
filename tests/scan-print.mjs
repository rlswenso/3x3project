// Every trial gets six independent face presentations and, if necessary,
// one extra presentation of each missing face, with a changed viewpoint.
import { ScanScore } from './fixtures/scan-score.js'
import { Scanner } from '../src/scan/scanner.js'
import { detect } from '../src/vision/detect.js'
import { reference } from '../operator/scan.mjs'
import { printedView } from './fixtures/printed.js'

const FACES = 'URFDLB'
const score = new ScanScore()

const seed = Number(process.env.SCAN_SEED || 73109)
const trials = []
for (let i = 0; i < 24; i++) {
  let value = seed + Math.imul(i, 0x9e3779b9)
  const rand = (n) => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296) * n
  const moves = []
  for (let k = 0; k < 24; k++) moves.push(FACES[Math.floor(rand(6))] + ['', "'", '2'][Math.floor(rand(3))])
  const state = reference(moves.join(' '))
  const settings = {
    size: Math.round(61 + rand(79)),
    roll: rand(360),
    seed: value,
    offset: rand(0.05) - 0.025,
    scale: 0.92 + rand(0.16),
    shape: ['bars', 'ring', 'cross', 'plain'][i % 4],
    ink: i % 8 < 4 ? [23, 64, 191] : [144, 21, 38],
    exposure: [1, 0.96, 0.81][Math.floor(i / 8)],
    cast: ((i % 3) - 1) * 0.04,
  }
  trials.push({ state, settings })
}

let revisits = 0
for (const [i, { state, settings }] of trials.entries()) {
  const scan = new Scanner()
  let now = 0,
    glared = 0,
    detected = 0
  function show(face, retry = false) {
    if (retry) revisits++
    for (let t = 0; t < 8 && !scan.result; t++) {
      const data = printedView(state, face, t, {
        ...settings,
        roll: settings.roll + face * 17 + (retry ? 79 : 0),
        shape: face === 0 ? settings.shape : 'plain',
        reflection: face === 0 ? 'spot' : 'none',
        seed: settings.seed + face * 10 + (retry ? 99 : 0),
      })
      const faces = detect(data, 640, 360)
      if (face === 0) {
        detected += faces.length
        glared += faces.filter((f) => f.glare[4]).length
      }
      scan.read(faces, now, data)
      if (!scan.result) now += 1000 / 30
    }
  }
  for (const face of [1, 2, 3, 4, 5, 0]) show(face)
  for (const [face, key] of [...FACES].entries()) if (!scan.faces[key] && !scan.result) show(face, true)
  const status = score.record(scan, state, scan.result ? now : now - 1000 / 30)
  console.log(
    i,
    settings.shape,
    settings.size,
    'px, U glare',
    glared,
    '/',
    detected,
    status,
    scan.result ? '' : scan.message,
  )
}
console.log({ seed, revisits })
score.report()
