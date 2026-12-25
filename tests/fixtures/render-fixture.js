// Synthetic frames only. Cast a ray through each pixel into three solid slabs.
// This intentionally shares no geometry, permutations or motion code with the app.
const faces = 'URFDLB'
const colors = [
  [245, 245, 245],
  [220, 24, 40],
  [16, 170, 85],
  [250, 225, 20],
  [255, 120, 20],
  [25, 85, 220],
]
const plastic = [10, 10, 12]

// Coordinates of the nearest surface in the *initial* cube frame. Exposed
// interior cuts have no stickers, even during a slice or wide move.
function surface(x, y, z, stickers) {
  let face, u, v
  if (x > 1.499999) {
    face = 1
    u = -z
    v = -y
  } else if (x < -1.499999) {
    face = 4
    u = z
    v = -y
  } else if (y > 1.499999) {
    face = 0
    u = x
    v = z
  } else if (y < -1.499999) {
    face = 3
    u = x
    v = -z
  } else if (z > 1.499999) {
    face = 2
    u = x
    v = -y
  } else if (z < -1.499999) {
    face = 5
    u = -x
    v = -y
  } else return plastic
  const col = Math.round(u)
  const row = Math.round(v)
  if (Math.abs(u - col) > 0.455 || Math.abs(v - row) > 0.455) return plastic
  return stickers[face * 9 + 4 + 3 * row + col]
}

// Rotate the camera inversely to the layer, leaving each slab axis-aligned.
function rotate(vector, axis, radians) {
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  const a = (axis + 1) % 3
  const b = (axis + 2) % 3
  const out = [...vector]
  out[a] = vector[a] * c - vector[b] * s
  out[b] = vector[a] * s + vector[b] * c
  return out
}

/** Input symbols are already in view order. Use signed degrees, e.g. 'R', -45. */
export function renderFrame(viewState, action = '', degrees = 0, size = 180, palette = colors) {
  if (!/^(?:[URFDLB]w?|[xyzMES])?$/.test(action)) throw new RangeError('Unknown fixture action')
  if (!/^[URFDLB]{54}$/.test(viewState)) throw new RangeError('Expected 54 view stickers')
  const stickers = [...viewState].map((symbol) => palette[faces.indexOf(symbol)])
  const rgba = new Uint8ClampedArray(size * size * 4)
  const depth = new Float64Array(size * size).fill(Infinity)
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 34
    rgba[i + 1] = 36
    rgba[i + 2] = 40
    rgba[i + 3] = 255
  }

  const move = action[0] || 'x'
  const axis = 'RLxM'.includes(move) ? 0 : 'UDyE'.includes(move) ? 1 : 2
  const sign = 'LDBME'.includes(move) ? -1 : 1
  const eye = 18 / Math.sqrt(3)
  const right = 5.4 / (size * Math.sqrt(2))
  const down = 5.4 / (size * Math.sqrt(6))
  for (const layer of [-1, 0, 1]) {
    const moving =
      'xyz'.includes(move) ||
      ('MES'.includes(move) ? layer === 0 : layer === sign || (layer === 0 && action.endsWith('w')))
    const angle = moving && action ? (sign * degrees * Math.PI) / 180 : 0
    const [ox, oy, oz] = rotate([eye, eye, eye], axis, angle)
    const [rx, ry, rz] = rotate([right, 0, -right], axis, angle)
    const [dx, dy, dz] = rotate([down, -2 * down, down], axis, angle)
    const lo = [-1.5, -1.5, -1.5]
    const hi = [1.5, 1.5, 1.5]
    lo[axis] = layer - 0.5
    hi[axis] = layer + 0.5
    for (let y = 0; y < size; y++) {
      const v = y + 0.5 - size / 2
      for (let x = 0; x < size; x++) {
        const u = x + 0.5 - size / 2
        const vx = u * rx + v * dx - ox
        const vy = u * ry + v * dy - oy
        const vz = u * rz + v * dz - oz
        const x0 = (lo[0] - ox) / vx,
          x1 = (hi[0] - ox) / vx
        const y0 = (lo[1] - oy) / vy,
          y1 = (hi[1] - oy) / vy
        const z0 = (lo[2] - oz) / vz,
          z1 = (hi[2] - oz) / vz
        const enter = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1))
        const exit = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1))
        const i = y * size + x
        if (enter > exit || enter >= depth[i]) continue
        depth[i] = enter
        const color = surface(ox + enter * vx, oy + enter * vy, oz + enter * vz, stickers)
        rgba[i * 4] = color[0]
        rgba[i * 4 + 1] = color[1]
        rgba[i * 4 + 2] = color[2]
      }
    }
  }
  return rgba
}
