// Local Chrome smoke test of raw codec chunks, without a container,
// MediaRecorder, a display-rate loop, device access or output files.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { serve } from '../server.js'

const frames = []
let timestamp = 1234567
for (let i = 0; i < 24; i++) {
  frames.push({ timestamp, id: i === 6 ? 5 : i })
  timestamp += i === 11 ? 500000 : [33333, 16667, 8333][i % 3]
}

async function roundTrip({ codec, frames }) {
  const width = 320,
    height = 180
  const config = { codec, width, height, bitrate: 1000000, framerate: 60 }
  const encode = (await VideoEncoder.isConfigSupported(config)).supported
  const decode = (await VideoDecoder.isConfigSupported({ codec, codedWidth: width, codedHeight: height }))
    .supported
  if (!encode || !decode) return { encode, decode }
  const input = new OffscreenCanvas(width, height)
  const ctx = input.getContext('2d')
  const output = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  const actual = [],
    chunks = [],
    errors = []
  const error = (e) => errors.push(e.message)
  const encoder = new VideoEncoder({
    error,
    output: (chunk, meta) => chunks.push({ chunk, config: meta.decoderConfig }),
  })
  const decoder = new VideoDecoder({
    error,
    output(frame) {
      try {
        output.drawImage(frame, 0, 0)
        let id = 0
        for (let bit = 0; bit < 5; bit++)
          if (output.getImageData(bit * 48 + 24, 24, 1, 1).data[0] > 128) id |= 1 << bit
        actual.push({ timestamp: frame.timestamp, id })
      } finally {
        frame.close()
      }
    },
  })
  try {
    encoder.configure(config)
    for (const { timestamp, id } of frames) {
      ctx.fillStyle = 'black'
      ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = 'white'
      for (let bit = 0; bit < 5; bit++) if (id & (1 << bit)) ctx.fillRect(bit * 48, 0, 48, 48)
      const frame = new VideoFrame(input, { timestamp })
      try {
        encoder.encode(frame, { keyFrame: id === 0 })
      } finally {
        frame.close()
      }
    }
    await encoder.flush()
    for (const { chunk, config } of chunks) {
      if (config) decoder.configure(config)
      decoder.decode(chunk)
    }
    await decoder.flush()
    return { encode, decode, actual, errors }
  } finally {
    if (encoder.state !== 'closed') encoder.close()
    if (decoder.state !== 'closed') decoder.close()
  }
}

const server = serve(0)
await once(server, 'listening')
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:' + server.address().port)
  console.log('Chrome', browser.version(), 'synthetic 320×180, raw WebCodecs chunks')
  let completed = 0
  for (const codec of ['vp8', 'avc1.42001f', 'hvc1.1.6.L93.B0']) {
    const result = await page.evaluate(roundTrip, { codec, frames })
    if (!result.actual) {
      console.log(codec, 'skipped', result)
      continue
    }
    assert.deepEqual(result.errors, [], codec)
    assert.deepEqual(result.actual, frames, codec)
    console.log(codec, frames.length, 'frame IDs and timestamps exact')
    completed++
  }
  assert.ok(completed, 'No tested codec completed a round trip')
} finally {
  await browser?.close()
  server.close()
}
