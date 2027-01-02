// Generated solves with hands, blur, lighting and camera movement. The scene is
// ray cast in the solver's grip frame. It deliberately shares no geometry,
// permutation or color code with the app, so agreement is meaningful.
import { reference } from '../../operator/scan.mjs'

const FACES = 'URFDLB'
const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (v) => v.map((x) => x / Math.hypot(...v))
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const mul = (m, v) => m.map((row) => dot(row, v))
const transpose = (m) => m[0].map((_, i) => m.map((r) => r[i]))
const product = (a, b) => a.map((r) => transpose(b).map((c) => dot(r, c)))
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

/** Right-handed rotation matrix about a unit axis. */
function rotation(axis, angle) {
  const [x, y, z] = axis
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const k = 1 - c
  return [
    [c + x * x * k, x * y * k - z * s, x * z * k + y * s],
    [y * x * k + z * s, c + y * y * k, y * z * k - x * s],
    [z * x * k - y * s, z * y * k + x * s, c + z * z * k],
  ]
}

function generator(seed) {
  let a = (seed * 2654435761) >>> 0 || 1
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Common triggers and last-layer algorithms, in the solver's own frame.
const inserts = [
  "R U R'",
  "R U' R'",
  "R U2 R'",
  "L' U' L",
  "L' U L",
  "L' U2 L",
  "R U R' U' R U R'",
  "R U' R' U R U' R'",
  "R' F R F'",
  "F' U' F",
  "R' U R",
  "L U' L'",
]
const oll = [
  "R U R' U R U2 R'",
  "R U2 R' U' R U' R'",
  "F R U R' U' F'",
  "R U R' U' R' F R F'",
  "R2 D R' U2 R D' R' U2 R'",
]
const pll = [
  "R U R' U' R' F R2 U' R' U' R U R' F'",
  "R U' R U R U R U' R' U' R2",
  "R' U R' U' R' U' R' U R U R2",
  "R' F R' B2 R F' R' B2 R2",
]
const wides = ["r U R' U' r' F R F'", "f R U R' U' f'", "M2 U M U2 M' U M2", "r U2 R' U' R U' r'"]

function script(random, turns, special) {
  const pick = (list) => list[Math.floor(random() * list.length)]
  const steps = []
  const add = (moves, pause = 0) => {
    const list = moves.split(' ')
    list.forEach((move, i) => steps.push({ move, pause: i ? 0 : pause }))
  }
  const count = () => steps.filter((s) => !'xyz'.includes(s.move[0])).length
  const cross = Math.min(6, Math.ceil(turns / 6))
  let last = ''
  for (let i = 0; i < cross; i++) {
    const face = pick([...'RLFBDRFL'].filter((f) => f !== last))
    add(face + pick(['', "'", '2']), i ? 60 * random() : 0)
    last = face
  }
  while (count() < turns * 0.62) {
    if (random() < 0.4) add(pick(['y', "y'", "y'", 'y', 'y2']), 90 + 250 * random())
    if (random() < 0.75) add('U' + pick(['', "'", '2']), 60 + 260 * random())
    add(pick(inserts), 40 + 200 * random())
  }
  while (count() < turns) {
    if (random() < 0.6) add('U' + pick(['', "'", '2']), 80 + 250 * random())
    add(pick(special ? wides : count() < turns * 0.8 ? oll : pll), 120 + 300 * random())
  }
  // Two consecutive turns of one side would be ambiguous in the answer key.
  return steps.filter((s, i) => !i || s.move[0].toUpperCase() !== steps[i - 1].move[0].toUpperCase())
}

const WIDE = { r: 'R', l: 'L', u: 'U', d: 'D', f: 'F', b: 'B' }
const SLICE = { M: 'L', E: 'D', S: 'F' }
const ROTATE = { x: 'R', y: 'U', z: 'F' }
const OPPOSITE = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' }
const invert = (m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'")

// Describe a turn by the axis it follows and the slabs that move with it.
function mechanics(move) {
  const letter = move[0]
  const suffix = move.slice(1)
  const face = WIDE[letter] ?? SLICE[letter] ?? ROTATE[letter] ?? letter
  const normal = NORMAL[face]
  const axis = normal.findIndex((v) => v)
  const sign = normal[axis]
  const layers = ROTATE[letter] ? [-1, 0, 1] : SLICE[letter] ? [0] : WIDE[letter] ? [0, sign] : [sign]
  const degrees = suffix === '2' ? 180 : suffix === "'" ? -90 : 90
  // Clockwise seen from outside is a negative right-handed rotation.
  return { letter, suffix, face, axis, sign, layers, angle: (-degrees * Math.PI) / 180, normal }
}

/** Turns relative to the centers, the frame used by the app's log. */
function centerTurns(m, core) {
  const name = (face) => {
    const v = mul(transpose(core), NORMAL[face])
    return FACES[[...FACES].findIndex((f) => dot(NORMAL[f], v) > 0.9)]
  }
  if (ROTATE[m.letter]) return []
  if (WIDE[m.letter]) return [name(OPPOSITE[m.face]) + m.suffix]
  if (SLICE[m.letter]) {
    return [name(m.face) + invert('?' + m.suffix).slice(1), name(OPPOSITE[m.face]) + m.suffix]
  }
  return [name(m.face) + m.suffix]
}

const palettes = [
  [
    [236, 238, 240],
    [196, 24, 36],
    [10, 150, 72],
    [238, 214, 28],
    [244, 104, 22],
    [18, 72, 190],
  ],
  [
    [226, 228, 226],
    [206, 40, 44],
    [54, 178, 84],
    [226, 226, 70],
    [246, 128, 44],
    [32, 104, 214],
  ],
  [
    [240, 238, 232],
    [178, 26, 40],
    [0, 136, 84],
    [246, 206, 40],
    [236, 92, 30],
    [22, 58, 158],
  ],
]

export function solveClip(options = {}) {
  const { seed = 1, fps = 60, width = 640, height = 360, turns = 24, wide = false, hands = true } = options
  const random = generator(seed)
  const range = (a, b) => a + (b - a) * random()
  const speed = options.speed ?? range(0.8, 1.25)
  // One time for every quarter turn, whatever the speed. Pauses and regrips keep theirs.
  const { turnMs } = options
  if (turnMs != null && !(turnMs > 0 && turnMs < Infinity)) throw Error('A turn takes some time')
  // Parentheses in the moves mark a deliberate full cover, also around nothing.
  const covers = []
  const plain = []
  for (const token of options.moves?.split(' ') ?? [])
    if (token === '(') covers.push({ first: plain.length })
    else if (token === ')') covers.at(-1).next = plain.length
    else plain.push(token)
  const steps = options.moves
    ? plain.map((move) => ({ move, pause: 40 + 100 * random() }))
    : script(random, turns, wide)
  // Cover some steps at this fraction of the script. The random draws stay the same.
  if (options.coverAt != null) {
    const { coverAt, coverSteps = 1 } = options
    const first = Math.floor(coverAt * steps.length)
    if (!(coverAt >= 0 && Number.isInteger(coverSteps) && coverSteps >= 0))
      throw Error('A cover starts at a fraction from 0 and hides a whole number of steps')
    const next = first + coverSteps
    // The cover is gone before the next turn starts, so there must be one.
    if (next >= steps.length) throw Error('There is no turn left after the cover')
    covers.push({ first, next })
  }

  // Time to slide the cover in and out, or to hold it over a resting cube.
  const holds = steps.map((_, i) =>
    covers.reduce(
      (ms, c) => ms + (c.first === c.next ? 1300 * (i === c.next) : 450 * (i === c.first || i === c.next)),
      0,
    ),
  )

  // Lay the script out on a continuous clock, independent of the frame clock.
  const lift = 380
  let t = lift + 120
  let core = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  const truth = []
  const segments = steps.map(({ move, pause }, i) => {
    const m = mechanics(move)
    const half = move.endsWith('2') ? 1.55 : 1
    const drawn = ((ROTATE[m.letter] ? range(220, 380) : range(95, 185)) * half) / speed
    const duration = turnMs && !ROTATE[m.letter] ? turnMs * half : drawn
    const extra = i === steps.length - 1 ? (options.beforeLastMs ?? 0) : 0
    // A look at the cube before the next group of turns, not inside one.
    const rest = (options.restMs ?? 0) + (pause ? (options.thinkMs ?? 0) : 0)
    const from = t + pause / speed + range(0, 28) + holds[i] + extra + rest
    const segment = { ...m, from, to: from + duration, core }
    centerTurns(m, core).forEach((turn) => truth.push({ move: turn, from, to: from + duration }))
    if (m.layers.includes(0)) {
      const full = rotation(NORMAL[m.face], m.angle)
      core = product(full, core).map((r) => r.map(Math.round))
    }
    t = segment.to
    return segment
  })
  for (const c of covers) {
    c.from = (segments[c.first - 1]?.to ?? lift) + 40
    c.to = segments[c.next].from - 40
  }
  // Only one arm is drawn. It would slide away while the next should hide the cube.
  if (covers.some((a, i) => covers.some((b, j) => j > i && a.from < b.to && b.from < a.to)))
    throw Error('Two covers touch: leave a turn in view between them')
  // A finger that lies over a few stickers of one side for a moment. The cube
  // stays in view, so these are listed apart from the covers and need no gap.
  const patches = (options.patches ?? []).map(({ step, during, ms, side }) => {
    const { from, to } = segments[step]
    const middle = during === 'turn' ? (from + to) / 2 : ((segments[step - 1]?.to ?? lift) + from) / 2
    return { during, side, from: middle - ms / 2, to: middle + ms / 2 }
  })
  const finalCore = core
  // Insert a rest without another move, a phantom next segment or any
  // extra random draws in the covered member of the pair.
  const { finalHold } = options
  if (finalHold != null && !['visible', 'covered'].includes(finalHold)) throw Error('Invalid final hold')
  // The hold stops all motion after the last turn, and the cube would not fall.
  if (finalHold && options.dropMs) throw Error('A drop and a final hold cannot be combined')
  // A desk control moves the same pause after set-down. The clock,
  // motion prefix and random draws stay matched across the two endings.
  const deskHold = options.deskHold && finalHold === 'visible' ? 1660 : 0
  // A dropped cube falls out of the picture and is back, at rest, when dropMs have
  // passed. The hands stay behind. It rests on the desk, or a part of the way
  // there from where it was held: dropShift is that part.
  const { dropMs, dropShift = 1 } = options
  // It takes 120 ms to fall and as long to come back. In less it would turn back on the way.
  if (dropMs && !(Number.isFinite(dropMs) && dropMs >= 240)) throw Error('A drop takes at least 240 ms')
  if (dropMs && !(dropShift >= 0 && dropShift <= 1)) throw Error('dropShift is a part of the way, 0 to 1')
  const drop = dropMs ? { from: t + 60, to: t + 60 + dropMs } : null
  const down = drop ? drop.to : t + (finalHold ? 1800 : 140) - deskHold
  if (finalHold === 'covered') {
    // 300 ms clear on each side, two 260 ms slides and 680 ms fully hidden.
    covers.push({ first: steps.length, next: steps.length, from: t + 300, to: down - 300 })
  }
  const endMs = down + deskHold + 360
  const moves = truth.map((x) => x.move)
  // Reverse strip cycles from the solved cube give a start that this exact
  // script solves. The recognizer never receives either fact.
  const initialState = reference(moves.toReversed().map(invert).join(' '))
  let content = initialState
  for (const s of segments) {
    s.state = content
    const turn = centerTurns(s, s.core).join(' ')
    if (turn) content = applyReference(content, turn)
  }
  const finalState = content

  // Camera placement relative to the solver's grip. The far side is usual.
  const yaw = options.yaw ?? range(-38, 38)
  const pitch = options.pitch ?? range(16, 42)
  const roll = range(-9, 9)
  const scale = options.scale ?? range(19, 29)
  const focal = width * range(0.78, 0.98)
  const look = (y, p, r) => {
    const rad = Math.PI / 180
    // z points from the camera into the scene, y down the image.
    const eye = [
      Math.sin(y * rad) * Math.cos(p * rad),
      Math.sin(p * rad),
      -Math.cos(y * rad) * Math.cos(p * rad),
    ]
    const forward = eye.map((v) => -v)
    const right = unit(cross(forward, [0, 1, 0]))
    const downward = cross(forward, right)
    return product(rotation([0, 0, 1], r * rad), [right, downward, forward])
  }
  const waves = Array.from({ length: 6 }, () =>
    Array.from({ length: 4 }, () => ({ f: range(0.25, 1.9), p: range(0, 6.3), a: range(0.3, 1) })),
  )
  const wander = (i, ms) =>
    waves[i].reduce((sum, w) => sum + (w.a / w.f ** 0.6) * Math.sin((w.f * ms * 6.283) / 1000 + w.p), 0) /
    2.2
  const wobble = options.wobble ?? 1
  const shake = options.shake ?? range(0, 1.2)
  const home = [width * range(0.42, 0.58), height * range(0.4, 0.55)]
  const desk = [home[0] + range(-50, 50), height * range(0.62, 0.7)]
  const deskYaw = yaw + range(-25, 25)
  const deskPitch = range(24, 38)

  function view(ms) {
    const fell = drop && ms > drop.from + 120
    const up = fell ? 1 - dropShift : ms < down ? ease(ms / lift) : 1 - ease((ms - down) / 330)
    // Pause grip motion and camera shake, then resume continuously at set-down.
    if (finalHold && ms > t) ms = t + Math.max(0, ms - down)
    const amount = fell ? 0 : up * wobble
    const y = deskYaw + (yaw - deskYaw) * up + 7 * amount * wander(0, ms)
    const p = deskPitch + (pitch - deskPitch) * up + 6 * amount * wander(1, ms)
    const r = roll * up + 5 * amount * wander(2, ms)
    const s = scale * (0.94 + 0.06 * up + 0.05 * amount * wander(3, ms))
    const px = desk[0] + (home[0] - desk[0]) * up + 16 * amount * wander(4, ms)
    const fall = drop ? Math.min(ease((ms - drop.from) / 120), ease((drop.to - ms) / 120)) : 0
    const py = desk[1] + (home[1] - desk[1]) * up + 12 * amount * wander(5, ms) + 1.5 * height * fall
    const z = focal / s
    const jx = shake * Math.sin(ms / 71) + 0.6 * shake * Math.sin(ms / 23)
    const jy = shake * Math.cos(ms / 59)
    return {
      basis: look(y, p, r),
      position: [((px + jx - width / 2) * z) / focal, ((py + jy - height / 2) * z) / focal, z],
    }
  }

  // Fingers are capsules in the grip frame. Each hand follows the layer it
  // turns. Index fingers sweep across the far edge for top and bottom turns.
  const jitter = Array.from({ length: 10 }, () => [range(-0.22, 0.22), range(-0.2, 0.2), range(-0.12, 0.1)])
  const curl = options.grip ?? range(0.75, 1.25)
  function grip(ms, segment, amount) {
    if (!hands) return []
    const parts = []
    const free =
      ms < 0 || ms > (drop ? drop.from + 120 : down + 330) ? 1 : ms < lift ? 1 - ease(ms / 160) : 0
    for (const side of [1, -1]) {
      const carry =
        segment && !ROTATE[segment.letter] && segment.axis === 0 && segment.layers.includes(side)
      const turned = carry ? rotation(NORMAL.R, segment.angle * amount * 0.85) : null
      const flick =
        segment && 'UDud'.includes(segment.letter) && segment.angle * segment.normal[1] * side > 0
          ? Math.sin(Math.PI * Math.min(1, amount * 1.05))
          : 0
      const n = side > 0 ? 0 : 5
      const reach = 1.05 / curl
      const list = [
        // from, to, radius for index, middle, ring and thumb, then the palm
        [[2.15, 1.0, -0.7], [reach + 0.2 - 1.5 * flick, 1.15, -1.92 - 0.1 * flick], 0.38],
        [[2.25, 0.1, -0.8], [reach, 0.05, -1.92], 0.4],
        [[2.2, -0.8, -0.7], [reach + 0.15, -0.95, -1.9], 0.38],
        [[2.3, -0.5, 1.2], [0.75, 0.1, 1.95], 0.45],
        [[2.55, -0.9, 0.2], [3.6, -2.4, 3.2], 0.85],
      ]
      list.forEach(([a, b, radius], i) => {
        const sway = 0.16 * Math.sin(ms / 330 + n + i * 1.7)
        let ends = [a, b.map((v, k) => v + jitter[n + i][k] + (k === 1 ? sway : 0))]
        if (turned) ends = ends.map((v) => mul(turned, v))
        ends = ends.map((v) => [side * (v[0] + 3.4 * free), v[1] - 0.9 * free, v[2] + 0.8 * free])
        if (turned && side < 0) {
          // Mirroring flips the turning sense, so redo the carry on this side.
          ends = [a, b.map((v, k) => v + jitter[n + i][k] + (k === 1 ? sway : 0))].map((v) =>
            mul(turned, [-v[0], v[1], v[2]]),
          )
        }
        parts.push({ a: ends[0], b: ends[1], radius })
      })
    }
    return parts
  }

  // Optional look of a stickerless cube whose pieces touch: bright plastic in
  // even light, thin and light lines between neighbors and a dark hole where
  // four of them meet. The outer edges of the cube have no line.
  const { seams } = options
  const palette = seams?.palette ?? palettes[options.palette ?? Math.floor(random() * palettes.length)]
  const stickerless = options.stickerless ?? random() < 0.5
  const inset = stickerless ? 0.475 : range(0.44, 0.462)
  const gains = options.gains ?? [range(0.9, 1.12), range(0.95, 1.03), range(0.82, 1.1)]
  const light = unit([range(-0.6, 0.6), range(-1.2, -0.6), range(-0.9, -0.2)])
  const ambient = seams?.ambient ?? range(0.45, 0.68)
  const gloss = options.gloss ?? range(0.05, 0.4)
  const skin = [
    [214, 160, 132],
    [186, 128, 98],
    [140, 92, 68],
    [226, 178, 152],
  ][options.skin ?? Math.floor(random() * 4)]
  const noise = options.noise ?? range(2, 5)
  const exposure = options.exposureMs ?? range(4, 13)
  // Blur is the mean of a few instants. sampleMs is the most time between two of them.
  const sampleMs = options.sampleMs ?? Infinity
  if (!(sampleMs > 0)) throw Error('Two instants of a picture are some time apart')
  const samples = options.samples ?? Math.max(4, Math.ceil(exposure / sampleMs))
  if (!(samples >= 1 && samples < Infinity))
    throw Error('A picture is the mean of one or more instants, not of endlessly many')
  // A rolling shutter exposes the rows one after the other, from the top down, and
  // takes readoutMs for all of them. The middle row keeps the time of the picture.
  const { readoutMs = 0 } = options
  if (!(readoutMs >= 0 && readoutMs <= 1000 / fps))
    throw Error('A picture is read out before the next one starts')
  // Rows at most 0.12 ms apart share an instant: the quickest corner of a cube of
  // 48 pixels a layer moves about half a pixel in that time.
  const rows = readoutMs ? Math.max(1, Math.floor((0.12 * height) / readoutMs)) : height
  const drift = range(-0.08, 0.08)

  const backdrop = new Float32Array(width * height * 3)
  {
    const base = [range(90, 175), range(85, 160), range(75, 150)]
    const table = [range(110, 190), range(85, 150), range(65, 125)]
    const horizon = height * range(0.2, 0.5)
    const blocks = Array.from({ length: 9 }, () => ({
      x: range(-40, width),
      y: range(-20, horizon),
      w: range(25, 150),
      h: range(20, 110),
      c: [range(20, 220), range(20, 210), range(20, 210)],
    }))
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let c = y > horizon ? table : base
        for (const b of blocks) if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) c = b.c
        const g = 1 + 0.1 * Math.sin(x / 43 + y / 71) + (y > horizon ? 0.06 * Math.sin(y / 3 + x / 90) : 0)
        for (let k = 0; k < 3; k++) backdrop[3 * (y * width + x) + k] = c[k] * g
      }
  }

  function tile(core, state, p, normal) {
    // Locate the sticker in center coordinates from the point on the shell.
    const q = mul(transpose(core), p)
    const n = mul(transpose(core), normal)
    const face = [...FACES].findIndex((f) => dot(NORMAL[f], n) > 0.9)
    const [x, y, z] = q
    const [u, v] = [
      [x, z],
      [-z, -y],
      [x, -y],
      [x, -z],
      [z, -y],
      [-x, -y],
    ][face]
    const col = Math.max(-1, Math.min(1, Math.round(u)))
    const row = Math.max(-1, Math.min(1, Math.round(v)))
    const color = palette[FACES.indexOf(state[9 * face + 4 + 3 * row + col])]
    const du = Math.abs(u - col)
    const dv = Math.abs(v - row)
    if (seams) {
      // Distance to the nearest line between two stickers of this side.
      const across = Math.abs(u) < 1 ? 0.5 - du : 1
      const along = Math.abs(v) < 1 ? 0.5 - dv : 1
      if (across + along < seams.hole) return seams.dark
      return Math.min(across, along) < seams.width ? color.map((c) => c * seams.shade) : color
    }
    const rounded = Math.max(du, dv) < inset && du + dv < inset * 1.78
    if (rounded) return color
    return stickerless ? color.map((c) => c * 0.35) : [15, 15, 17]
  }

  // Shade one instant into an accumulation buffer, or only some rows of it.
  const shadeSum = new Float32Array(width * height * 3)
  const depth = new Float32Array(width * height)
  function trace(ms, ox, oy, top, bottom) {
    depth.fill(Infinity, top * width, bottom * width)
    const { basis, position } = view(ms)
    const segment = segments.find((s) => ms >= s.from && ms < s.to)
    const next = segments.find((s) => s.from > ms)
    const amount = segment ? ease((ms - segment.from) / (segment.to - segment.from)) : 0
    const coreNow = segment?.core ?? next?.core ?? finalCore
    const state = segment?.state ?? next?.state ?? finalState
    const inverse = transpose(basis)
    const eye = mul(inverse, position).map((v) => -v)
    const lamp = mul(inverse, light)
    const project = (v) => {
      const c = mul(basis, v).map((x, i) => x + position[i])
      return [(focal * c[0]) / c[2] + width / 2, (focal * c[1]) / c[2] + height / 2, c[2]]
    }
    const ray = (x, y) => mul(inverse, [(x + ox - width / 2) / focal, (y + oy - height / 2) / focal, 1])
    const put = (at, d, rgb, normal, dir, shine) => {
      if (d >= depth[at]) return
      depth[at] = d
      const facing = Math.max(0, -dot(normal, lamp))
      const bright = (ambient + (1.08 - ambient) * facing) * (1 + drift * Math.sin(ms / 1900))
      const mirror = dir.map((v, i) => v - 2 * dot(dir, normal) * normal[i])
      const spec = shine * Math.max(0, -dot(unit(mirror), lamp)) ** 14 * 235
      for (let k = 0; k < 3; k++) shadeSum[3 * at + k] = rgb[k] * bright + spec
    }

    // Whole pixels start from the background, then primitives overwrite.
    shadeSum.set(backdrop.subarray(3 * top * width, 3 * bottom * width), 3 * top * width)
    const box = (points, margin) => {
      const xs = points.map((p) => p[0])
      const ys = points.map((p) => p[1])
      return [
        Math.max(0, Math.floor(Math.min(...xs) - margin)),
        Math.min(width, Math.ceil(Math.max(...xs) + margin)),
        Math.max(top, Math.floor(Math.min(...ys) - margin)),
        Math.min(bottom, Math.ceil(Math.max(...ys) + margin)),
      ]
    }
    const reach = 1.5 * Math.SQRT2
    const corners = [-1, 1].flatMap((a) =>
      [-1, 1].flatMap((b) => [-1, 1].map((c) => project([a * reach, b * reach, c * reach]))),
    )
    const [x0, x1, y0, y1] = box(corners, 1)
    const axis = segment?.axis ?? 0
    const slabs = []
    for (const layer of [-1, 0, 1]) {
      const angle = segment?.layers.includes(layer) ? segment.angle * segment.sign * amount : 0
      const same = slabs.at(-1)
      if (same?.angle === angle) same.hi[axis] = layer + 0.5
      else {
        const lo = [-1.5, -1.5, -1.5]
        const hi = [1.5, 1.5, 1.5]
        lo[axis] = layer - 0.5
        hi[axis] = layer + 0.5
        const unitAxis = [0, 0, 0]
        unitAxis[axis] = 1
        const back = rotation(unitAxis, -angle)
        slabs.push({ lo, hi, angle, back, forth: transpose(back), eye: mul(back, eye) })
      }
    }
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const dir = ray(x, y)
        for (const slab of slabs) {
          const d = mul(slab.back, dir)
          let near = -Infinity
          let far = Infinity
          let side = 0
          for (let k = 0; k < 3; k++) {
            const a = (slab.lo[k] - slab.eye[k]) / d[k]
            const b = (slab.hi[k] - slab.eye[k]) / d[k]
            const lo = Math.min(a, b)
            if (lo > near) {
              near = lo
              side = k
            }
            far = Math.min(far, Math.max(a, b))
          }
          if (near > far || near < 0) continue
          const p = d.map((v, k) => slab.eye[k] + near * v)
          const normal = [0, 0, 0]
          normal[side] = d[side] < 0 ? 1 : -1
          const shell = Math.abs(p[side]) > 1.499
          const rgb = shell ? tile(coreNow, state, p, normal) : [18, 18, 20]
          put(y * width + x, near, rgb, mul(slab.forth, normal), dir, shell ? gloss : 0.02)
        }
      }

    // A forearm or card held between the camera and the cube.
    const cover = covers.find((c) => ms > c.from && ms < c.to)
    const hidden = []
    if (cover) {
      const away = 9 * (1 - Math.min(ease((ms - cover.from) / 260), ease((cover.to - ms) / 260)))
      const [across, below] = [mul(inverse, [1, 0, 0]), mul(inverse, [0, 1, 0])]
      const at = (x) => unit(eye).map((v, k) => 4.6 * v + x * across[k] + away * below[k])
      hidden.push({ a: at(-2), b: at(2), radius: 2.5 })
    }
    // Fingers in the grip frame, over the middle of the top or of the side
    // that faces the camera. They slide in and out from behind and from below.
    for (const { from, to, side } of patches) {
      if (ms <= from || ms >= to) continue
      const slide = Math.min(60, (to - from) / 3)
      const away = 4 * (1 - Math.min(ease((ms - from) / slide), ease((to - ms) / slide)))
      const [a, b] =
        side === 'top'
          ? [
              [0.1, 2.1 + away, -3 - away],
              [-0.1, 1.87 + away, 0.1 - away],
            ]
          : [
              [0.3, -3 - away, -2.3],
              [-0.1, 0.3 - away, -1.87],
            ]
      hidden.push({ a, b, radius: 0.3 })
    }
    for (const { a, b, radius } of [...grip(ms, segment, amount), ...hidden]) {
      const ends = [project(a), project(b)]
      if (ends.some((e) => e[2] < 1)) continue
      const margin = (radius * focal) / Math.min(ends[0][2], ends[1][2]) + 2
      const [u0, u1, v0, v1] = box(ends, margin)
      const ba = b.map((v, i) => v - a[i])
      const oa = eye.map((v, i) => v - a[i])
      const baba = dot(ba, ba)
      const baoa = dot(ba, oa)
      const oaoa = dot(oa, oa)
      for (let y = v0; y < v1; y++)
        for (let x = u0; x < u1; x++) {
          const dir = ray(x, y)
          const rd = Math.hypot(...dir)
          const d = dir.map((v) => v / rd)
          const bard = dot(ba, d)
          const rdoa = dot(d, oa)
          const A = baba - bard * bard
          const B = baba * rdoa - baoa * bard
          const C = baba * oaoa - baoa * baoa - radius * radius * baba
          let h = B * B - A * C
          let hit = Infinity
          if (h >= 0) {
            const near = (-B - Math.sqrt(h)) / A
            const along = baoa + near * bard
            if (along > 0 && along < baba) hit = near
            else {
              const oc = along <= 0 ? oa : eye.map((v, i) => v - b[i])
              const bb = dot(d, oc)
              h = bb * bb - (dot(oc, oc) - radius * radius)
              if (h > 0) hit = -bb - Math.sqrt(h)
            }
          }
          if (!(hit > 0) || hit === Infinity) continue
          const p = d.map((v, k) => eye[k] + hit * v)
          const s = Math.max(
            0,
            Math.min(
              1,
              dot(
                p.map((v, k) => v - a[k]),
                ba,
              ) / baba,
            ),
          )
          const normal = p.map((v, k) => (v - a[k] - s * ba[k]) / radius)
          const tint = 1 + 0.05 * Math.sin(p[0] * 9 + p[1] * 7) - (s > 0.86 ? 0.05 : 0)
          put(
            y * width + x,
            hit / rd,
            skin.map((c) => c * tint),
            normal,
            dir,
            0.05,
          )
        }
    }
  }

  const startMs = -620
  const frameCount = Math.floor(((endMs + 330 - startMs) * fps) / 1000)
  const phase = range(0, 1000 / fps)
  const times = Array.from(
    { length: frameCount },
    (_, i) => startMs + phase + (i * 1000) / fps + (range(-1, 1) * fps) / 60,
  )

  function render(i) {
    const grain = generator(seed * 7919 + i * 104729 + 13)
    const sum = new Float32Array(width * height * 3)
    for (let k = 0; k < samples; k++) {
      const ms = times[i] + exposure * ((k + 0.5) / samples - 0.5)
      for (let y = 0; y < height; y += rows) {
        const end = Math.min(height, y + rows)
        const late = readoutMs * ((y + end) / 2 / height - 0.5)
        trace(ms + late, (k * 0.5 + 0.25) % 1, (k * 0.25 + 0.125) % 1, y, end)
      }
      for (let j = 0; j < sum.length; j++) sum[j] += shadeSum[j]
    }
    const data = new Uint8ClampedArray(width * height * 4)
    const spare = new Float32Array(width * height * 3)
    for (let j = 0; j < width * height; j++) {
      // One Gaussian-like brightness term and a weaker one per channel.
      const shared = (grain() + grain() + grain() - 1.5) * noise * 1.3
      for (let c = 0; c < 3; c++)
        spare[3 * j + c] = (sum[3 * j + c] / samples) * gains[c] + shared + (grain() - 0.5) * noise * 1.6
    }
    // Camera and codec store color at half resolution in each direction.
    for (let y = 0; y < height; y += 2)
      for (let x = 0; x < width; x += 2) {
        let cb = 0
        let cr = 0
        const cells = [0, 1, width, width + 1].map((d) => y * width + x + d)
        const luma = cells.map((j) => {
          const [r, g, b] = [0, 1, 2].map((c) => Math.max(0, Math.min(255, spare[3 * j + c])))
          const l = 0.299 * r + 0.587 * g + 0.114 * b
          cb += (b - l) / 4
          cr += (r - l) / 4
          return l
        })
        cells.forEach((j, k) => {
          const l = luma[k]
          data[4 * j] = l + cr
          data[4 * j + 1] = l - (0.299 * cr + 0.114 * cb) / 0.587
          data[4 * j + 2] = l + cb
          data[4 * j + 3] = 255
        })
      }
    return data
  }

  // The true camera for each picture, for diagnosing the tracker only.
  const cameras = times.map((ms) => {
    const { basis, position } = view(ms)
    const segment = segments.find((s) => ms >= s.from && ms < s.to)
    const next = segments.find((s) => s.from > ms)
    let core = segment?.core ?? next?.core ?? finalCore
    if (segment?.layers.includes(0)) {
      const amount = ease((ms - segment.from) / (segment.to - segment.from))
      core = product(rotation(NORMAL[segment.face], segment.angle * amount), core)
    }
    const [r, d, away] = basis.map((v) => mul(transpose(core), v))
    const [x, y, z] = position
    return {
      r,
      d,
      z: away.map((v) => -v),
      x: (focal * x) / z + width / 2,
      y: (focal * y) / z + height / 2,
      s: focal / z,
    }
  })

  // Colors as a scan would report them, seen on a typical lit face.
  const colors = palette.map((c) =>
    c.map((v, k) => Math.max(0, Math.min(255, v * gains[k] * range(0.8, 0.9) + range(-4, 4)))),
  )
  return {
    width,
    height,
    fps,
    startMs: 0,
    endMs,
    times,
    initialState,
    finalState,
    colors,
    truth,
    covers,
    drop,
    patches,
    cameras,
    rotations: segments.filter((s) => ROTATE[s.letter]).length,
    script: steps.map((s) => s.move).join(' '),
    render,
  }
}

function applyReference(state, moves) {
  // reference() cycles labels from the solved cube. Relabel by position to
  // apply the same strips to an arbitrary starting arrangement.
  const alphabet = Array.from({ length: 54 }, (_, i) => i)
  const index = permute(alphabet, moves)
  return index.map((i) => state[i]).join('')
}

const strips = {
  U: ['B012', 'R012', 'F012', 'L012'],
  R: ['U258', 'B630', 'D258', 'F258'],
  F: ['U876', 'R630', 'D012', 'L258'],
  D: ['F876', 'R876', 'B876', 'L876'],
  L: ['U630', 'F630', 'D630', 'B258'],
  B: ['U012', 'L630', 'D876', 'R258'],
}
function permute(cells, moves) {
  let list = [...cells]
  for (const move of moves.split(' ')) {
    const face = 9 * FACES.indexOf(move[0])
    for (let n = move.endsWith('2') ? 2 : move.endsWith("'") ? 3 : 1; n > 0; n--) {
      const next = [...list]
      for (const [i, j] of [6, 3, 0, 7, 4, 1, 8, 5, 2].entries()) next[face + i] = list[face + j]
      strips[move[0]].forEach(([f, ...ids], side) => {
        const [g, ...from] = strips[move[0]][(side + 3) % 4]
        ids.forEach((i, j) => (next[9 * FACES.indexOf(f) + +i] = list[9 * FACES.indexOf(g) + +from[j]]))
      })
      list = next
    }
  }
  return list
}
