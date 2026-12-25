// Additional evidence for a known, stationary desk cube in direct light.
// Only used before timing. Never adapt the scan or classify a moving layer.
import { FACES, indistinguishableTurn } from '../cube.js'
import { normals } from '../geometry.js'
import { coords, sampler } from '../tracking/evidence.js'
import { pixel, surfaceFacing } from '../tracking/pose.js'
import { feature } from '../vision/colors.js'

const orange = FACES.indexOf('L')
const yellow = FACES.indexOf('D')

// A clipped patch provides no label. A vivid amber patch between the
// calibrated clusters needs a second reference on this same face.
function patch(frame, camera, classify, index, expected) {
  const { data, width, height } = frame
  let hits = 0,
    conflicts = 0,
    clipped = 0,
    amber = 0,
    lemon = 0
  for (const v of coords[index]) {
    const [x, y] = pixel(camera, v)
    if (x < 0 || x >= width || y < 0 || y >= height) return null
    const at = 4 * (Math.floor(y) * width + Math.floor(x))
    const r = data[at],
      g = data[at + 1],
      b = data[at + 2]
    if (Math.min(r, g, b) >= 249 && Math.max(r, g, b) >= 253) {
      clipped++
      continue
    }
    const color = classify([r, g, b])
    if (color === expected) hits++
    else if (color >= 0) conflicts++
    if (
      (color === yellow || color < 0) &&
      g >= 235 &&
      r >= 235 &&
      b <= 0.7 * Math.min(r, g) &&
      g >= 0.94 * r
    )
      lemon++
    if (r >= 242 && b <= 0.08 * r && g >= 0.63 * r && g <= 0.76 * r && (color === orange || color < 0))
      amber++
  }
  return { hits, conflicts, clipped, amber, lemon }
}

export function deskEvidence(frame, camera, classify, labels, colors) {
  if (!camera || camera.count !== 2 || camera.provisional || camera.contour || !(camera.error < 0.06))
    return false
  const valid = []
  const orangeHue = feature(colors[orange]).hue
  const yellowHue = feature(colors[yellow]).hue
  const separated =
    orangeHue >= 15 &&
    orangeHue <= 34 &&
    yellowHue >= 55 &&
    yellowHue <= 70 &&
    feature(colors[0]).yellow < 0.16
  const read = sampler(frame, classify)
  let sides = 0
  for (const [face, normal] of normals.entries()) {
    if (surfaceFacing(camera, normal) < 0.14) continue
    sides++
    const before = valid.length
    const warm = []
    const pale = []
    let brightYellow = false
    for (let i = face * 9; i < face * 9 + 9; i++) {
      const sample = patch(frame, camera, classify, i, labels[i])
      if (!sample) return false
      const { hits, conflicts, clipped, amber, lemon } = sample
      const hidden = read.hidden(...pixel(camera, coords[i][0]), 0.18 * camera.s)
      if (i % 9 === 4) {
        if (hidden || (hits < 4 && !read.center(camera, face))) return false
        valid.push(i)
      } else if (hits >= 4 && !hidden) valid.push(i)
      else if (conflicts || (hidden && clipped < 4)) return false
      else if (amber >= 4 && (labels[i] === orange || labels[i] === yellow)) warm.push(i)
      else if (lemon >= 4 && labels[i] === yellow) pale.push(i)
      else if (clipped < 4) return false
      if (lemon >= 4 && hits >= 4 && !hidden) brightYellow = true
    }
    // Require another, unambiguous yellow on this plane before using
    // either cluster. Bright yellow retains a substantial blue deficit.
    if (brightYellow && separated) {
      if (warm.some((i) => labels[i] !== orange)) return false
      valid.push(...warm, ...pale)
    }
    if (valid.length - before < 4) return false
  }
  return sides >= 2 && valid.length >= sides * 9 - 5 && !indistinguishableTurn(labels, valid)
}
