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
  const glare = clipped >= 17 || (bright >= 12 && chromatic.length >= 3 && chromatic.length < 9)
  const rgb = [0, 1, 2].map(
    (c) => colors.map((value) => value[c]).sort((a, b) => a - b)[colors.length >> 1] ?? 0,
  )
  const consistent = colors.filter((color) =>
    color.every((channel, c) => Math.abs(channel - rgb[c]) < 42),
  ).length
  return { rgb, glare, consistent }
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
      const inner = at(0.29)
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
