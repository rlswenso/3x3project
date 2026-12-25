// Candidate geometry in the image plane. Coordinates are in pixels,
// except the grid offsets passed to a fitted projection (in cubies).
const minCells = 5

export function fitLattices(cells, width, height) {
  return hypotheses(cells)
    .map((candidate) => refine(candidate, cells, width, height))
    .filter(Boolean)
}

export function distance(p, x, y) {
  return p.a * x * x + 2 * p.b * x * y + p.c * y * y
}

// Whiten the sticker's covariance to compare axes in the face plane. A
// neighboring row and column should be nearly perpendicular *there*, even
// when perspective makes the two appear almost parallel in the image.
function matches(p, ux, uy, vx, vy) {
  const u = distance(p, ux, uy),
    v = distance(p, vx, vy)
  if (Math.min(u, v) < 0.7 || Math.max(u, v) > 5.4 || Math.max(u, v) > 3 * Math.min(u, v)) return false
  const dot = ux * (p.a * vx + p.b * vy) + uy * (p.b * vx + p.c * vy)
  return dot * dot < 0.32 * u * v
}

// An L of adjacent stickers fixes both local axes. Try every origin that
// contains the L. Require support across the full width and height to avoid
// assigning a center to an inherently ambiguous two-row rectangle.
function hypotheses(cells) {
  const best = new Map()
  const ids = new Int16Array(16)
  const errors = new Float64Array(16)
  for (const p of cells) {
    const near = [],
      steps = []
    for (let i = 0; i < cells.length; i++) {
      const q = cells[i]
      if (q.area < p.area * 0.32 || q.area > p.area * 3.1) continue
      const x = q.x - p.x,
        y = q.y - p.y
      const d = distance(p, x, y)
      if (d > 31) continue
      near.push({ i, x, y })
      if (d > 0.65 && d < 4.5 && distance(q, x, y) < 5) steps.push({ x, y, d })
    }
    if (near.length < minCells) continue
    for (const u of steps)
      for (const v of steps) {
        const det = u.x * v.y - u.y * v.x
        if (det < 36 || det < 0.29 * Math.sqrt((u.x * u.x + u.y * u.y) * (v.x * v.x + v.y * v.y))) continue
        if (!matches(p, u.x, u.y, v.x, v.y)) continue
        ids.fill(-1)
        errors.fill(0.105)
        for (const q of near) {
          const a = (q.x * v.y - q.y * v.x) / det,
            b = (q.y * u.x - q.x * u.y) / det
          const x = Math.round(a),
            y = Math.round(b)
          if (x < -1 || x > 2 || y < -1 || y > 2) continue
          const error = (a - x) ** 2 + (b - y) ** 2
          const idx = x + y * 4 + 5
          if (error >= errors[idx]) continue
          ids[idx] = q.i
          errors[idx] = error
        }
        for (const origin of [0, 1, 4, 5]) {
          let count = 0,
            error = 0,
            rows = 0,
            cols = 0
          for (let k = 0; k < 9; k++) {
            const row = Math.floor(k / 3),
              col = k % 3
            const id = origin + row * 4 + col
            if (ids[id] < 0) continue
            rows |= 1 << row
            cols |= 1 << col
            count++
            error += errors[id]
          }
          if (count < minCells || rows !== 7 || cols !== 7) continue
          const center = ids[origin + 5]
          const score = count - error
          if (center !== -1 && best.get(center)?.score >= score) continue
          const grid = Array.from({ length: 9 }, (_, k) => ids[origin + k + Math.floor(k / 3)])
          const key = center !== -1 ? center : [...grid].sort((a, b) => a - b).join('/')
          if (!best.has(key) || best.get(key).score < score) best.set(key, { grid, score })
        }
      }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 60)
}

// Least-squares projective map from column/row offsets to pixels. Center
// and normalize the observations and mildly regularize the vanishing line
// so that five noisy component centers cannot extrapolate an extreme warp.
export function fit(grid, cells) {
  let cx = 0,
    cy = 0,
    n = 0,
    unit = 0
  for (const id of grid)
    if (id >= 0) {
      const p = cells[id]
      cx += p.x
      cy += p.y
      unit += Math.sqrt(p.area)
      n++
    }
  cx /= n
  cy /= n
  unit /= n
  const m = Array.from({ length: 8 }, () => new Float64Array(9))
  m[6][6] = m[7][7] = 0.25
  for (let i = 0; i < 9; i++) {
    if (grid[i] < 0) continue
    const p = cells[grid[i]]
    const x = (p.x - cx) / unit,
      y = (p.y - cy) / unit
    const u = (i % 3) - 1,
      v = Math.floor(i / 3) - 1
    const a = [1, u, v, 0, 0, 0, -x * u, -x * v, x]
    const b = [0, 0, 0, 1, u, v, -y * u, -y * v, y]
    for (let j = 0; j < 8; j++) for (let k = 0; k < 9; k++) m[j][k] += a[j] * a[k] + b[j] * b[k]
  }
  for (let i = 0; i < 8; i++) {
    const scale = m[i][i]
    if (scale < 1e-5) return null
    for (let k = i; k < 9; k++) m[i][k] /= scale
    for (let j = 0; j < 8; j++)
      if (j !== i) {
        const c = m[j][i]
        for (let k = i; k < 9; k++) m[j][k] -= c * m[i][k]
      }
  }
  const [x, a, b, y, c, d, g, h] = m.map((row) => row[8])
  if (Math.abs(g) + Math.abs(h) > 0.23 || a * d - b * c <= 0) return null
  return (u, v) => {
    const z = unit / (1 + g * u + h * v)
    return [cx + z * (x + a * u + b * v), cy + z * (y + c * u + d * v)]
  }
}

function refine(candidate, cells, width, height) {
  let grid = candidate.grid
  for (let pass = 0; pass < 2; pass++) {
    const project = fit(grid, cells)
    if (!project) return
    grid = []
    let rows = 0,
      cols = 0,
      count = 0,
      error = 0
    const points = []
    for (let k = 0; k < 9; k++) {
      const u = (k % 3) - 1,
        v = Math.floor(k / 3) - 1
      const [x, y] = project(u, v)
      if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) return
      const [a, b] = project(u + 1, v),
        [c, d] = project(u, v + 1)
      const ux = a - x,
        uy = b - y,
        vx = c - x,
        vy = d - y
      const det = ux * vy - uy * vx
      if (det < 30) return
      let id = -1,
        best = 0.044
      for (let i = 0; i < cells.length; i++) {
        const p = cells[i],
          dx = p.x - x,
          dy = p.y - y
        const residual = ((dx * vy - dy * vx) ** 2 + (dy * ux - dx * uy) ** 2) / (det * det)
        if (residual < best && matches(p, ux, uy, vx, vy)) {
          id = i
          best = residual
        }
      }
      grid.push(id)
      points.push([x, y])
      if (id >= 0) {
        count++
        rows |= 1 << (v + 1)
        cols |= 1 << (u + 1)
        error += best
      }
    }
    if (count < minCells || rows !== 7 || cols !== 7) return
    if (pass === 1) {
      if (continued(project, grid, cells)) return
      const corners = [
        [-1.5, -1.5],
        [1.5, -1.5],
        [1.5, 1.5],
        [-1.5, 1.5],
      ].map(([u, v]) => project(u, v))
      return { grid, points, corners, project, score: count - 10 * error }
    }
  }
}

// Reject a crop of a larger repeating pattern, such as keyboard keys,
// when a parallel row AND column continue past the supposed edges. A
// neighboring cube face can look coplanar along one direction in 2D.
function continued(project, grid, cells) {
  let mask = 0
  for (const side of [-2, 2])
    for (const vertical of [false, true]) {
      let count = 0
      for (const k of [-1, 0, 1]) {
        const [x, y] = vertical ? project(side, k) : project(k, side)
        if (cells.some((p, i) => !grid.includes(i) && distance(p, p.x - x, p.y - y) < 0.035)) count++
      }
      if (count >= 2) mask |= vertical ? 1 : 2
    }
  return mask === 3
}
