// Coordinates are fixed to the centers. Read each face head-on, row by row.
// The top edge touches B on U, F on D and U on the four side faces.
export const FACES = 'URFDLB'
export const SOLVED = [...FACES].map((face) => face.repeat(9)).join('')

const normals = {
  R: [1, 0, 0],
  U: [0, 1, 0],
  F: [0, 0, 1],
  L: [-1, 0, 0],
  D: [0, -1, 0],
  B: [0, 0, -1],
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a]
const stickers = [...SOLVED].map((face, i) => {
  const normal = normals[face]
  const up = normals[face === 'U' ? 'B' : face === 'D' ? 'F' : 'U']
  const right = cross(up, normal)
  const row = Math.floor((i % 9) / 3)
  const col = i % 3
  const pos = normal.map((n, k) => n + (1 - row) * up[k] + (col - 1) * right[k])
  return { pos, normal }
})
const indices = new Map(stickers.map(({ pos, normal }, i) => [`${pos}/${normal}`, i]))

// Each permutation lists the source sticker for every destination. Generate
// permutations once, so frame-by-frame hypothesis checks only reorder symbols.
const identity = stickers.map((_, i) => i)
const compose = (first, second) => second.map((i) => first[i])

function addRotations(table, name, axis, whole) {
  // Clockwise when looking directly at the positive end of this axis.
  const rotate = (v) => cross(v, axis).map((n, k) => n + axis[k] * dot(v, axis))
  const quarter = [...identity]
  stickers.forEach(({ pos, normal }, i) => {
    if (whole || dot(pos, axis) === 1) {
      const dest = indices.get(`${rotate(pos)}/${rotate(normal)}`)
      quarter[dest] = i
    }
  })
  const half = compose(quarter, quarter)
  table.set(name, quarter)
  table.set(name + '2', half)
  table.set(name + "'", compose(half, quarter))
}

const turns = new Map()
for (const face of FACES) addRotations(turns, face, normals[face], false)
const rotations = new Map()
for (const [i, axis] of ['R', 'U', 'F'].entries()) addRotations(rotations, 'xyz'[i], normals[axis], true)

function apply(state, perm) {
  if (typeof state !== 'string' || state.length !== 54) throw new RangeError('Expected 54 stickers.')
  let out = ''
  for (const i of perm) out += state[i]
  return out
}

/** Outer turn in the fixed center frame, regardless of current view. */
export function turn(state, move) {
  if (!turns.has(move)) throw new RangeError('Unsupported outer turn.')
  return apply(state, turns.get(move))
}

// A matching subset is inconclusive if a whole turn can leave every
// observed sticker unchanged. Works with face names or palette indices.
export function indistinguishableTurn(state, observed) {
  for (const [move, perm] of turns) {
    if (observed.every((i) => state[i] === state[perm[i]])) return move
  }
  return null
}

// A pose is the six canonical centers in view order URFDLB. Walking the
// rotation group excludes reflections and preserves in-plane rotations.
const projections = new Map([[FACES, identity]])
const centers = (perm) => [4, 13, 22, 31, 40, 49].map((i) => SOLVED[perm[i]]).join('')
for (const perm of projections.values()) {
  for (const rotation of rotations.values()) {
    const next = compose(perm, rotation)
    const pose = centers(next)
    if (!projections.has(pose)) projections.set(pose, next)
  }
}
export const POSES = Object.freeze([...projections.keys()])

function projection(pose) {
  if (!projections.has(pose)) throw new RangeError('Invalid viewing pose.')
  return projections.get(pose)
}

/** Change the view only. x, y, z are relative to the current view (R, U, F). */
export function regrip(pose, rotation) {
  if (!rotations.has(rotation)) throw new RangeError('Unsupported rotation.')
  return centers(compose(projection(pose), rotations.get(rotation)))
}

/** Render in view order, keeping the original symbols for sticker colors. */
export function project(state, pose = FACES) {
  return apply(state, projection(pose))
}

// The listed orders make the first sticker the orientation reference. Only
// cyclic shifts of each corner are possible, never a mirror image.
function slots(names) {
  return names.split(' ').map((name) => {
    const faces = [...name]
    const pos = faces.reduce((v, f) => v.map((n, k) => n + normals[f][k]), [0, 0, 0])
    return { name, ids: faces.map((f) => indices.get(`${pos}/${normals[f]}`)) }
  })
}
const edges = slots('UR UF UL UB DR DF DL DB FR FL BL BR')
const corners = slots('URF UFL ULB UBR DFR DLF DBL DRB')

function inspect(state, pieces, kind) {
  const order = []
  const size = pieces[0].ids.length
  let orientation = 0
  let parity = 0
  for (const { name, ids } of pieces) {
    let colors = ids.map((i) => state[i]).join('')
    let offset = 0
    let index = -1
    for (; offset < size; offset++) {
      index = pieces.findIndex((p) => p.name === colors)
      if (index !== -1) break
      colors = colors.slice(1) + colors[0]
    }
    if (index < 0) return { error: `Invalid ${kind} at ${name} (${colors}). Check face orientations.` }
    if (order.includes(index)) return { error: `Repeated ${kind} ${colors} at ${name}.` }
    for (const prev of order) if (prev > index) parity ^= 1
    order.push(index)
    orientation += offset
  }
  if (orientation % size) return { error: `Impossible ${kind} orientation. Check the ${kind}s.` }
  return { parity }
}

/** Return null for a reachable position, otherwise a correction hint. */
export function validate(state) {
  if (typeof state !== 'string' || state.length !== 54 || /[^URFDLB]/.test(state)) {
    return 'Enter 54 stickers using U, R, F, D, L and B.'
  }
  for (const [i, face] of [...FACES].entries()) {
    if (state[i * 9 + 4] !== face) return `The center of the ${face} face must be ${face}.`
    if (state.split(face).length !== 10) return `Expected nine ${face} stickers.`
  }
  const edge = inspect(state, edges, 'edge')
  if (edge.error) return edge.error
  const corner = inspect(state, corners, 'corner')
  if (corner.error) return corner.error
  return edge.parity === corner.parity ? null : 'Edge and corner permutation parity disagree.'
}
