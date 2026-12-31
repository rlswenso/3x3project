// Recorded pictures can carry transparency. A transparent picture drawn onto
// a used canvas leaves the last one in place. On an empty canvas a faint cube
// comes back at almost full color, because reading divides the alpha out. In
// both cases a hidden cube would seem to rest in view.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EncodedPacketSink, Input, InputVideoTrack, VideoSampleSink } from '../vendor/mediabunny.js'
import { decodeSolve } from '../src/offline/decoder/video.js'
import { solveClip } from './fixtures/solve-clip.js'

// The pixels of a browser canvas for pictures drawn at their own size: 8 bits
// with the color already multiplied by the alpha, and divided again to read.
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
    const whole = (...rect) => assert.deepEqual(rect, [0, 0, this.width, this.height])
    return {
      clearRect: (...rect) => {
        whole(...rect)
        sized().fill(0)
      },
      // Nothing sets a color, so this is the default opaque black.
      fillRect: (...rect) => {
        whole(...rect)
        sized().forEach((_, i, below) => (below[i] = i % 4 === 3 ? 255 : 0))
      },
      drawImage: ({ data }, ...rect) => {
        whole(...rect)
        const below = sized()
        for (let i = 0; i < data.length; i++) {
          const alpha = data[i | 3]
          const color = (i & 3) === 3 ? alpha : Math.round((data[i] * alpha) / 255)
          below[i] = color + Math.round((below[i] * (255 - alpha)) / 255)
        }
      },
      getImageData: () => ({
        data: sized().map((v, i, all) => ((i & 3) === 3 ? v : Math.round((v * 255) / (all[i | 3] || 255)))),
      }),
    }
  }
}

const { width, height, render, initialState, colors } = solveClip({ seed: 101, turns: 1 })
const cube = render(0)
const options = { initialState, colors, startMs: 500, endMs: 1500, source: 'manual' }
const step = 1 / 30
const count = 54
// The cube rests, is hidden from 800 to 1200 ms, and rests again.
const clip = (faint) => {
  const samples = Array.from({ length: count }, (_, i) => {
    const data = i * step > 0.8 && i * step < 1.2 ? faint : cube
    return {
      timestamp: i * step,
      microsecondTimestamp: Math.round(i * step * 1e6),
      toVideoFrame: () => ({ data, displayWidth: width, displayHeight: height, close() {} }),
      close() {},
    }
  })
  return Object.assign(new Blob(['clip']), { samples })
}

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

const faint = (alpha) => cube.map((v, i) => ((i & 3) === 3 ? alpha : v))
// What a viewer sees of it on black, as an opaque picture.
const dim = (alpha) => cube.map((v, i) => ((i & 3) === 3 ? 255 : Math.round((v * alpha) / 255)))
const search = async (picture) =>
  (await decodeSolve(clip(picture), options, { states: 60, width: 10, cameras: 8 })).trace
const reading = async (picture) => (await reconstructVideo(clip(picture), options)).log.events

test('an opaque cube at rest is read without a loss', async () => {
  assert.deepEqual((await search(cube)).blind, [])
  assert.deepEqual(
    (await reading(cube)).map((e) => e.type),
    ['pose', 'finish'],
  )
})

for (const alpha of [0, 1, 3, 60]) {
  test(`a cube at alpha ${alpha} of 255 is searched as it looks on black`, async () => {
    const trace = await search(faint(alpha))
    assert.deepEqual(trace, await search(dim(alpha)))
    // At 60 the dim cube can still be made out.
    if (alpha === 60) return
    const [loss, ...others] = trace.blind
    assert.ok(loss, 'the hidden cube was read')
    assert.deepEqual(others, [])
    assert.ok(
      loss.from > 750 && loss.from <= 834 && loss.to >= 1166 && loss.to < 1250,
      JSON.stringify(loss),
    )
  })

  test(`a cube at alpha ${alpha} of 255 opens a gap in the first reading`, async () => {
    const events = await reading(faint(alpha))
    assert.deepEqual(
      events.map((e) => e.type),
      ['pose', 'gap', 'finish'],
      'the hidden cube was read',
    )
    assert.ok(events[1].atMs >= 266 && events[1].atMs <= 367, String(events[1].atMs))
  })
}
