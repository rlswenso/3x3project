// Detect square sticker lattices directly in an unmirrored camera image. No
// color scheme, expected face labels, known location or previous frame needed.
import { interiors, weakMask, components } from './regions.js'
import { distance, fitLattices } from './lattice.js'
import { sample, boundedSticker } from './patches.js'
import { junctions, junctionGroups, junctionFace } from './junctions.js'

// The edge filters finish before the flood fill starts. Reuse its 32-bit
// queue as two 16-bit brightness planes, keeping just five bytes per pixel.
function workspace(size) {
  const queue = new Int32Array(size)
  return {
    mask: new Uint8Array(size),
    queue,
    raw: new Uint16Array(queue.buffer, 0, size),
    smooth: new Uint16Array(queue.buffer, size * 2, size),
  }
}

let spare

export function detect(data, width, height) {
  const size = width * height
  const work = spare?.mask.length === size ? spare : workspace(size)
  spare = undefined
  try {
    return detectFrame(data, width, height, work)
  } finally {
    // Only cache empty storage. Clear all three queue views even on error.
    work.mask.fill(0)
    work.queue.fill(0)
    spare = work
  }
}

function inside(corners, [x, y]) {
  return corners.every(([a, b], i) => {
    const [c, d] = corners[(i + 1) % 4]
    return (c - a) * (y - b) > (d - b) * (x - a)
  })
}

function findFaces(cells, data, width, height, weak = false) {
  const fits = fitLattices(cells, width, height)
  // A weak grid can straddle two sides and look more complete than either
  // side alone. When fits compete, rank their actual seams as well as their
  // centroids. Never count a predicted position without image evidence.
  if (weak && fits.length > 1) {
    fits.sort((a, b) => b.score - a.score)
    if (fits.length > 8) fits.length = 8
    for (const fit of fits) {
      const { project } = fit
      let supported = 0
      for (let i = 0; i < 9; i++) {
        const patch = sample(data, width, height, project, i)
        if (
          !patch.glare &&
          patch.consistent >= 17 &&
          boundedSticker(data, width, height, project, i, patch.rgb)
        )
          supported++
      }
      fit.score = 0.45 * fit.score + 0.55 * supported
    }
  }
  fits.sort((a, b) => b.score - a.score)
  return selectFaces(fits)
    .map((fit) => readFace(fit, data, width, height))
    .filter(Boolean)
}

function selectFaces(fits) {
  // Seen squarely along a shared edge, two faces can resemble one 6×3
  // array. Prefer the strongest *set* of disjoint grids to a single fit
  // that straddles their seam. A full grid outweighs several weak ones.
  let chosen = [],
    best = 0
  function search(start, selected, score) {
    if (score > best) {
      chosen = selected
      best = score
    }
    if (selected.length === 3) return
    for (let i = start; i < fits.length; i++) {
      const next = fits[i]
      const weight = next.score ** 3
      if (score + (3 - selected.length) * weight <= best) break
      if (selected.some((f) => next.grid.some((id) => id >= 0 && f.grid.includes(id)))) continue
      search(i + 1, [...selected, next], score + weight)
    }
  }
  search(0, [], 0)
  return chosen
}

function readFace({ grid, points, corners, project }, data, width, height) {
  const samples = points.map((_, k) => sample(data, width, height, project, k))
  const glare = samples.map((s) => s.glare)
  const rgb = samples.map((s) => s.rgb)
  const observed = grid.map((id, i) => id >= 0 && !glare[i] && samples[i].consistent >= 9)
  const bounded = Array(9).fill(false)
  const support = observed.filter(Boolean).length
  if (support >= 6) {
    for (let i = 0; i < 9; i++) {
      if (grid[i] >= 0 || glare[i] || samples[i].consistent < (i === 4 ? 12 : 19)) continue
      if (i === 4 && support < 7 && !samples[i].perimeter) continue
      bounded[i] = boundedSticker(data, width, height, project, i, rgb[i])
      observed[i] = bounded[i]
    }
  }
  // A weak five-cell arrangement on a textured background has many
  // accidental alignments. Demand two independently bounded stickers.
  if (support <= 5) {
    let verified = 0
    for (let i = 0; i < 9 && verified < 2; i++) {
      if (observed[i] && boundedSticker(data, width, height, project, i, rgb[i])) verified++
    }
    if (verified < 2) return null
  }
  const { clipped, glint } = samples[4]
  return {
    points,
    corners,
    observed,
    bounded,
    rgb,
    glare,
    partial: observed.includes(false),
    clipped,
    glint,
  }
}

function detectFrame(data, width, height, work) {
  interiors(data, width, height, work.mask)
  const cells = components(data, width, height, work, true)
  let faces = findFaces(cells, data, width, height)
  const blobs = cells.map((p) => [p.x, p.y])
  if (faces.length < 3 || faces.some((f) => f.partial)) {
    const thin = faces.filter((f) => !f.partial).length >= 2
    weakMask(data, width, height, thin, work)
    const more = components(data, width, height, work)
    const extra = findFaces(more, data, width, height, true)
    // Reserve each physical face only once across passes. Prefer complete
    // grids using the sharper color edges.
    for (const next of extra) {
      const overlaps = (f) =>
        next.points.some((p) => inside(f.corners, p)) || f.points.some((p) => inside(next.corners, p))
      if (
        faces.some(
          (f) => overlaps(f) && f.observed.filter(Boolean).length >= next.observed.filter(Boolean).length,
        )
      )
        continue
      faces = faces.filter((f) => !overlaps(f))
      if (faces.length < 3) faces.push(next)
    }
    // A high-confidence outline and four interior junctions can override
    // a partial or shifted fit straddling two sides. Keep derived lattice
    // coordinates out of the independent motion component list.
    if (faces.filter((f) => !f.partial).length < 2) {
      const recovered = []
      const pins = junctions(data, width, height, work.smooth)
      for (const quad of junctionGroups(pins)) {
        // A complete grid of direct sticker measurements gives better
        // subpixel geometry than extrapolating from the four junctions.
        if (faces.some((f) => !f.partial && inside(f.corners, [quad.cx, quad.cy]))) continue
        const face = junctionFace(quad, data, width, height)
        if (!face) continue
        const overlaps = (f) => inside(face.corners, f.points[4]) || inside(f.corners, face.points[4])
        if (recovered.some(overlaps)) continue
        recovered.push(face)
        faces = faces.filter((f) => !overlaps(f))
        if (faces.length < 3) faces.push(face)
      }
    }
    // Faint grooves can be the only source of motion correspondences.
    for (const face of extra)
      face.points.forEach(([x, y], i) => {
        if (!face.observed[i] || cells.some((q) => distance(q, x - q.x, y - q.y) < 0.04)) return
        const match = more.find((q) => distance(q, x - q.x, y - q.y) < 0.06)
        if (match) blobs.push([match.x, match.y])
      })
  }
  faces.width = width
  faces.height = height
  faces.blobs = blobs
  return faces
}
