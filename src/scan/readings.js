import { FACES } from '../cube.js'
import { distance, feature } from '../vision/colors.js'
import { rotations } from './assembly.js'

const faces = [...FACES]
export const dwellMs = 90
const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Store a short window of sticker measurements, never camera pixels. A bad
// sticker does not discard eight clean ones. A stale reading ages out.
function consensus(samples) {
  const present = samples.filter(Boolean)
  if (!present.length) return null
  const values = present.map(feature)
  let best = []
  for (const c of values) {
    const group = present.filter((_, i) => distance(values[i], c) < 13)
    if (group.length > best.length) best = group
  }
  if (best.length < 2 || best.length * 3 < present.length * 2) return null
  return [0, 1, 2].map((i) => Math.round(best.reduce((sum, c) => sum + c[i], 0) / best.length))
}

function position(grid) {
  if (!grid?.[3] || !grid[5] || !grid[4]) return null
  const [a, b] = grid[3],
    [x, y] = grid[5]
  return { xy: grid[4], span: length(grid[3], grid[5]), theta: Math.atan2(y - b, x - a) }
}

export function align(rgb, reference, points, lastPose) {
  const ranked = rotations(rgb)
    .map((view, turn) => {
      let conflicts = 0,
        shared = 0
      for (let i = 0; i < 9; i++)
        if (view[i] && reference[i]) {
          shared++
          if (distance(feature(view[i]), feature(reference[i])) >= 14) conflicts++
        }
      return { view, turn, conflicts, score: shared - 3 * conflicts }
    })
    .sort((a, b) => b.score - a.score)
  // If colors are symmetric, different fingers can obscure a different
  // corner every frame. Prefer measured spatial continuity when it agrees
  // with all directly comparable stickers, never to override color conflict.
  if (lastPose && points?.length === 9) {
    const grids = rotations(points)
    const stable = ranked.find(({ turn, conflicts, score }) => {
      const pos = position(grids[turn])
      return (
        !conflicts &&
        score >= 3 &&
        pos &&
        Math.cos(pos.theta - lastPose.theta) > 0.91 &&
        length(pos.xy, lastPose.xy) < lastPose.span
      )
    })
    if (stable) return stable
  }
  const best = ranked[0]
  best.unique = best.score - ranked[1].score >= 2
  if (best.conflicts > 1 || best.score < 3) return null
  // Only combine samples that agree in all equally plausible rotations.
  const tied = ranked.filter((v) => v.score === best.score)
  if (tied.length > 1)
    best.view = best.view.map((color, i) =>
      color && tied.every((v) => v.view[i] && distance(feature(color), feature(v.view[i])) < 14)
        ? color
        : null,
    )
  return best
}

export function accumulate(prev, reading, now) {
  const { rgb, links, turns } = reading
  const basis = [...turns][0] ?? 0
  let current = rotations(rgb)[basis]
  let pose = reading.points?.length === 9 ? position(rotations(reading.points)[basis]) : null
  let history = []
  if (prev && now > prev.last && now - prev.last <= 200) {
    const ref = prev.rgb.map((c, i) => c ?? prev.rows.at(-1).rgb[i])
    const match = align(current, ref, links.length ? null : reading.points, prev.pose)
    if (match) {
      // Seven votes span only 50 ms at 120 Hz. Keep enough recent rows
      // to cover the dwell, bounding the quadratic consensus at 24 votes.
      history = prev.rows.filter((row) => now - row.at < 650).slice(-23)
      while (history.length > 6 && now - history[1].at >= dwellMs) history.shift()
      if (links.length && !prev.fixed) {
        history = history.map((row) => ({ ...row, rgb: rotations(row.rgb)[(4 - match.turn) % 4] }))
      } else if (!links.length) {
        current = match.view
        if (pose) pose = position(rotations(reading.points)[match.turn])
      } else if (
        match.turn &&
        match.conflicts === 0 &&
        ref.some((c, i) => c && current[i] && distance(feature(c), feature(current[i])) >= 14)
      )
        history = []
    }
  }
  const rows = [...history, { at: now, rgb: current, links }]
  const fixed = rows.some((row) => row.links.length)
  const confirmed = faces.filter((key) => rows.filter((row) => row.links.includes(key)).length >= 2)
  const mean = current.map((_, i) => consensus(rows.map((row) => row.rgb[i])))
  return {
    rows,
    fixed,
    pose,
    links: confirmed,
    rgb: mean,
    count: rows.length,
    first: rows[0].at,
    last: now,
  }
}

// During one scan the layers must stay fixed. Complementary visits can
// fill a hole only if a unique rotation agrees on at least three other
// stickers plus the center. Both visits must already be stable. A single
// revisit or a symmetric solid-color face cannot resolve hidden positions.
export function combineVisits(earlier, current) {
  if (!earlier || !current.includes(null) || !current[4] || !earlier[4]) return current
  const match = align(earlier, current)
  if (!match?.unique || match.conflicts || match.score < 4) return current
  return current.map((rgb, i) => rgb ?? match.view[i])
}
