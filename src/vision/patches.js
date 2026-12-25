function median(samples) {
  return [0, 1, 2].map(
    (c) => samples.map((value) => value[c]).sort((a, b) => a - b)[samples.length >> 1] ?? 0,
  )
}

// A center logo can occupy most of the central sampling square. Check
// separate strips of plastic inside its four edges. A finger crossing
// an edge or an unresolved narrow side must not count as a printed mark.
function perimeter(data, width, height, project) {
  const pixels = new Set()
  const sides = [[], [], [], []]
  for (const [side, [a, b]] of [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ].entries()) {
    for (const r of [0.345, 0.39]) {
      for (const d of [-0.27, -0.135, 0, 0.135, 0.27]) {
        const [x, y] = project(a * r - b * d, b * r + a * d)
        if (x < 0 || y < 0 || x >= width || y >= height) return null
        const i = 4 * (Math.floor(x) + Math.floor(y) * width)
        // Several projected probes can fall on the same camera pixel.
        if (pixels.has(i)) continue
        pixels.add(i)
        sides[side].push([data[i], data[i + 1], data[i + 2]])
      }
    }
  }
  const rgb = median(sides.flat().filter((value) => Math.min(...value) < 249 || Math.max(...value) < 253))
  const hi = Math.max(...rgb)
  if (hi < 65) return null
  let consistent = 0,
    sidesAgree = true,
    neutral = 0,
    colored = 0
  for (const side of sides) {
    let hits = 0
    for (const value of side) {
      const peak = Math.max(...value),
        low = Math.min(...value)
      if (low >= 249 && peak >= 253) continue
      if (peak >= 75 && low > peak * 0.78) neutral++
      if (peak >= 65 && low < peak * 0.62) colored++
      if (value.every((v, i) => Math.abs(v - rgb[i]) < 38)) hits++
    }
    if (hits < 3 || hits < side.length * 0.6) sidesAgree = false
    consistent += hits
  }
  if (!sidesAgree || consistent < 17 || consistent < pixels.size * 0.8) {
    // Mixed edges can mean the mark is too large or reaches an edge.
    // Do not fall back to the solid color of the logo in that case.
    if (neutral >= 4 && colored >= 4) return { rgb, glare: false, consistent: 0 }
    return null
  }
  return {
    rgb,
    consistent: Math.min(25, consistent),
    perimeter: true,
    intact: consistent === pixels.size,
    glare: false,
  }
}

// A small glint among thin strokes can trip the same test as a washed-out
// colored sticker. Override that veto only with an intact four-sided rim
// and a separate majority of the 25 interior probes matching its RGB.
function supportedRim(rim, valid, clipped) {
  if (Math.min(...rim.rgb) <= 0.72 * Math.max(...rim.rgb)) return false
  if (!clipped) return true
  if (!rim.intact || clipped > 3) return false
  return valid.filter((c) => c.every((v, i) => Math.abs(v - rim.rgb[i]) < 38)).length >= 15
}

// Specular reflection adds neutral light to a colored patch and can
// overwhelm its median. Use the chromatic pixels when enough survive,
// and never treat a clipped highlight as a measurement of white.
export function sample(data, width, height, project, k) {
  const valid = [],
    chromatic = []
  let bright = 0,
    clipped = 0
  const u = (k % 3) - 1,
    v = Math.floor(k / 3) - 1
  for (const dx of [-0.31, -0.16, 0, 0.16, 0.31])
    for (const dy of [-0.31, -0.16, 0, 0.16, 0.31]) {
      const [x, y] = project(u + dx, v + dy)
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const i = 4 * (Math.floor(x) + Math.floor(y) * width)
      const rgb = [data[i], data[i + 1], data[i + 2]]
      const hi = Math.max(...rgb),
        lo = Math.min(...rgb)
      if (hi < 47) continue
      if (hi > 222 && lo > 0.79 * hi) bright++
      if (lo >= 249 && hi >= 253) {
        clipped++
        continue
      }
      valid.push(rgb)
      if (lo < hi * 0.67) chromatic.push(rgb)
    }
  const colors = chromatic.length >= 9 && bright >= 4 ? chromatic : valid
  const clippedOut = clipped >= (k === 4 ? 12 : 17)
  const glare = clippedOut || (bright >= 12 && chromatic.length >= 3 && chromatic.length < 9)
  if (k === 4 && !clippedOut) {
    const rim = perimeter(data, width, height, project)
    // Colored ink surrounded by bright neutral plastic can otherwise
    // trip the reflection test or outweigh the actual center color.
    if (rim && (!glare || supportedRim(rim, valid, clipped)))
      return { ...rim, clipped, glint: glare && !!clipped }
    if (bright - clipped >= 4 && chromatic.length >= 3)
      return { rgb: median(valid), glare: true, consistent: 0, clipped }
  }
  const rgb = median(colors)
  const consistent = colors.filter((color) =>
    color.every((channel, c) => Math.abs(channel - rgb[c]) < 42),
  ).length
  return { rgb, glare, consistent, clipped }
}

// Motion blur or a highlight can fragment a sticker interior. A grid
// coordinate is never evidence on its own. Test the actual center color
// against five short profiles across each expected boundary. A change of
// color or a narrow dark groove can establish an edge, even between stickers
// with the same color. A hand covering an edge invalidates the measurement.
export function boundedSticker(data, width, height, project, k, rgb) {
  const u = (k % 3) - 1
  const v = Math.floor(k / 3) - 1
  const brightness = rgb[0] + rgb[1] + rgb[2]
  const peak = Math.max(...rgb)
  if (peak < 65) return false
  const sat = 1 - Math.min(...rgb) / peak
  if (k !== 4 && (sat < 0.28 ? peak < 95 : sat < 0.51)) return false
  function index(x, y) {
    const [px, py] = project(u + x, v + y)
    if (px < 0 || py < 0 || px >= width || py >= height) return -1
    return 4 * (Math.floor(px) + width * Math.floor(py))
  }
  function contrast(i) {
    return Math.max(
      Math.abs(data[i] - rgb[0]),
      Math.abs(data[i + 1] - rgb[1]),
      Math.abs(data[i + 2] - rgb[2]),
    )
  }
  for (const [a, b] of [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ]) {
    let hits = 0,
      grooves = 0
    for (const d of [-0.27, -0.14, 0, 0.14, 0.27]) {
      const at = (r) => index(a * r - b * d, b * r + a * d)
      let inner = at(0.29)
      if (k === 4 && inner >= 0 && contrast(inner) > 34) inner = at(0.36)
      if (inner < 0 || contrast(inner) > 34) continue
      let edge = 0,
        min = Infinity
      for (const r of [0.44, 0.49, 0.54, 0.59]) {
        const i = at(r)
        if (i < 0) continue
        edge = Math.max(edge, contrast(i))
        min = Math.min(min, data[i] + data[i + 1] + data[i + 2])
      }
      if (edge > 30) hits++
      else if (min < brightness - Math.max(18, brightness * 0.065)) grooves++
    }
    if (hits < 3 && hits + grooves < 4) return false
  }
  return true
}
