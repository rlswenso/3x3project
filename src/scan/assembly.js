import { FACES, SOLVED, validate } from '../cube.js'

// Top, right, bottom, left as seen head-on in the center notation frame.
const neighbors = { U: 'BRFL', R: 'UBDF', F: 'URDL', D: 'FRBL', L: 'UFDB', B: 'ULDR' }
const faces = [...FACES]
const rotate = (items) => [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => items[i])
function rotations(items) {
  const result = [items]
  while (result.length < 4) result.push(rotate(result.at(-1)))
  return result
}

// Extend the outer sticker centers by half a pitch to estimate the seams.
// The same seam runs in opposite directions on the two visible faces.
function seams(points) {
  if (points?.length !== 9 || points.some((p) => !p || p.length < 2)) return []
  return rotations(points).map((grid, i) => ({
    side: (4 - i) % 4,
    ends: [0, 2].map((k) => grid[k].map((v, j) => 1.5 * v - 0.5 * grid[k + 3][j])),
  }))
}
const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

function sharedEdge(a, b) {
  let closest = null
  for (const left of a.seams) {
    const [p, q] = left.ends
    const pitch = length(p, q) / 2
    if (pitch <= 0) continue
    for (const right of b.seams) {
      const [s, r] = right.ends
      const error = Math.max(length(p, r), length(q, s)) / pitch
      if (error < 0.56 && (!closest || error < closest.error))
        closest = { error, left: left.side, right: right.side }
    }
  }
  return closest
}

// Prune rotations as soon as a completed edge or corner is impossible,
// reflected or repeated. The engine then checks orientation sums and parity.
function pieceGroups() {
  const groups = faces.map(() => [])
  let bit = 1
  const pieces = new Map()
  for (const [face, key] of faces.entries()) {
    const ring = neighbors[key]
    for (let side = 0; side < 4; side++) {
      const next = ring[side]
      const third = ring[(side + 1) % 4]
      const g = FACES.indexOf(next)
      const h = FACES.indexOf(third)
      const index = (a, b) => neighbors[a].indexOf(b)
      const edge = (a, b) => 9 * FACES.indexOf(a) + [1, 5, 7, 3][index(a, b)]
      const corner = (a, b) => 9 * FACES.indexOf(a) + [2, 8, 6, 0][index(a, b)]
      if (face > g) groups[face].push([edge(key, next), edge(next, key)])
      if (face > g && face > h)
        groups[face].push([corner(key, next), corner(next, third), corner(third, key)])
    }
  }
  for (const ids of groups.flat()) {
    let name = ids.map((i) => SOLVED[i]).join('')
    for (let i = 0; i < ids.length; i++) {
      pieces.set(name, bit)
      name = name.slice(1) + name[0]
    }
    bit <<= 1
  }
  return { pieces, groups }
}
const { pieces, groups } = pieceGroups()

function assemble(options) {
  const valid = []
  function visit(state, used, depth) {
    if (depth === 6) {
      if (!validate(state)) valid.push(state)
      return
    }
    outer: for (const view of options[depth]) {
      const next = state + view
      let mask = used
      for (const ids of groups[depth]) {
        const bit = pieces.get(ids.map((i) => next[i]).join(''))
        if (!bit || mask & bit) continue outer
        mask |= bit
      }
      visit(next, mask, depth + 1)
      if (valid.length > 1) return
    }
  }
  visit('', 0, 0)
  return valid
}

export { rotations, neighbors, seams, sharedEdge, assemble }

export function orientations(facelets, captures) {
  return faces.map((key) => {
    const items = facelets[key]
    if (captures[key].links.length) return [items]
    return [...new Set(rotations(items).map((view) => [...view].join('')))]
  })
}

// Diagnose a single mislabeled sticker. Trying a replacement may identify
// a place to look again, but can never contribute a facelet to the scan.
export function suspectSticker(facelets, captures, extra, missing) {
  let suspect = null
  for (const key of faces) {
    const row = facelets[key]
    for (let i = 0; i < 9; i++) {
      if (i === 4 || row[i] !== extra) continue
      const candidate = { ...facelets, [key]: row.slice(0, i) + missing + row.slice(i + 1) }
      if (!assemble(orientations(candidate, captures)).length) continue
      if (suspect) return null
      suspect = { key, index: i }
    }
  }
  return suspect
}
