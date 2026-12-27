// Color statistics for one recording. Every pixel gets a log-likelihood ratio
// for each sticker color against everything else in the picture, including
// hands. Occlusion then lowers the evidence instead of contradicting it.
export const LEVELS = 32
const CELLS = LEVELS ** 3
const LOW = -4
const HIGH = 5
// Samples it takes before observed colors outweigh the scanned palette.
const PRIOR = 1500

// Exposure along the color, plus a neutral highlight. Both vary between the
// faces of one cube under a single lamp.
const gains = [0.34, 0.42, 0.51, 0.61, 0.72, 0.84, 0.96, 1.08, 1.2, 1.33]
const gainWeights = gains.map((g) => Math.exp(-0.5 * (Math.log(g / 0.92) / 0.34) ** 2))
const glare = [0, 14, 34, 62]
const glareWeights = [1, 0.4, 0.16, 0.06]

export function sticker(mean, spread = 1) {
  const density = new Float32Array(CELLS)
  let total = 0
  for (const [i, g] of gains.entries())
    for (const [j, h] of glare.entries()) {
      const [r, gr, b] = mean.map((v) => Math.min(252, v * g + h))
      const sigma = (8 + 0.055 * g * Math.max(...mean)) * spread
      const weight = (gainWeights[i] * glareWeights[j]) / sigma ** 3
      const reach = 3 * sigma
      const range = (v) => [
        Math.max(0, Math.ceil((v - reach - 4) / 8)),
        Math.min(LEVELS - 1, Math.floor((v + reach - 4) / 8)),
      ]
      const [r0, r1] = range(r)
      const [g0, g1] = range(gr)
      const [b0, b1] = range(b)
      for (let x = r0; x <= r1; x++)
        for (let y = g0; y <= g1; y++)
          for (let z = b0; z <= b1; z++) {
            const d = (x * 8 + 4 - r) ** 2 + (y * 8 + 4 - gr) ** 2 + (z * 8 + 4 - b) ** 2
            const p = weight * Math.exp((-0.5 * d) / sigma ** 2)
            density[(x * LEVELS + y) * LEVELS + z] += p
            total += p
          }
    }
  for (let i = 0; i < CELLS; i++) density[i] /= total
  return density
}

function smooth(cells) {
  for (const step of [1, LEVELS, LEVELS * LEVELS]) {
    const from = cells.slice()
    for (let i = 0; i < CELLS; i++) {
      const at = Math.floor(i / step) % LEVELS
      cells[i] = (2 * from[i] + from[at ? i - step : i] + from[at < LEVELS - 1 ? i + step : i]) / 4
    }
  }
}

export class Appearance {
  constructor(colors) {
    this.background = new Float32Array(CELLS)
    this.count = 0
    this.table = new Float32Array(CELLS * 6)
    this.priors = colors.map((mean) => sticker(mean))
    this.seen = colors.map(() => new Float32Array(CELLS))
    this.weights = new Float64Array(6)
  }

  // Learn from a sticker whose place is settled. A pixel counts toward its
  // color only as far as it already looks like it. The rest is a hand.
  credit(cell, color) {
    const like = Math.exp(this.table[6 * cell + color])
    const own = (0.8 * like) / (0.8 * like + 0.2)
    this.seen[color][cell] += own
    this.weights[color] += own
    this.background[cell] += 1 - own
    this.count += 1 - own
    return own
  }

  // Hands and table around the cube, sampled from a stored crop.
  surround(crop, { x, y, s }) {
    const far = (3 * s) ** 2
    for (let i = 7; i < crop.cells.length; i += 41) {
      const px = crop.x + (i % crop.w)
      const py = crop.y + Math.floor(i / crop.w)
      if ((px - x) ** 2 + (py - y) ** 2 < far) continue
      this.background[crop.cells[i]] += 0.25
      this.count += 0.25
    }
  }

  // Older light and grips slowly lose their say.
  fade(rate) {
    for (let c = 0; c < 6; c++) {
      for (let i = 0; i < CELLS; i++) this.seen[c][i] *= rate
      this.weights[c] *= rate
    }
  }

  // Count colors away from the cube. A hand resting beside it belongs here.
  observe({ data, width, height }, exclude, step = 3) {
    for (let y = 1; y < height; y += step)
      for (let x = 1 + (y % 2); x < width; x += step) {
        if (exclude && (x - exclude.x) ** 2 + (y - exclude.y) ** 2 < exclude.radius ** 2) continue
        const i = 4 * (y * width + x)
        this.background[((data[i] >> 3) * LEVELS + (data[i + 1] >> 3)) * LEVELS + (data[i + 2] >> 3)]++
        this.count++
      }
  }

  // Blend a uniform floor so an unfamiliar color never counts as proof.
  build(floor = 0.12) {
    const bg = this.background.slice()
    smooth(bg)
    smooth(bg)
    const total = Math.max(1, this.count)
    this.priors.forEach((prior, c) => {
      const trust = this.weights[c] / (this.weights[c] + PRIOR)
      const own = this.seen[c].slice()
      if (trust) smooth(own)
      const scale = trust / Math.max(1, this.weights[c])
      const p = trust ? prior.map((v, i) => (1 - trust) * v + scale * own[i]) : prior
      for (let i = 0; i < CELLS; i++) {
        const other = ((1 - floor) * bg[i]) / total + floor / CELLS
        const ratio = Math.log((p[i] + 1e-9) / other)
        this.table[6 * i + c] = ratio < LOW ? LOW : ratio > HIGH ? HIGH : ratio
      }
    })
    return this
  }
}

/** Average 3×3 neighborhoods and store one color cell index per pixel. */
export function quantize({ data, width, height }, box, out) {
  const cells = out?.length === width * height ? out : new Uint16Array(width * height)
  const [x0, y0, x1, y1] = [
    Math.max(1, Math.floor(box[0])),
    Math.max(1, Math.floor(box[1])),
    Math.min(width - 1, Math.ceil(box[2])),
    Math.min(height - 1, Math.ceil(box[3])),
  ]
  const span = Math.max(0, x1 - x0 + 2)
  const cols = new Uint16Array(span * 3)
  for (let y = y0; y < y1; y++) {
    const row = 4 * (y * width + x0 - 1)
    const up = row - 4 * width
    const dn = row + 4 * width
    for (let i = 0, j = 0; i < span; i++, j += 4)
      for (let c = 0; c < 3; c++) cols[3 * i + c] = data[up + j + c] + data[row + j + c] + data[dn + j + c]
    for (let x = x0, i = 0; x < x1; x++, i += 3) {
      // Divide by 72 to average nine pixels and drop three bits.
      const r = ((cols[i] + cols[i + 3] + cols[i + 6]) * 910) >> 16
      const g = ((cols[i + 1] + cols[i + 4] + cols[i + 7]) * 910) >> 16
      const b = ((cols[i + 2] + cols[i + 5] + cols[i + 8]) * 910) >> 16
      cells[y * width + x] = (r * LEVELS + g) * LEVELS + b
    }
  }
  return cells
}
