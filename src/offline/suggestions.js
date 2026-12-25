// In an open gap the full state is unknown. Look for short paths compatible
// with later sticker readings, without promoting any of them to replay events.
import { FACES, turn } from '../cube.js'

// A 60 fps recording should still have an approximately 30 fps alternate
// sample. Repeated sticker support below keeps its own 24 ms time test.
export const GAP_SAMPLE_MS = 12
// The automatic timer confirms release after its candidate contact time.
// Those pictures may reject paths, but may never extend them.
export const RELEASE_MS = 250

const rotate = [6, 3, 0, 7, 4, 1, 8, 5, 2]

function rotations(grid) {
  const choices = [grid]
  for (let i = 1; i < 4; i++) choices.push(rotate.map((j) => choices[i - 1][j]))
  return choices
}

function register(cells, grid) {
  let best = 3,
    match
  for (const candidate of rotations(grid)) {
    let score = 0
    for (let i = 0; i < 9; i++) {
      if (!cells[i] || !candidate[i]) continue
      if (candidate[i] !== cells[i].color) {
        score = 0
        break
      }
      score++
    }
    if (score > best) {
      best = score
      match = candidate
    } else if (score === best) match = null
  }
  return match
}

// A single measured face has four possible orientations. Merge only when
// the shared stickers determine one rotation, and require repeated colors.
function addSample(track, grid, at) {
  const aligned = track && at - track.last <= 110 && register(track.cells, grid)
  if (!aligned) track = { first: at, cells: Array(9).fill(null) }
  track.last = at
  for (const [i, color] of (aligned || grid).entries()) {
    if (!color) continue
    const cell = (track.cells[i] ??= { color, since: at })
    cell.last = at
  }
  return track
}

function readView(track) {
  const grid = track.cells.map((c) => (c && c.last - c.since >= 24 ? c.color : null))
  const known = grid.filter(Boolean)
  if (!grid[4] || known.length < 7 || new Set(known).size < 3) return
  const base = FACES.indexOf(grid[4]) * 9
  const angles = rotations(grid).map((cells) =>
    cells.flatMap((color, i) => (color ? [{ color, index: base + i }] : [])),
  )
  return { first: track.first, last: track.last, face: grid[4], angles }
}

// Precompute source indices once. At most 4,339 reduced paths of length
// 0–3 are evaluated per parent, with an early exit at the first mismatch.
let transitions
const identity = String.fromCharCode(...Array.from({ length: 54 }, (_, i) => i))
function paths() {
  const list = [{ moves: [], indices: identity }]
  for (const { moves, indices } of list) {
    if (moves.length === 3) break
    for (const face of FACES) {
      if (face === moves.at(-1)?.[0]) continue
      for (const suffix of ['', "'", '2']) {
        const move = face + suffix
        list.push({ moves: [...moves, move], indices: turn(indices, move) })
      }
    }
  }
  return list
}

function agrees(state, indices, view) {
  for (const angle of view.angles) {
    let i = 0
    for (; i < angle.length; i++) {
      const { color, index } = angle[i]
      if (color !== state[indices.charCodeAt(index)]) break
    }
    if (i === angle.length) return true
  }
  return false
}

function extend(beam, views, from, to) {
  transitions ??= paths()
  const next = []
  let min = Infinity
  const maxMoves = Math.min(3, Math.ceil((to - from) / 90))
  for (const branch of beam) {
    for (const { moves, indices } of transitions) {
      const cost = branch.cost + moves.length
      if (moves.length > maxMoves || cost > min + 1) break
      if (!views.every((v) => agrees(branch.state, indices, v))) continue
      min = Math.min(min, cost)
      const steps = moves.length ? [...branch.steps, { from, to, moves }] : branch.steps
      next.push({ cost, steps, state: moves.reduce(turn, branch.state) })
    }
  }
  // Keep all tied leaders. If the search fans out too widely, stop at
  // the preceding view instead of reporting a winner from a truncated tie.
  const leaders = next.filter((b) => b.cost === min)
  if (!leaders.length) return { stop: 'No compatible path' }
  if (leaders.length > 48) return { stop: 'Too many tied paths' }
  const rivals = next.filter((b) => b.cost === min + 1)
  if (leaders.length + rivals.length > 48) return { beam: leaders, trimmed: true }
  return { beam: leaders.concat(rivals) }
}

// If two routes place the same actions in different intervals,
// merge those intervals. Never invent an individual move timestamp.
function consensus(routes) {
  const lists = routes.map((steps) =>
    steps.flatMap((step) =>
      step.moves.map((move, i) => ({
        move,
        from: step.from,
        to: step.to,
        end: i === step.moves.length - 1,
      })),
    ),
  )
  const result = []
  let moves = [],
    from = Infinity,
    to = 0
  for (const [i, { move }] of lists[0].entries()) {
    if (!lists.every((list) => list[i]?.move === move)) break
    moves.push(move)
    for (const list of lists) {
      from = Math.min(from, list[i].from)
      to = Math.max(to, list[i].to)
    }
    if (lists.every((list) => list[i].end)) {
      result.push({ from, to, moves })
      moves = []
      from = Infinity
    }
  }
  return result
}

class Views {
  tracks = new Map()
  samples = []

  add(grid, atMs) {
    const id = grid[4]
    const prev = this.tracks.get(id)
    const track = addSample(prev, grid, atMs)
    if (track !== prev) {
      this.tracks.set(id, track)
      this.samples.push(track)
    }
  }

  routes(initial, start, end) {
    const views = this.samples.map(readView).filter(Boolean)
    const stats = {
      views: views.length,
      matchedViews: 0,
      releaseViews: 0,
      trimmedGroups: 0,
      lastMatchedMs: null,
      lastAttemptMs: null,
      stop: views.length ? 'End of repeated views' : 'No repeated views',
    }
    this.stats = stats
    let beam = [{ cost: 0, steps: [], state: initial }]
    const centers = new Set()
    let from = start
    let lastSupport = -Infinity
    for (let i = 0; i < views.length; i++) {
      const group = [views[i]]
      const { first, last } = views[i]
      if (first > end) {
        if (end - lastSupport > 150 || !centers.size) break
        // Compare with the final states that already exist. Do not
        // expand a single path or invent a timestamp at set-down.
        beam = beam.filter((branch) => agrees(branch.state, identity, views[i]))
        if (!beam.length) {
          stats.stop = 'Conflicting release view'
          return [[]]
        }
        centers.add(views[i].face)
        stats.releaseViews++
        stats.matchedViews++
        continue
      }
      stats.lastAttemptMs = first
      if (first - from > 1500 || beam[0].cost >= 100) {
        stats.stop = first - from > 1500 ? 'Views too far apart' : 'Turn limit'
        break
      }
      // Combine independently supported faces seen together at a stop.
      while (
        views[i + 1] &&
        views[i + 1].first <= Math.min(end, last, first + 60) &&
        !group.some((v) => v.face === views[i + 1].face)
      )
        group.push(views[++i])
      const to = group.at(-1).first
      stats.lastAttemptMs = to
      const next = extend(beam, group, from, to)
      if (next.stop) {
        stats.stop = next.stop
        break
      }
      stats.matchedViews += group.length
      if (next.trimmed) stats.trimmedGroups++
      stats.lastMatchedMs = to
      beam = next.beam
      lastSupport = Math.max(lastSupport, ...group.map((view) => view.last))
      if (beam[0].cost) for (const view of group) centers.add(view.face)
      from = to
    }
    stats.centersAfterMotion = centers.size
    if (centers.size < 2) return [[]]
    // One more turn can explain the same photographed sides. Where the
    // retained routes disagree, even the shortest one can be misleading.
    return beam.map((b) => b.steps)
  }
}

export class GapSearch {
  constructor(state, atMs, classify, automaticEndMs = Infinity) {
    this.start = atMs
    this.end = automaticEndMs
    this.initial = state
    this.classify = classify
    this.full = new Views()
    this.sparse = new Views()
    this.frames = 0
    this.releaseFrames = 0
    this.lastAt = -Infinity
    this.pairedFrames = 0
    this.completePairFrames = 0
  }

  observe(faces, atMs) {
    if (!Number.isFinite(atMs) || atMs < this.start || atMs <= this.lastAt || atMs > this.end + RELEASE_MS)
      return
    if (atMs > this.end) {
      if (!this.releaseFrames) {
        // A release picture cannot make an isolated in-solve reading
        // qualify as repeated. Form new independent tracks on both passes.
        this.full.tracks.clear()
        this.sparse.tracks.clear()
      }
      this.releaseFrames++
    }
    this.lastAt = atMs
    this.frames++
    const grids = new Map()
    for (const face of faces) {
      const grid = face.rgb.map((color, i) =>
        face.observed[i] && !face.glare?.[i] ? FACES[this.classify(color)] : null,
      )
      const count = grid.filter(Boolean).length
      if (!grid[4] || count < 5) continue
      const id = FACES.indexOf(grid[4])
      grids.set(id, grids.has(id) ? null : { grid, count })
    }
    let readable = 0
    let complete = 0
    for (const [id, reading] of grids) {
      // An intervening opposite face rules out a continuous sighting.
      // Split both histories even on a frame skipped by the sparse
      // reader. Never merge conflicting centers from the same instant.
      const opposite = (id + 3) % 6
      this.full.tracks.delete(FACES[opposite])
      this.sparse.tracks.delete(FACES[opposite])
      if (!reading || grids.has(opposite)) continue
      const { grid, count } = reading
      if (count >= 7) readable++
      if (count === 9) complete++
      this.full.add(grid, atMs)
      if (this.frames % 2) this.sparse.add(grid, atMs)
    }
    if (readable >= 2) this.pairedFrames++
    if (complete >= 2) this.completePairFrames++
  }

  finish() {
    // Insist on a common prefix with a second temporal sampling of the
    // same recording. This is a sensitivity check, not new evidence.
    const routes = [this.full, this.sparse].flatMap((v) => v.routes(this.initial, this.start, this.end))
    this.stats = {
      releaseFrames: this.releaseFrames,
      pairedFrames: this.pairedFrames,
      completePairFrames: this.completePairFrames,
      full: this.full.stats,
      sparse: this.sparse.stats,
    }
    return consensus(routes)
  }
}
