// Deterministic synthetic camera stressor. Render at double resolution and
// downsample shallow grooves, then add defocus, a lighting gradient, a busy
// background and sensor noise. No camera input or retained frames.
import { renderFree } from './free-fixture.js'

export function degrade(
  state,
  {
    width = 640,
    height = 360,
    size = 103,
    x = width / 2,
    y = height / 2,
    seam = 0.017,
    shadow = 0.54,
    blur = 2,
    noise = 7,
    seed = 3,
    cover = false,
    logo = false,
    ...options
  } = {},
) {
  const params = { ...options, width: width * 2, height: height * 2, size: size * 2, x: x * 2, y: y * 2 }
  const solid = renderFree(state, { ...params, seam: 0 })
  const sharp = renderFree(state, { ...params, seam })
  const data = new Uint8ClampedArray(width * height * 4)
  let random = seed
  const next = () => (random = (Math.imul(random, 1664525) + 1013904223) >>> 0) / 2147483648 - 1
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const p = 4 * (j * width + i)
      const at = 8 * (2 * j * width + i)
      data[p + 3] = 255
      if ((solid[at] === 78 && solid[at + 1] === 82 && solid[at + 2] === 89) || cover) {
        const shine = 12 * Math.sin(i / 9 + j / 17) + 8 * Math.cos(j / 5) + next() * 18
        const skin =
          ((i - x + size * 0.49) / (size * 0.26)) ** 2 + ((j - y - size * 0.57) / (size * 0.51)) ** 2 < 1
        const bg = skin ? [182, 124, 100] : [97, 95, 92]
        for (let c = 0; c < 3; c++) data[p + c] = bg[c] + shine
        continue
      }
      const dark = logo && Math.abs(i - x) < size * 0.096 && Math.abs(j - y) < size * 0.087
      const factor = 0.82 + (0.17 * (i - x)) / size
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (const q of [at, at + 4, at + width * 8, at + width * 8 + 4]) {
          // Blue and green stickers can also have a red channel of 10.
          const groove = sharp[q] === 10 && sharp[q + 1] === 10 && sharp[q + 2] === 12
          sum += solid[q + c] * (groove ? 1 - shadow : 1)
        }
        data[p + c] = dark ? 20 : (factor * sum) / 4
      }
    }
  for (let n = 0; n < blur; n++) {
    const temp = data.slice()
    for (let i = width * 4; i < data.length - width * 4; i++) {
      data[i] = (temp[i - 4] + 2 * temp[i] + temp[i + 4]) / 4
    }
    temp.set(data)
    for (let i = width * 4; i < data.length - width * 4; i++) {
      data[i] = (temp[i - width * 4] + 2 * temp[i] + temp[i + width * 4]) / 4
    }
  }
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] += next() * noise
  return data
}
