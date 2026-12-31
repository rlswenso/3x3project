import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { diagnostics, readAttempt } from '../src/offline/diagnostics.js'
import { inspect } from '../src/offline/media.js'
import { Solve } from '../src/offline/session.js'
import {
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Output,
  WebMOutputFormat,
} from '../vendor/mediabunny.js'

const state = turn(SOLVED, 'R')

// A real container around empty pictures. Only its timeline is read here.
async function recording(frames = 60) {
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

// Everything in finish() is real except the recorder, the worker and the
// browser's answer that it can decode the codec.
async function attempt(t, { decodable = true, lift = true } = {}) {
  const workers = []
  const fakes = {
    Worker: class {
      constructor() {
        workers.push(this)
      }
      postMessage(job) {
        this.job = job
      }
      terminate() {
        this.stopped = true
      }
    },
    VideoDecoder: class {
      static isConfigSupported = async () => ({ supported: decodable })
    },
  }
  for (const [name, value] of Object.entries(fakes)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    t.after(() => (original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]))
  }
  const blob = await recording()
  // Whether each redraw offers the diagnostics file.
  const offered = []
  const s = new Solve({ state, pose: FACES, source: 'scan' }, () => offered.push(s.savable))
  t.after(() => s.close())
  s.trackSettings = { width: 640, height: 360, frameRate: 30, resizeMode: 'none' }
  s.capture = { stop: async () => blob, discard() {} }
  Object.assign(s, { phase: 'running', start: 1000, startMs: 400, method: 'automatic' })
  if (lift) await s.finish(2500, 'automatic')
  else Object.assign(s, { phase: 'ready', start: null, startMs: undefined, method: undefined, epoch: 600 })
  return { s, blob, workers, offered }
}
const settled = async (s) => {
  for (let i = 0; !s.media && i < 20; i++) await new Promise((done) => setTimeout(done, 5))
}
const saved = (s) => JSON.parse(JSON.stringify(diagnostics(s)))

test('a pair saved during analysis reopens as the same attempt as the pair saved afterwards', async (t) => {
  const { s, blob, workers, offered } = await attempt(t)
  assert.equal(offered.at(-1), false)
  await settled(s)
  assert.equal(s.phase, 'analysis')
  // The page has to redraw by itself: no progress message has come yet.
  assert.equal(offered.at(-1), true)
  const early = saved(s)
  const info = await inspect(blob)
  const reopened = readAttempt(early, info)
  assert.deepEqual([reopened.startMs, reopened.endMs], [400, 1900])
  assert.equal(reopened.source, 'automatic')
  assert.equal(early.events, undefined)
  assert.equal(early.analysis, null)
  // Dimensions, codec and clock only. Nothing about the device or the picture.
  assert.deepEqual(Object.keys(early.recording).sort(), [
    'codec',
    'durationMs',
    'firstPtsMs',
    'height',
    'rotation',
    'width',
  ])
  assert.doesNotMatch(JSON.stringify(early), /deviceId|groupId|label|blob:|data:/)

  // The analysis that was running is the one that answers.
  assert.equal(workers.length, 1)
  assert.ok(!workers[0].stopped)
  assert.equal(workers[0].job.blob, blob)
  const media = { ...info, frames: 60, decodedFromMs: 0, fps: 30, maxGapMs: 34, duplicatePts: 0 }
  const events = [
    { type: 'pose', atMs: 0, pose: FACES, rotation: null },
    { type: 'move', atMs: 700, move: "R'" },
    { type: 'finish', atMs: 1500, verified: true },
  ]
  const log = { initialState: state, elapsedMs: 1500, events }
  workers[0].onmessage({ data: { log, media, stats: { moves: 1 }, wallMs: 9 } })
  assert.equal(s.phase, 'review')
  const late = saved(s)
  assert.equal(late.recording.frames, 60)
  assert.equal(late.events.length, 3)
  assert.deepEqual(readAttempt(late, info), reopened)

  // "Analyze again" starts without the figures of the run before.
  s.analyze()
  const repeated = saved(s)
  assert.deepEqual(repeated.recording, early.recording)
  assert.equal(repeated.analysis, null)
  assert.equal(repeated.processingMs, null)
  assert.deepEqual(readAttempt(repeated, info), reopened)
})

test('no diagnostics file is offered while it could not be reopened or nobody marked the time', async (t) => {
  const missed = await attempt(t, { lift: false })
  const { s, offered } = missed
  // Without a recording the file is a snapshot of the preview.
  assert.equal(s.savable, true)
  const loading = s.markLater()
  assert.equal(s.savable, false)
  await loading
  assert.equal(s.phase, 'trim')
  assert.ok(s.media && !s.imported)
  assert.deepEqual([s.startMs, s.endMs], [0, 2000])
  assert.ok(offered.every((shown) => !shown))
  s.trim(300, 1700)
  assert.equal(s.savable, true)
  const marked = readAttempt(saved(s), await inspect(missed.blob))
  assert.deepEqual([marked.startMs, marked.endMs], [300, 1700])

  // An imported video: the page says it is importing from the first redraw, and
  // no file is offered until the person has marked the interval.
  const other = await attempt(t, { lift: false })
  const states = []
  const imported = new Solve({ state, pose: FACES, source: 'import' }, () =>
    states.push([imported.phase, imported.imported, imported.savable]),
  )
  t.after(() => imported.close())
  await imported.load(other.blob, true)
  assert.deepEqual(states, [
    ['opening', true, false],
    ['trim', true, false],
  ])
  imported.trim(300, 1700)
  assert.equal(imported.savable, true)

  // A finish stamped well after the last picture could not be reopened, so it is not offered.
  const late = await attempt(t, { lift: false })
  Object.assign(late.s, { phase: 'running', start: 1000, startMs: 400, method: 'manual', epoch: 600 })
  await late.s.finish(2700, 'manual')
  await settled(late.s)
  assert.deepEqual([late.s.startMs, late.s.endMs, late.s.media.durationMs], [400, 2100, 2000])
  assert.equal(late.s.savable, false)
  assert.throws(() => readAttempt(saved(late.s), late.s.media), /set-down/)

  const unreadable = await attempt(t, { decodable: false })
  await settled(unreadable.s)
  unreadable.s.cancelAnalysis()
  assert.equal(unreadable.s.phase, 'review')
  assert.ok(unreadable.offered.every((shown) => !shown))
})

test('a stopped or failed analysis still leaves a pair that reopens', async (t) => {
  for (const end of [
    (s) => s.cancelAnalysis(),
    (s, [worker]) => worker.onmessage({ data: { error: 'Could not analyze the video.' } }),
  ]) {
    const { s, blob, workers } = await attempt(t)
    // Before the recording details have been read.
    end(s, workers)
    assert.equal(s.phase, 'review')
    await settled(s)
    assert.equal(s.phase, 'review')
    assert.equal(s.blob, blob)
    assert.equal(readAttempt(saved(s), await inspect(blob)).endMs, 1900)
  }
})

test('reading the recording details never replaces measured ones or outlives the attempt', async (t) => {
  const first = await attempt(t)
  const measured = { ...(await inspect(first.blob)), frames: 60 }
  const again = first.s.readDetails()
  first.s.media = measured
  await again
  assert.equal(first.s.media, measured)

  const second = await attempt(t)
  const drawn = second.offered.length
  second.s.close()
  assert.ok(second.workers[0].stopped)
  await settled(second.s)
  assert.equal(second.s.media, undefined)
  assert.equal(second.offered.length, drawn)

  // An unreadable recording is for the analysis to report.
  const third = await attempt(t, { decodable: false })
  await settled(third.s)
  assert.equal(third.s.phase, 'analysis')
  assert.equal(third.s.media, undefined)
})
