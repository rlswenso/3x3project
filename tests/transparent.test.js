// Recorded pictures can carry transparency. A transparent picture drawn onto
// a used canvas leaves the last one in place. On an empty canvas a faint cube
// comes back at almost full color, because reading divides the alpha out. In
// both cases a hidden cube would seem to rest in view.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EncodedPacketSink, Input, InputVideoTrack, VideoSampleSink } from '../vendor/mediabunny.js'
import { decodeSolve } from '../src/offline/decoder/video.js'
import { solveClip } from './fixtures/solve-clip.js'

// The pixels of a browser canvas for pictures drawn at their own size: 8 bits
// with the color already multiplied by the alpha, and divided again to read.
// Each read is noted, so two runs can be compared picture by picture.
let reads = []
class Canvas {
  #size = {}
  constructor(width, height) {
    // Sealed, so using any other canvas state fails here.
    this.context = Object.seal({
      fillStyle: '',
      fillRect: (...rect) => {
        this.#whole(rect)
        const [, digits] = this.context.fillStyle.match(/^#([\da-f]{3,4})$/)
        const color = [...digits.padEnd(4, 'f')].map((digit) => 17 * parseInt(digit, 16))
        for (let i = 0; i < this.pixels.length; i += 4) this.#blend(i, color, 0)
      },
      drawImage: (frame, ...args) => {
        const { data, displayWidth, displayHeight } = frame
        const [x, y, w, h, ...rect] =
          args.length === 8 ? args : [0, 0, displayWidth, displayHeight, ...args]
        this.#whole(rect)
        assert.deepEqual([w, h], [this.width, this.height], 'this canvas does not scale')
        for (let i = 0; i < this.pixels.length; i += 4) {
          const [column, row] = [(i / 4) % w, Math.floor(i / 4 / w)]
          this.#blend(i, data, 4 * ((y + row) * displayWidth + x + column))
        }
      },
      getImageData: (...rect) => {
        this.#whole(rect)
        const data = this.pixels.map((v, i, all) =>
          (i & 3) === 3 ? v : Math.round((v * 255) / (all[i | 3] || 255)),
        )
        reads.push(this.width + 'x' + this.height + ' ' + createHash('sha1').update(data).digest('hex'))
        return { data }
      },
    })
    Object.assign(this, { width, height })
  }
  #whole(rect) {
    assert.deepEqual(rect, [0, 0, this.width, this.height])
  }
  #blend(i, source, from) {
    const alpha = source[from + 3]
    for (let c = 0; c < 4; c++)
      this.pixels[i + c] =
        (c === 3 ? alpha : Math.round((source[from + c] * alpha) / 255)) +
        Math.round((this.pixels[i + c] * (255 - alpha)) / 255)
  }
  // Setting either side empties the canvas and resets its state.
  #resize(size) {
    Object.assign(this.#size, size)
    this.pixels = new Uint8ClampedArray(4 * (this.width * this.height || 0))
    this.context.fillStyle = '#000'
  }
  get width() {
    return this.#size.width
  }
  set width(width) {
    this.#resize({ width })
  }
  get height() {
    return this.#size.height
  }
  set height(height) {
    this.#resize({ height })
  }
  getContext() {
    return this.context
  }
}

const { width, height, render, initialState, colors } = solveClip({ seed: 101, turns: 1 })
const cube = render(0)
const options = { initialState, colors, startMs: 500, endMs: 1500, source: 'manual' }
const step = 1 / 30
const count = 54
// The picture at each time in seconds: pixels in full rows, `across` wide.
const clip = (picture, across = width) => {
  const samples = Array.from({ length: count }, (_, i) => {
    const data = picture(i * step)
    const frame = { data, displayWidth: across, displayHeight: data.length / across / 4, close() {} }
    return {
      timestamp: i * step,
      microsecondTimestamp: Math.round(i * step * 1e6),
      toVideoFrame: () => frame,
      close() {},
    }
  })
  return Object.assign(new Blob(['clip']), { samples })
}
// The cube rests, is hidden from 800 to 1200 ms, and rests again.
const hidden = (data) => clip((at) => (at > 0.8 && at < 1.2 ? data : cube))

// Only the parts that need a real file and a browser's decoder are replaced.
const track = (samples) =>
  Object.assign(Object.create(InputVideoTrack.prototype), {
    samples,
    getCodec: async () => 'vp8',
    canDecode: async () => true,
    getFirstTimestampOrNull: async () => 0,
    getDisplayWidth: async () => width,
    getDisplayHeight: async () => height,
    getRotation: async () => 0,
  })
Input.prototype.canRead = async () => true
Input.prototype.getPrimaryVideoTrack = async function () {
  return track(this.source._blob.samples)
}
EncodedPacketSink.prototype.getPacket = async () => ({ timestamp: (count - 1) * step, duration: step })
VideoSampleSink.prototype.samples = async function* () {
  yield* this._track.samples
}
globalThis.VideoDecoder ??= class {}
globalThis.OffscreenCanvas = Canvas
globalThis.self = { postMessage() {} }
// This one expects to be inside a worker as soon as it loads.
const { reconstructVideo } = await import('../src/offline/worker.js')

const faint = (alpha, data = cube) => data.map((v, i) => ((i & 3) === 3 ? alpha : v))
// What a viewer sees of it on black, as an opaque picture.
const dim = (alpha, data = cube) =>
  data.map((v, i) => ((i & 3) === 3 ? 255 : Math.round((v * alpha) / 255)))
const run = async (result) => {
  reads = []
  return { result: await result(), reads }
}
const search = (video, crop) =>
  run(async () => {
    const settings = { states: 60, width: 10, cameras: 8 }
    return (await decodeSolve(video, options, settings, crop)).trace
  })
const reading = (video, crop) => run(async () => (await reconstructVideo(video, options, crop)).log.events)

test('an opaque cube at rest is read without a loss', async () => {
  assert.deepEqual((await search(hidden(cube))).result.blind, [])
  assert.deepEqual(
    (await reading(hidden(cube))).result.map((e) => e.type),
    ['pose', 'finish'],
  )
})

for (const alpha of [0, 1, 3, 60]) {
  test(`a cube at alpha ${alpha} of 255 is searched as it looks on black`, async () => {
    const found = await search(hidden(faint(alpha)))
    assert.deepEqual(found, await search(hidden(dim(alpha))))
    // At 60 the dim cube can still be made out.
    if (alpha === 60) return
    const [loss, ...others] = found.result.blind
    assert.ok(loss, 'the hidden cube was read')
    assert.deepEqual(others, [])
    assert.ok(
      loss.from > 750 && loss.from <= 834 && loss.to >= 1166 && loss.to < 1250,
      JSON.stringify(loss),
    )
  })

  test(`a cube at alpha ${alpha} of 255 opens a gap in the first reading`, async () => {
    const found = await reading(hidden(faint(alpha)))
    assert.deepEqual(found, await reading(hidden(dim(alpha))))
    const events = found.result
    assert.deepEqual(
      events.map((e) => e.type),
      ['pose', 'gap', 'finish'],
      'the hidden cube was read',
    )
    assert.ok(events[1].atMs >= 266 && events[1].atMs <= 367, String(events[1].atMs))
    assert.equal(events[2].verified, false)
  })
}

// Both readers draw on a canvas that has just been sized, and is empty.
for (const [name, read] of Object.entries({ search, reading })) {
  test(`${name}: a faint first picture is read as it looks on black`, async () => {
    const video = (data) => clip((at) => (at < 0.1 ? data : cube))
    assert.deepEqual(await read(video(faint(3))), await read(video(dim(3))))
  })

  test(`${name}: a faint picture of a new size is read as it looks on black`, async () => {
    const half = cube.subarray(0, cube.length / 2)
    const video = (data) => clip((at) => (at < 0.8 ? cube : data))
    const found = await read(video(faint(3, half)))
    assert.deepEqual(found, await read(video(dim(3, half))))
    const sizes = new Set(found.reads.map((r) => r.split(' ')[0]))
    assert.deepEqual([...sizes], [`${width}x${height}`, `${width}x${height / 2}`])
  })

  test(`${name}: only the cropped part of a faint picture is read`, async () => {
    const [left, top, across, down] = [24, 10, width + 40, height + 30]
    const framed = (data) => {
      const all = new Uint8ClampedArray(4 * across * down).fill(255)
      for (let y = 0; y < height; y++)
        all.set(data.subarray(4 * y * width, 4 * (y + 1) * width), 4 * ((top + y) * across + left))
      return all
    }
    const [seen, covered] = [framed(cube), framed(faint(3))]
    const video = clip((at) => (at > 0.8 && at < 1.2 ? covered : seen), across)
    assert.deepEqual(await read(video, () => [left, top, width, height]), await read(hidden(dim(3))))
  })
}
