// Recorded pictures can carry transparency. Drawing one onto a canvas that
// still holds the last picture changes nothing, so the cube would seem to
// rest in view while it is hidden. Only the video decoding is replaced here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { solveClip } from './fixtures/solve-clip.js'

// A canvas with real pixels, for pictures drawn at their own size. A fully
// transparent pixel leaves what is below it, as in a browser.
class Canvas {
  constructor(width, height) {
    Object.assign(this, { width, height })
  }
  getContext() {
    let pixels = new Uint8ClampedArray(0)
    const sized = () => {
      const length = 4 * this.width * this.height
      if (pixels.length !== length) pixels = new Uint8ClampedArray(length)
      return pixels
    }
    return {
      clearRect: (x, y, w, h) => {
        assert.deepEqual([x, y, w, h], [0, 0, this.width, this.height])
        sized().fill(0)
      },
      drawImage: ({ data, displayWidth, displayHeight }, x, y, w, h) => {
        assert.deepEqual([x, y, w, h], [0, 0, displayWidth, displayHeight])
        const below = sized()
        for (let i = 0; i < data.length; i += 4) if (data[i + 3]) below.set(data.subarray(i, i + 4), i)
      },
      getImageData: () => ({ data: sized().slice() }),
    }
  }
}

const media = `export async function decode(blob, onFrame) {
  for (const { frame, at } of blob) onFrame(frame, at, blob.at(-1).at)
  return { frames: blob.length }
}
export const decodeRange = () => { throw new Error('Not used here') }`

const { width, height, render, initialState, colors } = solveClip({ seed: 101, turns: 1 })
const cube = { data: render(0), displayWidth: width, displayHeight: height }
const clear = { ...cube, data: new Uint8ClampedArray(cube.data.length) }
const options = { initialState, colors, startMs: 500, endMs: 1500, source: 'manual' }
// The cube rests, is hidden from 800 to 1200 ms, and rests again.
const clip = (hidden) =>
  Array.from({ length: 54 }, (_, i) => ({ at: (i * 100) / 3 })).map(({ at }) => ({
    at,
    frame: hidden && at > 800 && at < 1200 ? clear : cube,
  }))

const hooks = registerHooks({
  load: (url, context, next) =>
    url.endsWith('/src/offline/media.js')
      ? { format: 'module', source: media, shortCircuit: true }
      : next(url, context),
})
globalThis.OffscreenCanvas = Canvas
globalThis.self = { postMessage() {} }
const { decodeSolve } = await import('../src/offline/decoder/video.js')
const { reconstructVideo } = await import('../src/offline/worker.js')
hooks.deregister()

test('a transparent picture hides the cube from the search', async () => {
  const losses = async (hidden) =>
    (await decodeSolve(clip(hidden), options, { states: 60, width: 10, cameras: 8 })).trace.blind
  assert.deepEqual(await losses(false), [])
  const [loss, ...others] = await losses(true)
  assert.ok(loss, 'the previous cube picture was read again')
  assert.deepEqual(others, [])
  assert.ok(loss.from > 750 && loss.from <= 834 && loss.to >= 1166 && loss.to < 1250, JSON.stringify(loss))
})

test('a transparent picture opens a gap in the first reading', async () => {
  const events = async (hidden) => (await reconstructVideo(clip(hidden), options)).log.events
  const types = (list) => list.map((e) => e.type)
  assert.deepEqual(types(await events(false)), ['pose', 'finish'])
  const read = await events(true)
  assert.deepEqual(types(read), ['pose', 'gap', 'finish'], 'the previous cube picture was read again')
  assert.ok(read[1].atMs >= 266 && read[1].atMs <= 367, String(read[1].atMs))
})
