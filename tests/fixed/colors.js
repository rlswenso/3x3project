import { classifier } from '../../src/vision/colors.js'
import { GRID, SIZE, guide } from './geometry.js'

function sample(data, x, y, r, offset) {
  const row = Math.floor(y * SIZE) + offset.y,
    col = Math.floor(x * SIZE) + offset.x
  if (row < r || col < r || row >= SIZE - r || col >= SIZE - r) return [0, 0, 0]
  let red = 0,
    green = 0,
    blue = 0
  for (let j = row - r; j <= row + r; j++)
    for (let i = col - r; i <= col + r; i++) {
      const offset = (j * SIZE + i) * 4
      red += data[offset]
      green += data[offset + 1]
      blue += data[offset + 2]
    }
  const count = (2 * r + 1) ** 2
  return [Math.round(red / count), Math.round(green / count), Math.round(blue / count)]
}

// Estimate slight lateral drift from uniformity inside the 27 projected
// tiles. This sees no puzzle state, face labels, expected moves or timing.
// Only adopt a shift for a nearly complete static grid, never chase a strip.
const stencil = guide.map(({ center, outline }) =>
  [
    center,
    ...outline.flatMap((a, i) => {
      const b = outline[(i + 1) % 4]
      return [
        a.map((v, j) => 0.28 * center[j] + 0.72 * v),
        a.map((v, j) => 0.28 * center[j] + 0.36 * (v + b[j])),
      ]
    }),
  ].map(([x, y]) => Math.floor(x * SIZE) + SIZE * Math.floor(y * SIZE)),
)

function register(data, classify, previous) {
  const cache = new Int8Array(SIZE * SIZE).fill(-2)
  const read = (i) => {
    if (cache[i] === -2) cache[i] = classify([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]])
    return cache[i]
  }
  function score(x, y) {
    const shift = y * SIZE + x
    let votes = 0
    for (const ids of stencil) {
      const id = read(ids[0] + shift)
      if (id < 0) continue
      let n = 0
      for (let k = 1; k < ids.length; k++) if (read(ids[k] + shift) === id) n++
      if (n >= 6) votes += n
    }
    return votes
  }
  const base = score(previous.x, previous.y)
  if (base >= 206) return previous
  let best = base,
    pos = previous
  for (const step of [3, 1]) {
    const { x, y } = pos
    const r = step === 3 ? 12 : 1
    for (let dx = -r; dx <= r; dx += step)
      for (let dy = -r; dy <= r; dy += step) {
        if ((!dx && !dy) || Math.abs(x + dx) > 12 || Math.abs(y + dy) > 12) continue
        const n = score(x + dx, y + dy)
        if (n > best) {
          best = n
          pos = { x: x + dx, y: y + dy }
        }
      }
  }
  return best >= 184 && best >= base + 10 ? pos : previous
}

// Discard RGBA with each frame. Retain only the three patch averages for
// user-initiated center calibration and transient class IDs for this call.
export function observe(data, colors, previous = { x: 0, y: 0 }, adjust = false) {
  const classify = classifier(colors)
  const offset = adjust ? register(data, classify, previous) : previous
  const patches = guide.map(({ center: [x, y] }) => sample(data, x, y, 3, offset))
  const grid = new Int8Array(GRID * GRID)
  for (let i = 0; i < grid.length; i++)
    grid[i] = classify(
      sample(data, ((i % GRID) + 0.5) / GRID, (Math.floor(i / GRID) + 0.5) / GRID, 1, offset),
    )
  return { offset, grid, labels: patches.map(classify), centers: [patches[4], patches[13], patches[22]] }
}
