// Dark grooves between stickers. Colors say which sticker is where, seams say
// exactly how the layers line up, even where neighbors share one color.
import { pixel } from '../../tracking/pose.js'
import { edgeProbes, visibleStickers } from './project.js'

const KINDS = 24

/** Store how much darker each pixel is than its surroundings, in KINDS steps. */
export function grooves({ data, width, height }, box, radius, spare) {
  const out = spare?.length === width * height ? spare : new Uint8Array(width * height)
  const x0 = Math.max(0, Math.floor(box[0]))
  const y0 = Math.max(0, Math.floor(box[1]))
  const x1 = Math.min(width, Math.ceil(box[2]))
  const y1 = Math.min(height, Math.ceil(box[3]))
  const w = x1 - x0
  const h = y1 - y0
  if (w < 8 || h < 8) return out
  const light = new Float32Array(w * h)
  const sums = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    let i = 4 * ((y + y0) * width + x0)
    for (let x = 0; x < w; x++, i += 4) {
      // The strongest channel separates a groove from any sticker color.
      const v = Math.max(data[i], data[i + 1], data[i + 2])
      light[y * w + x] = v
      row += v
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row
    }
  }
  const dip = new Uint8Array(w * h)
  const n = Math.max(2, Math.round(radius))
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - n)
    const b = Math.min(h, y + n + 1)
    for (let x = 0; x < w; x++) {
      const c = Math.max(0, x - n)
      const d = Math.min(w, x + n + 1)
      const mean =
        (sums[b * (w + 1) + d] - sums[a * (w + 1) + d] - sums[b * (w + 1) + c] + sums[a * (w + 1) + c]) /
        ((b - a) * (d - c))
      const ratio = (mean - light[y * w + x]) / (mean + 12)
      dip[y * w + x] = Math.max(0, Math.min(KINDS - 1, Math.floor((ratio + 0.12) * 40)))
    }
  }
  // Accept a groove one pixel away from its predicted position.
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      out[(y + y0) * width + x + x0] = Math.max(dip[i], dip[i - 1], dip[i + 1], dip[i - w], dip[i + w])
    }
  return out
}

/** Learn this cube's seams from views whose camera is already verified. */
export class SeamModel {
  constructor() {
    this.on = new Float64Array(KINDS)
    this.off = new Float64Array(KINDS)
    this.table = new Float32Array(KINDS)
  }

  observe(map, camera, list = visibleStickers(camera), crop = null) {
    const { w, h } = camera
    const at = (v) => {
      const [x, y] = pixel(camera, v)
      if (x <= 1 || y <= 1 || x >= w - 1 || y >= h - 1) return -1
      if (!crop) return map[(y | 0) * w + (x | 0)]
      const at = ((y | 0) - crop.y) * crop.w + (x | 0) - crop.x
      return x >= crop.x && x < crop.x + crop.w && at >= 0 && at < map.length ? map[at] : -1
    }
    for (const sticker of list) {
      for (const v of edgeProbes(sticker, 0.5)) {
        const kind = at(v)
        if (kind >= 0) this.on[kind]++
      }
      // Compare with sticker interiors, where a misaligned seam would land.
      for (const reach of [0.12, 0.24])
        for (const v of edgeProbes(sticker, reach)) {
          const kind = at(v)
          if (kind >= 0) this.off[kind]++
        }
    }
  }

  build() {
    const blend = (list) => {
      let copy = [...list].map((v) => v + 0.5)
      for (let n = 0; n < 2; n++)
        copy = copy.map((v, i) => (copy[Math.max(0, i - 1)] + 2 * v + copy[Math.min(KINDS - 1, i + 1)]) / 4)
      const total = copy.reduce((a, b) => a + b)
      return copy.map((v) => (0.94 * v) / total + 0.06 / KINDS)
    }
    const on = blend(this.on)
    const off = blend(this.off)
    this.table = Float32Array.from(on, (v, i) => Math.max(-2.5, Math.min(2.5, Math.log(v / off[i]))))
    return this
  }
}
