import { FACES } from '../cube.js'
import { classifier, feature } from '../vision/colors.js'

// A fresh view of the same white face can change the calibration of every
// other face during an unrelated repair. Decline the update if it only
// loses white readings. A changed face, new orientation or retry still wins.
export function obscuresWhites(captures, white) {
  const palette = [...FACES].map((key) => captures[key].rgb[4])
  const before = classifier(palette)
  const after = classifier([white, ...palette.slice(1)])
  let lost = false
  for (const key of FACES) {
    if (key === 'U') continue
    for (const rgb of captures[key].rgb) {
      const previous = before(rgb) === 0
      const current = after(rgb) === 0
      if (current && !previous) return false
      if (previous && !current) lost = true
    }
  }
  return lost
}

// White balance can change between visits. Look for other measured white
// stickers with a similar warm cast. Only the original center-based labels
// may corroborate a reading. A newly confirmed sticker cannot support another.
export function confirmWhites(faces, captures, colors) {
  if (!Object.values(faces).some((row) => row.includes('?'))) return faces
  const white = feature(colors[0])
  const yellow = feature(colors[3])
  const span = white.bg - yellow.bg
  if (white.sat >= 0.16 || span < 0.45) return faces

  // A washed-out yellow can be close to white. At the same normalized
  // blue deficit, require more red than a blend of those two centers.
  const excess = (c) => c.rg - white.rg - ((white.bg - c.bg) / span) * (yellow.rg - white.rg)
  const usable = (c) => c.sat < 0.25 && c.hi >= 105 && c.hi < 249 && c.bg < white.bg - 0.02
  const gap = (a, b) => Math.hypot(a.rg - b.rg, a.bg - b.bg)
  const references = []
  for (const [key, row] of Object.entries(faces))
    for (let i = 0; i < 9; i++) {
      if (row[i] !== 'U' || i === 4) continue
      const c = feature(captures[key].rgb[i])
      if (usable(c) && excess(c) > 0.01) references.push(c)
    }
  if (references.length < 2) return faces

  const result = { ...faces }
  for (const [key, row] of Object.entries(faces)) {
    if (!row.includes('?')) continue
    result[key] = [...row]
      .map((label, i) => {
        if (label !== '?' || i === 4) return label
        const c = feature(captures[key].rgb[i])
        if (!usable(c) || c.rg < 0.03 || c.rg > -c.bg || excess(c) < 0.025 || gap(c, white) > 0.15)
          return label
        return references.filter((ref) => gap(ref, c) < 0.082).length >= 2 ? 'U' : label
      })
      .join('')
  }
  return result
}
