import { isWarm, warmAngle, warmPair, warmTint } from './lighting.js'
import { FACES } from '../cube.js'

export const names = ['White', 'Red', 'Green', 'Yellow', 'Orange', 'Blue']

export const DEFAULT = [
  [245, 245, 245],
  [220, 24, 40],
  [16, 170, 85],
  [250, 225, 20],
  [255, 120, 20],
  [25, 85, 220],
]

// A small chromaticity descriptor. Reject dark and ambiguous samples instead
// of assigning every pixel (including fingers and plastic) a forced color.
export function feature([r, g, b]) {
  const hi = Math.max(r, g, b),
    lo = Math.min(r, g, b),
    d = hi - lo
  const sat = d / (hi || 1)
  let hue = !d ? 0 : (hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60
  if (hue < 0) hue += 360
  return {
    hue,
    sat,
    hi,
    rg: (r - g) / (hi || 1),
    bg: (b - g) / (hi || 1),
    yellow: (Math.min(r, g) - b) / (hi || 1),
  }
}

function hueGap(a, b) {
  const h = Math.abs(a.hue - b.hue)
  return Math.min(h, 360 - h)
}

// Hue is unstable near neutral. A yellow reflection can look almost white
// while still having a large deficit of blue relative to red AND green.
export function neutral(sample, white) {
  // Compare the direction of a tint as well as its strength. In cool
  // light a white sticker can be quite blue. A yellow reflection usually
  // has a very different green–blue residual from the neutral reference.
  if (white && sample.sat < 0.35 && sample.hi >= 65) {
    const chromaError = Math.hypot(sample.rg - white.rg, sample.bg - white.bg)
    if (sample.sat >= 0.3 || white.sat >= 0.3)
      return warmTint(white) && warmTint(sample) && chromaError < 0.05
    if (chromaError < 0.082) return true
    if (chromaError > 0.155 && sample.sat > 0.1) return false
  }
  const limit = white ? Math.max(0.12, white.yellow + 0.075) : 0.16
  // Specular highlights often preserve a green or blue cast even when
  // saturation has fallen below the normal chromatic threshold.
  const cool = sample.hue >= 85 && sample.hue < 275
  const cutoff = cool ? Math.min(0.29, Math.max(0.14, (white?.sat ?? 0) + 0.055)) : 0.3
  return sample.sat < cutoff && sample.hi >= 65 && sample.yellow < limit
}

export function distance(a, b) {
  if (a.sat < 0.3 && b.sat < 0.3) return 32 * Math.abs(a.sat - b.sat) + 20 * Math.abs(a.yellow - b.yellow)
  if (warmTint(a) && warmTint(b)) return 150 * Math.hypot(a.rg - b.rg, a.bg - b.bg)
  if (a.sat < 0.35 || b.sat < 0.35) return Infinity
  // Brightness can vary substantially across sides of a cube. Separate
  // chromatic colors by hue first, with saturation and exposure as tiebreakers.
  return hueGap(a, b) + 12 * Math.abs(a.sat - b.sat) + 0.012 * Math.abs(a.hi - b.hi)
}

export function checkPalette(colors) {
  const values = colors.map(feature)
  if (values.some((c) => c.hi < 55)) return 'A center is too dark. Brighten the light or realign.'
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < i; j++) {
      if (warmPair(values[i], values[j]) || warmPair(values[j], values[i])) continue
      if (
        distance(values[i], values[j]) < 13 ||
        (values[i].sat >= 0.35 && values[j].sat >= 0.35 && hueGap(values[i], values[j]) < 12)
      )
        return (
          'Centers ' + FACES[i] + ' and ' + FACES[j] + ' look too similar. Check alignment and lighting.'
        )
    }
  return null
}

export function classifier(colors) {
  const palette = colors.map(feature)
  const white = palette.findIndex((c) => c.sat < 0.3 || warmTint(c))
  const warm = palette
    .map((_, i) => i)
    .filter((i) => isWarm(palette[i]))
    .sort((a, b) => warmAngle(palette[a]) - warmAngle(palette[b]))
  const pair = warm.length === 2 && warmPair(palette[warm[0]], palette[warm[1]])
  const yellow = palette[FACES.indexOf('D')]
  const separateYellow =
    pair &&
    palette.length === FACES.length &&
    yellow.sat >= 0.55 &&
    yellow.hue > 41 &&
    yellow.hue - warmAngle(palette[warm[1]]) >= 18
  const radii = palette.map(
    (c, i) =>
      0.4 * Math.min(...palette.map((other, j) => (j === i || j === white ? Infinity : hueGap(c, other)))),
  )
  return (rgb) => {
    const sample = feature(rgb)
    if (sample.hi < 44) return -1
    if (sample.sat < 0.35)
      return white >= 0 &&
        sample.hi > Math.max(65, palette[white].hi * 0.4) &&
        (neutral(sample, palette[white]) ||
          (sample.hi > 115 && sample.sat < 0.24 && sample.bg > 0.06 && Math.abs(sample.rg) < 0.075))
        ? white
        : -1
    if (pair && isWarm(sample)) {
      const match = pair(sample)
      if (match >= 0) return warm[match]
      // A yellow sticker and its center can straddle the warm hue boundary.
      // Only a close match on both color ratios may continue to the usual
      // six-center margin checks. Preserve every positive red/orange reading.
      if (
        !separateYellow ||
        hueGap(sample, yellow) > 2 ||
        Math.abs(sample.sat - yellow.sat) > 0.05 ||
        Math.hypot(sample.rg - yellow.rg, sample.bg - yellow.bg) > 0.04
      )
        return -1
    }
    let id = -1,
      first = Infinity,
      second = Infinity
    for (let i = 0; i < palette.length; i++) {
      if (i === white) continue
      const target = palette[i]
      const score = distance(sample, target)
      if (score < first) {
        second = first
        first = score
        id = i
      } else if (score < second) second = score
    }
    if (id < 0 || first > 34 || second - first < 6) return -1
    // Near a competing center, require a margin proportional to the
    // measured hue spacing. This rejects intermediate teal and orange-red.
    if (hueGap(sample, palette[id]) > radii[id]) return -1
    return id
  }
}
