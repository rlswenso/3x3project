// Synthetic camera fixture. Ray-cast solid slabs in the cube's original
// coordinates, independently of the app's pose, motion and color models.
const faces = 'URFDLB'
const colors = [
  [245, 245, 245],
  [220, 24, 40],
  [16, 170, 85],
  [250, 225, 20],
  [255, 120, 20],
  [25, 85, 220],
]
const radians = Math.PI / 180

// Pack in native byte order for a single write per pixel.
function pack([r, g, b]) {
  return new Uint32Array(new Uint8ClampedArray([r, g, b, 255]).buffer)[0]
}
const plastic = pack([10, 10, 12])

function surface(x, y, z, stickers, radius, paintCenter) {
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
  } else return plastic // Exposed cut between layers.
  const col = Math.round(u)
  const row = Math.round(v)
  if (Math.abs(u - col) > radius || Math.abs(v - row) > radius) return plastic
  if (paintCenter && !col && !row) {
    const rgb = paintCenter(face, u, v)
    if (rgb) return pack(rgb)
  }
  return stickers[face * 9 + 4 + 3 * row + col]
}

function rotate(vector, axis, angle) {
  // Exact quarter turns keep rays grazing a silhouette on the same pixel.
  const c = Math.abs(Math.cos(angle)) < 1e-14 ? 0 : Math.cos(angle)
  const s = Math.abs(Math.sin(angle)) < 1e-14 ? 0 : Math.sin(angle)
  const a = (axis + 1) % 3,
    b = (axis + 2) % 3
  const out = [...vector]
  out[a] = vector[a] * c - vector[b] * s
  out[b] = vector[a] * s + vector[b] * c
  return out
}

// Merge adjacent stationary or moving layers. A whole rotation needs one
// box, an outer or wide turn two and a middle turn three.
function slabs(action, degrees) {
  const move = action[0] || 'x'
  const axis = 'RLxM'.includes(move) ? 0 : 'UDyE'.includes(move) ? 1 : 2
  const sign = 'LDBME'.includes(move) ? -1 : 1
  const boxes = []
  for (const layer of [-1, 0, 1]) {
    const moving =
      'xyz'.includes(move) ||
      ('MES'.includes(move) ? layer === 0 : layer === sign || (layer === 0 && action.endsWith('w')))
    const angle = moving && action ? sign * degrees * radians : 0
    if (boxes.at(-1)?.angle !== angle) {
      const lo = [-1.5, -1.5, -1.5],
        hi = [1.5, 1.5, 1.5]
      lo[axis] = layer - 0.5
      boxes.push({ lo, hi, axis, angle })
    }
    boxes.at(-1).hi[axis] = layer + 0.5
  }
  return boxes
}

// Compute a tight pixel range per slab by projecting its eight corners.
function bounds(lo, hi, right, down, normal, camera) {
  const { width, height, x, y, scale, depth } = camera
  let left = width,
    top = height,
    end = 0,
    bottom = 0
  for (const a of [lo[0], hi[0]])
    for (const b of [lo[1], hi[1]])
      for (const c of [lo[2], hi[2]]) {
        const dot = (v) => a * v[0] + b * v[1] + c * v[2]
        const magnification = depth / (depth - dot(normal))
        const u = width / 2 + (x - width / 2 + scale * dot(right)) * magnification
        const v = height / 2 + (y - height / 2 + scale * dot(down)) * magnification
        left = Math.min(left, u)
        end = Math.max(end, u)
        top = Math.min(top, v)
        bottom = Math.max(bottom, v)
      }
  return [
    Math.max(0, Math.floor(left)),
    Math.min(width, Math.ceil(end)),
    Math.max(0, Math.floor(top)),
    Math.min(height, Math.ceil(bottom)),
  ]
}

function drawSlab(box, camera, pixels, distances, stickers, radius) {
  const { lo, hi, axis, angle } = box
  const { width, x, y, scale } = camera
  // Invert the layer rotation on the viewing rays, keeping the slab aligned.
  const right = rotate(camera.right, axis, angle)
  const down = rotate(camera.down, axis, angle)
  const normal = rotate(camera.normal, axis, angle)
  const [ox, oy, oz] = rotate(camera.eye, axis, angle)
  const [left, end, top, bottom] = bounds(lo, hi, right, down, normal, camera)
  const [rx, ry, rz] = right,
    [dx, dy, dz] = down
  const [ax, ay, az] = lo,
    [bx, by, bz] = hi
  for (let j = top; j < bottom; j++) {
    const v = (j + 0.5 - y) / scale
    for (let i = left; i < end; i++) {
      const u = (i + 0.5 - x) / scale
      const vx = u * rx + v * dx - ox || 1e-15
      const vy = u * ry + v * dy - oy || 1e-15
      const vz = u * rz + v * dz - oz || 1e-15
      const x0 = (ax - ox) / vx,
        x1 = (bx - ox) / vx
      const y0 = (ay - oy) / vy,
        y1 = (by - oy) / vy
      const z0 = (az - oz) / vz,
        z1 = (bz - oz) / vz
      const enter = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1))
      const exit = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1))
      const index = j * width + i
      if (enter < 0 || enter > exit || (distances && enter >= distances[index])) continue
      if (distances) distances[index] = enter
      pixels[index] = surface(
        ox + enter * vx,
        oy + enter * vy,
        oz + enter * vz,
        stickers,
        radius,
        camera.paintCenter,
      )
    }
  }
}

/**
 * Render canonical URFDLB stickers to a new opaque RGBA frame.
 * x,y locate the projected center. size is the pixel length of three cubies
 * at that depth. The lens stays centered on the image as the cube moves.
 * From straight-on F, positive yaw reveals R and positive pitch reveals U.
 * Roll is clockwise on screen. All angles use degrees. Pass an unsuffixed
 * canonical action (R, Rw, M, x, etc.) with signed degrees, e.g. R at -45.
 * seam is the per-side inset in cubies. noise adds deterministic independent
 * channel jitter in ±RGB levels. Vary seed across frames for temporal noise.
 */
export function renderFree(state, options = {}) {
  const {
    width = 640,
    height = 360,
    x = width / 2,
    y = height / 2,
    size = 135,
    yaw = 28,
    pitch = 22,
    roll = 0,
    action = '',
    degrees = 0,
    palette = colors,
    seam = 0.045,
    background = [78, 82, 89],
    noise = 0,
    seed = 1,
    focal = 0.9 * width,
  } = options
  if (!/^(?:[URFDLB]w?|[xyzMES])?$/.test(action)) throw new RangeError('Unknown fixture action')
  if (!/^[URFDLB]{54}$/.test(state)) throw new RangeError('Expected 54 canonical stickers')
  const scale = size / 3,
    depth = focal / scale
  if (!(scale > 0 && depth > Math.sqrt(6.75))) throw new RangeError('Cube must be in front of the lens')
  const sy = Math.sin(yaw * radians),
    cy = Math.cos(yaw * radians)
  const sp = Math.sin(pitch * radians),
    cp = Math.cos(pitch * radians)
  const sr = Math.sin(roll * radians),
    cr = Math.cos(roll * radians)
  const normal = [sy * cp, sp, cy * cp]
  const right = [cy * cr - sy * sp * sr, cp * sr, -sy * cr - cy * sp * sr]
  const down = [cy * sr + sy * sp * cr, -cp * cr, -sy * sr + cy * sp * cr]
  const eye = normal.map(
    (n, i) => depth * n - ((x - width / 2) * right[i] + (y - height / 2) * down[i]) / scale,
  )
  const camera = {
    width,
    height,
    x,
    y,
    scale,
    depth,
    right,
    down,
    normal,
    eye,
    paintCenter: options.paintCenter,
  }
  const rgba = new Uint8ClampedArray(width * height * 4)
  const pixels = new Uint32Array(rgba.buffer).fill(pack(background))
  const packed = palette.map(pack)
  const stickers = [...state].map((letter) => packed[faces.indexOf(letter)])
  const boxes = slabs(action, degrees)
  const distances = boxes.length > 1 ? new Float32Array(pixels.length).fill(Infinity) : null
  for (const box of boxes) drawSlab(box, camera, pixels, distances, stickers, 0.5 - seam)
  if (noise > 0) {
    let value = seed | 0
    for (let i = 0; i < rgba.length; i += 4)
      for (let c = 0; c < 3; c++) {
        value = (Math.imul(value, 1664525) + 1013904223) >>> 0
        rgba[i + c] += (value / 2147483648 - 1) * noise
      }
  }
  return rgba
}
