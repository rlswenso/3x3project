// Sticker-space print plus a moving, additive window reflection. Positions
// are in cubies. Render through the camera rays before quantization/noise.
import { renderFree } from './free-fixture.js'

const views = [
  [0, 90],
  [90, 0],
  [0, 0],
  [0, -90],
  [-90, 0],
  [180, 0],
]
const plastic = [
  [238, 237, 233],
  [188, 27, 39],
  [24, 171, 91],
  [238, 218, 33],
  [245, 113, 21],
  [21, 88, 193],
]

export function printedView(
  state,
  face,
  t,
  {
    size = 100,
    roll = 15,
    shape = 'bars',
    ink = [23, 64, 191],
    offset = 0,
    scale = 1,
    exposure = 1,
    cast = 0,
    reflection = 'spot',
    finger = false,
    seed = 1,
  } = {},
) {
  const [yaw, pitch] = views[face]
  const gains = [1 + cast, 1, 1 - cast]
  const palette = plastic.map((rgb) => rgb.map((v, i) => Math.round(v * gains[i] * exposure)))
  const x = 280 + 3 * t,
    y = 166 + 7 * Math.sin(t / 5)
  function paintCenter(id, u, v) {
    if (id !== face) return
    const a = (u - offset) / scale,
      b = v / scale
    const mark =
      shape === 'bars'
        ? Math.abs(a) < 0.24 && Math.abs(Math.abs(b) - 0.16) < 0.038
        : shape === 'ring'
          ? Math.abs(Math.hypot(a, b) - 0.21) < 0.042
          : shape === 'cross'
            ? Math.min(Math.abs(a), Math.abs(b)) < 0.04 && Math.max(Math.abs(a), Math.abs(b)) < 0.225
            : false
    const color = mark ? ink : palette[id]
    const dx = u - 0.15 - 0.033 * Math.sin(t / 3),
      dy = v + 0.35 * dx
    const shine =
      reflection === 'spot'
        ? 84 * Math.exp(-((dx / 0.098) ** 2 + (dy / 0.086) ** 2))
        : reflection === 'band'
          ? 289 * Math.exp(-((dx / 0.108) ** 2 + (dy / 0.31) ** 2))
          : reflection === 'wash'
            ? 275
            : 0
    return color.map((c) => c + shine)
  }
  const data = renderFree(state, {
    yaw: yaw + 6 * Math.cos(t / 5),
    pitch: pitch + 7 * Math.sin(t / 4),
    roll: roll + t * 1.9,
    x,
    y,
    size: size + t * 0.35,
    seed: seed + t,
    noise: 3,
    palette,
    paintCenter,
  })
  if (finger) {
    // Obscure an edge of the center and extend across the neighboring stickers.
    for (let j = 0; j < 360; j++)
      for (let i = 0; i < 640; i++)
        if (((i - x - size * 0.27) / (size * 0.36)) ** 2 + ((j - y - 3) / (size * 0.135)) ** 2 < 1)
          data.set([176, 124, 92], 4 * (640 * j + i))
  }
  return data
}
