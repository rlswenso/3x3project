// A step in *any* color channel can separate adjacent stickers. A dip in
// brightness separates matching pieces on a stickerless cube. Work on the
// connected interiors left between these edges, without keeping an image.
export function interiors(data, width, height, mask) {
  const stride = width * 4
  for (let y = 1; y < height - 1; y++) {
    const end = (y + 1) * width - 1
    for (let i = y * width + 1; i < end; i++) {
      const j = i * 4
      const hi = Math.max(data[j], data[j + 1], data[j + 2])
      if (hi < 46) continue
      const t = 18 + hi * 0.07
      if (
        Math.abs(data[j - 4] - data[j + 4]) > t ||
        Math.abs(data[j - stride] - data[j + stride]) > t ||
        Math.abs(data[j - 3] - data[j + 5]) > t ||
        Math.abs(data[j + 1 - stride] - data[j + 1 + stride]) > t ||
        Math.abs(data[j - 2] - data[j + 6]) > t ||
        Math.abs(data[j + 2 - stride] - data[j + 2 + stride]) > t
      )
        continue
      mask[i] = 1
    }
  }
}

// Shallow grooves between the same plastic colors can leave only very
// faint shadows. Average along each edge to suppress sensor noise before
// lowering the threshold. Only try this second pass for missing faces.
export function weakMask(data, width, height, thin, { mask, raw, smooth }) {
  for (let i = 0; i < raw.length; i++) raw[i] = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]
  // With two clean faces already localized, a remaining narrow side
  // needs edges that are averaged only along the seam to limit erosion.
  if (thin) {
    for (let y = 2; y < height - 2; y++)
      for (let i = y * width + 2; i < (y + 1) * width - 2; i++) {
        const t = 28 + raw[i] * 0.08
        if (raw[i] < 80) continue
        const left = raw[i - 1] + raw[i - 1 - width] + raw[i - 1 + width]
        const right = raw[i + 1] + raw[i + 1 - width] + raw[i + 1 + width]
        const up = raw[i - width] + raw[i - width - 1] + raw[i - width + 1]
        const down = raw[i + width] + raw[i + width - 1] + raw[i + width + 1]
        if (Math.abs(left - right) > t || Math.abs(up - down) > t) continue
        mask[i] = 1
      }

    return
  }
  for (let i = width; i < raw.length - width; i++)
    smooth[i] = raw[i] * 4 + raw[i - 1] + raw[i + 1] + raw[i - width] + raw[i + width]
  for (let y = 2; y < height - 2; y++)
    for (let i = y * width + 2; i < (y + 1) * width - 2; i++) {
      const t = 70 + smooth[i] * 0.012
      if (smooth[i] < 620) continue
      if (
        Math.abs(smooth[i - 1] - smooth[i + 1]) > t ||
        Math.abs(smooth[i - width] - smooth[i + width]) > t
      )
        continue
      mask[i] = 1
    }
}

// Each pass consumes every set mask bit, leaving the next pass a clear mask.
export function components(data, width, height, { mask, queue }, allowHoles = false) {
  const cells = []
  for (let i = width; i < mask.length - width; i++) {
    if (!mask[i]) continue
    mask[i] = 0
    queue[0] = i
    let n = 1
    for (let j = 0; j < n; j++) {
      const p = queue[j]
      if (mask[p - 1]) {
        mask[p - 1] = 0
        queue[n++] = p - 1
      }
      if (mask[p + 1]) {
        mask[p + 1] = 0
        queue[n++] = p + 1
      }
      if (mask[p - width]) {
        mask[p - width] = 0
        queue[n++] = p - width
      }
      if (mask[p + width]) {
        mask[p + width] = 0
        queue[n++] = p + width
      }
    }
    if (n < 14 || n > (width * height) / 8) continue
    // Avoid computing moments for large backgrounds and tiny noise regions.
    let x = 0,
      y = 0,
      xx = 0,
      xy = 0,
      yy = 0
    for (let j = 0; j < n; j++) {
      const p = queue[j]
      const v = Math.floor(p / width),
        u = p - v * width
      x += u
      y += v
      xx += u * u
      xy += u * v
      yy += v * v
    }
    x /= n
    y /= n
    xx = 12 * (xx / n - x * x) + 1
    yy = 12 * (yy / n - y * y) + 1
    xy = 12 * (xy / n - x * y)
    // For a uniformly filled parallelogram, 12 times the covariance equals
    // A * A^T, where A maps the unit square to its two edge vectors.
    const det = xx * yy - xy * xy
    const trace = xx + yy
    const area = Math.sqrt(det)
    // Printed marks and reflections can leave a hole in an otherwise
    // regular tile. Its covariance still describes the surrounding ring.
    // Keep this exception out of the low-contrast pass, where textured
    // backgrounds can easily fragment into small, irregular pieces.
    const ring = allowHoles && n >= 35 && trace <= 4 * area
    if (n < (ring ? 0.43 : 0.62) * area || n > 1.037 * area || det < trace * 6 || trace > 6.6 * area)
      continue
    // Read a pixel that actually belongs to the region. Its geometric
    // center can fall on printed lettering or a highlight.
    const c = 4 * queue[n >> 1]
    const high = Math.max(data[c], data[c + 1], data[c + 2])
    const low = Math.min(data[c], data[c + 1], data[c + 2])
    if (high < 90 && high - low < 24) continue
    cells.push({ x: x + 0.5, y: y + 0.5, area, a: yy / det, b: -xy / det, c: xx / det })
  }
  if (cells.length > 150) cells.sort((a, b) => b.area - a.area).length = 150
  return cells
}
