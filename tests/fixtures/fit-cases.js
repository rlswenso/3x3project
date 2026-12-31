// A fixed set of cameras and pictures for the camera fit. fit-reference.json
// holds the bits that the decoder of 27b442f gave for them, before it had a
// loop without border checks. The same bits from another checkout ROOT:
//   node tests/fixtures/fit-cases.js ROOT > tests/fixtures/fit-reference.json
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

let seed = 64
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const range = (a, b) => a + (b - a) * random()
const any = (n) => Math.floor(n * random())
const LEVELS = 32 ** 3

// Scores are looked up in 1024 and 512 steps. The second kind of picture puts
// the averages on the steps themselves, where the last bit of a sum decides.
const tables = [
  { table: () => range(-4, 5), seam: () => range(-2.5, 2.5) },
  { table: () => -4 + (9 * any(1024)) / 1023, seam: () => -2.5 + (5 * any(512)) / 511 },
].map(({ table, seam }) => ({
  table: Float32Array.from({ length: 6 * LEVELS }, table),
  seams: Float32Array.from({ length: 24 }, seam),
}))
// Blocks of equal pixels let all points of a sticker agree.
function picture(w, h, kind, block = 1) {
  const blocks = Array.from({ length: w * h }, () => [any(LEVELS), any(24)])
  const at = (_, i) => blocks[Math.floor((i % w) / block) + w * Math.floor(Math.floor(i / w) / block)]
  return {
    ...tables[kind],
    cells: Uint16Array.from({ length: w * h }, (_, i) => at(_, i)[0]),
    grooves: Uint8Array.from({ length: w * h }, (_, i) => at(_, i)[1]),
  }
}
const pictures = [picture(160, 120, 0), picture(160, 120, 1), picture(160, 120, 1, 16)]
pictures.push({ ...pictures[0], seams: null })
const states = Array.from({ length: 4 }, () => Uint8Array.from({ length: 54 }, () => any(6)))

// Rotations from quaternions, so that no camera depends on a library's sine.
function camera(w, h, s, x, y) {
  const [a, b, c, d] = Array.from({ length: 4 }, () => range(-1, 1))
  const n = a * a + b * b + c * c + d * d
  const row = (...v) => v.map((k) => k / n)
  return {
    ...{ w, h, f: 0.9 * w, s, x, y },
    r: row(a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c)),
    d: row(2 * (b * c + a * d), a * a - b * b + c * c - d * d, 2 * (c * d - a * b)),
    z: row(2 * (b * d - a * c), 2 * (c * d + a * b), a * a - b * b - c * c + d * d),
  }
}

// How far a point of the cube can lie from its center, as fitScore bounds it.
const REACH = 1.001 * Math.sqrt(1.5 ** 2 + 1.5 ** 2 + 1.28 ** 2)
// Move the cube sideways until the bound meets the border, a hair in or out.
function onBound(p, k) {
  const size = p.s * REACH
  const slack = ((p.w / 2 - 2) * (p.f - size)) / p.f - size
  return { ...p, x: p.w / 2 + (k % 2 ? 1 : -1) * slack * (1 + (k % 4 < 2 ? 1e-6 : -1e-6)) }
}
// A side of the cube that is hidden, but only just. Every other cube is partly
// out of the picture.
function grazing(k) {
  for (;;) {
    const p = camera(160, 120, range(8, 13), k % 2 ? 15 : 80, range(55, 65))
    const eye = p.z.map((v, i) => v - ((p.x - 80) * p.r[i] + (p.y - 60) * p.d[i]) / p.f)
    const under = eye.map((v) => 0.16 + (1.5 * p.s) / p.f - Math.abs(v))
    if (under.some((v) => v > 0 && v < (0.01 * p.s) / p.f)) return p
  }
}

const TINY = [
  [2, 2],
  [2, 6],
  [6, 2],
  [3, 3],
  [8, 6],
  [14, 12],
]
const make = {
  inside: [48, () => camera(160, 120, range(5, 14), range(70, 90), range(55, 65))],
  bound: [24, (k) => onBound(camera(160, 120, range(8, 14), 80, 60), k)],
  grazing: [24, grazing],
  border: [64, () => camera(160, 120, range(8, 26), range(-20, 180), range(-15, 135))],
  tiny: [24, (k) => ((w, h) => camera(w, h, range(0.05, 0.15) * h, w / 2, h / 2))(...TINY[k % 6])],
  // The picture holds fewer pixels than the camera was made for.
  short: [16, () => camera(160, 120, range(8, 13), range(70, 90), range(55, 65))],
}
const small = [picture(80, 60, 0), picture(160, 70, 1)]
export const cases = Object.entries(make).flatMap(([group, [count, build]]) =>
  Array.from({ length: count }, (_, k) => {
    const p = build(k)
    const view =
      group === 'tiny' ? picture(p.w, p.h, k % 2) : group === 'short' ? small[k % 2] : pictures[k % 4]
    return { group, p, view, state: states[any(4)], slot: k % 3 ? any(145) : 0 }
  }),
)
cases.push({
  ...{ group: 'short', p: camera(640, 360, 25, 320, 200), view: picture(320, 180, 0) },
  ...{ state: states[0], slot: 0 },
})

/** The sixteen digits of a number. NaN has many bit patterns and counts as one. */
export function bits(value) {
  const bytes = new DataView(new ArrayBuffer(8))
  bytes.setFloat64(0, value)
  return Number.isNaN(value) ? 'not a number    ' : bytes.getBigUint64(0).toString(16).padStart(16, '0')
}
/** Everything one camera measures in one picture, as the start of a SHA-256. */
export function measured({ Evidence }, { p, view }) {
  const e = new Evidence(1)
  e.measure([p], view)
  const hash = createHash('sha256')
  const parts = [
    e.rest,
    e.shown,
    e.seams,
    e.edges,
    ...e.layers.flatMap((l) => (l ? [l.scores, l.shown] : [])),
  ]
  for (const part of parts) hash.update(Float64Array.from(part, (v) => (Number.isNaN(v) ? 1e300 : v)))
  return hash.digest('hex').slice(0, 16)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = pathToFileURL(resolve(process.argv[2], 'src/offline/decoder/project.js'))
  const project = await import(url)
  const fits = {}
  const evidence = {}
  for (const c of cases) {
    fits[c.group] = (fits[c.group] ?? '') + bits(project.fitScore(c.p, c.view, c.state, c.slot))
    evidence[c.group] = (evidence[c.group] ?? '') + measured(project, c)
  }
  console.log(JSON.stringify({ fits, evidence }, null, 2))
}
