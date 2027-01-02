import {
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Output,
  WebMOutputFormat,
} from '../../vendor/mediabunny.js'

// A real container around empty pictures. Only its timeline is read here.
export async function recording(frames = 60) {
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
  const source = new EncodedVideoPacketSource('vp8')
  output.addVideoTrack(source)
  await output.start()
  const decoderConfig = { codec: 'vp8', codedWidth: 640, codedHeight: 360 }
  for (let i = 0; i < frames; i++)
    await source.add(new EncodedPacket(new Uint8Array(20), i ? 'delta' : 'key', i / 30, 1 / 30), {
      decoderConfig,
    })
  await output.finalize()
  return new Blob([output.target.buffer], { type: 'video/webm' })
}
