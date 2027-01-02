// The pictures that the benches hand to the searches instead of a video.
import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Average whole blocks when the search asks for a smaller picture. */
export function shrink({ data, displayWidth }, w, h) {
  const n = displayWidth / w
  if (n === 1) return data.slice()
  const out = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < out.length; i++) {
    const at = 4 * n * (Math.floor(i / 4 / w) * displayWidth + (Math.floor(i / 4) % w)) + (i % 4)
    let sum = 0
    for (let k = 0; k < n * n; k++) sum += data[at + 4 * (Math.floor(k / n) * displayWidth + (k % n))]
    out[i] = sum / (n * n)
  }
  return out
}

const IN_MEMORY = 512 * 2 ** 20

/**
 * Every picture of a clip, each drawn once. A long clip of large pictures would
 * need gigabytes, so those wait in a temporary file and are read one at a time.
 * The file has no name any more once it is open, so nothing stays behind, even
 * when the run is killed.
 */
export function album({ width, height, times, render }) {
  const size = width * height * 4
  if (size * times.length <= IN_MEMORY) {
    const list = times.map((_, i) => render(i))
    return { get: (i) => list[i], close() {} }
  }
  const folder = mkdtempSync(join(tmpdir(), 'cube-pictures-'))
  const file = openSync(join(folder, 'raw'), 'w+')
  rmSync(folder, { recursive: true })
  const close = () => closeSync(file)
  try {
    for (const i of times.keys()) {
      const data = render(i)
      for (let at = 0; at < size;) at += writeSync(file, data, at, size - at, i * size + at)
    }
  } catch (error) {
    close()
    throw error
  }
  const get = (i) => {
    const data = new Uint8ClampedArray(size)
    for (let at = 0; at < size;) {
      const read = readSync(file, data, at, size - at, i * size + at)
      if (!read) throw Error('The picture file is cut short')
      at += read
    }
    return data
  }
  return { get, close }
}
