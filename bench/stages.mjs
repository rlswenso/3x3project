// Count the pictures that every search stage reads. The real coordinator, join
// and searches run in Node on raw generated pictures. Only the video decoder and
// the canvas are replaced. One search at a time and no progress reports, so a
// run always gives the same log and the same counts, however busy the machine is.
import nodeModule from 'node:module'
import { pathToFileURL } from 'node:url'
import { solveClip } from '../tests/fixtures/solve-clip.js'
import { score } from './score.mjs'

// A named import would fail on an older Node before this line could explain why.
const { registerHooks } = nodeModule
if (!registerHooks) {
  console.error('bench/stages.mjs needs Node 22.15 or newer')
  process.exit(1)
}

const small = { width: 480, height: 270, samples: 2, fps: 30 }
// The turn in brackets is covered, so the first pair of searches leaves a gap there.
export const stageCases = {
  start: { ...small, seed: 1201, moves: "( R ) U F' L D2 R' U B' R F2" },
  middle: { ...small, seed: 1202, moves: "R U F' L ( D2 ) R' U B' R F2" },
  end: { ...small, seed: 1203, moves: "R U F' L D2 R' U B' ( R ) F2" },
}

const pictures = {
  async decode({ frames }, onFrame) {
    for (const f of frames) await onFrame(f, f.pts)
  },
  async decodeRange({ frames }, { fromMs, toMs, backward = true }, prepare, use) {
    const inside = frames.filter((f) => f.pts >= fromMs && f.pts < toMs)
    for (const f of backward ? inside.reverse() : inside) await use(prepare(f, f.pts), f.pts)
  },
}

// Every picture that the running search has drawn. Its own count starts later,
// once it has located the resting cube.
const drawn = new Set()

let loaded
export const modules = () => (loaded ??= load())
async function load() {
  globalThis.generatedPictures = pictures
  globalThis.OffscreenCanvas = class {
    getContext() {
      let shown
      return {
        // The decoder paints black first. Every picture here is opaque and covers the whole canvas.
        fillRect() {},
        drawImage: (frame) => drawn.add((shown = frame)),
        getImageData: () => ({ data: shown.data }),
      }
    }
  }
  const source = 'export const { decode, decodeRange } = globalThis.generatedPictures'
  registerHooks({
    load: (url, context, next) =>
      url.endsWith('/src/offline/media.js')
        ? { format: 'module', shortCircuit: true, source }
        : next(url, context),
  })
  return {
    ...(await import('../src/offline/analysis.js')),
    ...(await import('../src/offline/decoder/video.js')),
  }
}

// The search settings are shared, so runs take turns even when started together.
let turn = Promise.resolve()
export function stages(spec, observe) {
  const result = turn.then(() => one(spec, observe))
  turn = result.catch(() => {})
  return result
}

async function one(spec, observe = () => {}) {
  const { Analysis, STAGES, SPAN, decodeSolve, decodeSpan } = await modules()
  // A weaker first pair, or weaker spans, leave gaps without covering the cube.
  // The settings are shared objects: put them back, so one run cannot leak into the next.
  const before = [{ ...STAGES[0] }, { ...SPAN }]
  Object.assign(STAGES[0], spec.first)
  Object.assign(SPAN, spec.again)
  try {
    return await run(spec, observe, { Analysis, decodeSolve, decodeSpan })
  } finally {
    for (const [target, saved] of [
      [STAGES[0], before[0]],
      [SPAN, before[1]],
    ]) {
      for (const key of Object.keys(target)) delete target[key]
      Object.assign(target, saved)
    }
  }
}

async function run(spec, observe, { Analysis, decodeSolve, decodeSpan }) {
  // The canvas here cannot resize. The searches shrink a side over 640 and round to even sides.
  const { width: w = 640, height: h = 360 } = spec
  if (Math.max(w, h) > 640 || w % 2 || h % 2)
    throw Error(`Pictures of ${w} x ${h} are not supported: use even sides of at most 640`)
  const searched = {}
  const failed = []
  const clip = solveClip(spec)
  const { initialState, colors, endMs, width, height, times } = clip
  const startMs = -times[0]
  const options = { initialState, colors, startMs, endMs: endMs + startMs, source: 'automatic' }
  const frames = times.map((ms, i) => ({
    ...{ pts: ms + startMs, data: clip.render(i), displayWidth: width, displayHeight: height },
  }))
  const elapsedMs = Math.round(endMs)
  const lost = [
    { type: 'pose', pose: 'URFDLB', rotation: null, atMs: 0 },
    { type: 'gap', reason: 'Not read', lastConfirmedIndex: 0, atMs: 0 },
    { type: 'finish', source: 'automatic', verified: false, atMs: elapsedMs },
  ]
  let queue = Promise.resolve()
  let first = true
  const result = await new Promise((resolve, reject) => {
    const analysis = new Analysis(() => {
      const worker = { terminate: () => (worker.ended = true) }
      worker.postMessage = (message) => {
        // A real worker gets a copy. A resumed search changes what it was given.
        const settings = structuredClone(message.settings)
        if (first) {
          // The frame-by-frame reader is not measured here. It leaves one gap.
          first = false
          const log = { initialState, elapsedMs, events: lost }
          return queueMicrotask(() => worker.onmessage({ data: { log, stats: {}, media: {} } }))
        }
        queue = queue.then(async () => {
          if (worker.ended) return
          const search = settings.span ? decodeSpan : decodeSolve
          const data = await search({ frames }, options, settings).catch((error) => ({
            error: error?.message || String(error) || 'failed',
          }))
          const name = settings.span ? 'spans' : 'stage ' + (analysis.stage + 1)
          // A search that failed did not read all it was meant to: say so, do not count it.
          if (data.error) failed.push(name + ': ' + data.error)
          ;(searched[name] ??= []).push(data.error ? null : drawn.size)
          // Counted: let go of the pictures now, not when the next search starts.
          drawn.clear()
          observe({ settings, data, analysis })
          if (!worker.ended) worker.onmessage({ data: structuredClone(data) })
        })
        queue.catch((error) => {
          analysis.terminate()
          reject(error)
        })
      }
      return worker
    })
    analysis.onmessage = ({ data }) => data.progress == null && resolve(data)
    analysis.postMessage({ blob: { frames }, options })
  })
  const { log, stats } = result
  const { join, joins } = stats.decoder ?? {}
  return { clip, log, searched, failed, join, joins, score: score(log, clip) }
}

// What each join point left out without a word, and then every item at the end.
export const lostLines = ({ joins, join }) => [
  ...joins.map(
    ({ stage, after, lost: { voided, unpaired, pairs } }) =>
      `after stage ${stage} ${after}: ${voided} voided, ${unpaired} not paired, ${pairs} pairs dropped`,
  ),
  ...['voided', 'unpaired', 'pairs'].flatMap((kind) =>
    join.lost[kind].list.map((item) => `${kind} ${JSON.stringify(item)}`),
  ),
]

export const line = ({ events }) =>
  events
    .filter((e) => e.type !== 'pose')
    .map((e) => (e.type === 'finish' ? 'verified ' + e.verified : (e.move ?? e.type) + '@' + e.atMs))
    .join(' ')

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = process.argv.slice(2)
  for (const name of names.length ? names : Object.keys(stageCases)) {
    const spec = stageCases[name] ?? JSON.parse(name)
    const result = await stages(spec)
    const { clip, log, searched, failed, score } = result
    const { ordered, recoveryErrors: wrongStates } = score
    const { silent: missing, wrong } = ordered
    console.log(name, '|', clip.script, '|', clip.times.length, 'pictures')
    console.log('  ', line(log))
    console.log('  ', JSON.stringify(searched), JSON.stringify({ missing, wrong, wrongStates }))
    for (const text of lostLines(result)) console.log('  ', text)
    for (const error of failed) console.log('   search failed,', error)
    if (failed.length) process.exitCode = 1
  }
}
