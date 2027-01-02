// Fingerprint and time the decoder's searches on generated pictures. The real
// decodeSolve and decodeSpan run in Node; only the video decoder and the canvas
// are replaced. A change meant to be purely faster must keep every fingerprint.
//   node bench/fit.mjs all|quick|check [ROOT]  one line per search, then the totals;
//     check is one short clip of its own, for the test that keeps this script working
//   node bench/fit.mjs calls [ROOT]      record real fitScore and align calls in
//     ROOT, then replay them bit for bit and timed in ROOT and in this checkout
// ROOT is another checkout, this one by default. FIT_CACHE names a directory to
// keep the pictures in. FIT_PROFILE=1 adds the share of time inside fitScore.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { Session } from 'node:inspector/promises'
import nodeModule from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { solveClip } from '../tests/fixtures/solve-clip.js'

// A named import would fail on an older Node before this line could explain why.
const { registerHooks } = nodeModule
if (!registerHooks) {
  console.error('bench/fit.mjs needs Node 22.15 or newer')
  process.exit(1)
}

const [mode, given] = process.argv.slice(2)
if (!['all', 'quick', 'check', 'calls'].includes(mode)) throw Error('Expected all, quick, check or calls')
const here = new URL('../', import.meta.url).href
const root = given ? pathToFileURL(resolve(given)).href + '/' : here
const { FIT_CACHE: cache, FIT_PROFILE: share } = process.env

// Brackets mark a covered turn. Lower case and M are slices or wide turns.
const scripts = ["R U' ( F ) D2", "L' B U R2", "r U' ( M' ) F", "D F2 M U'", "B' ( R2 ) U L", "F R' D' l"]
const plain = (moves) => moves.replace(/[()] /g, '')
const clips = Array.from({ length: 24 }, (_, i) => {
  const size =
    i < 20 ? { width: 480, height: 270, samples: 2 } : { width: 1280, height: 720, samples: 1, scale: 48 }
  const moves = scripts[Math.floor(i / 2) % scripts.length]
  // Two frame rates by two covers by three stages repeat after twelve clips.
  const covered = (i >> 1) % 2 === 0
  const short =
    i < 20
      ? moves
      : moves
          .split(' ')
          .slice(0, covered ? 5 : 2)
          .join(' ')
  return {
    ...size,
    fps: i % 2 ? 60 : 30,
    speed: 1.25,
    seed: 6401 + i,
    moves: covered ? short : plain(short),
    stage: i % 3,
  }
})
// Cubes that cross the border of the picture, and a clip whose pictures are cut
// to fewer rows for a while. They are numbered 24 to 27.
const odd = { samples: 1, speed: 1.25, width: 480, height: 270, fps: 30 }
clips.push(
  { ...odd, height: 160, fps: 60, scale: 30, seed: 7102, moves: "L' ( B ) U R2", stage: 0 },
  { ...odd, width: 200, scale: 29, wobble: 3, shake: 3, seed: 7104, moves: "R2 U' M' F", stage: 2 },
  { ...odd, seed: 7107, moves: "R U' F D2 L", stage: 0, cut: { from: 900, to: 1300, rows: 140 } },
  { ...odd, height: 150, scale: 27, seed: 7101, moves: "R U' F D2", stage: 1 },
)
const chosen = { all: clips.map((_, i) => i), quick: [0, 2, 7, 22, 26], check: [28], calls: [4] }[mode]
// Only for check: a short clip of large pictures, so they are shrunk, with some cut and a span.
const large = { width: 1280, height: 400, samples: 1, scale: 44, fps: 30, speed: 2 }
clips.push({ ...large, seed: 7110, moves: 'R U', stage: 0, cut: { from: 300, to: 500, rows: 360 } })

// Every number counts by its bits, so -0 differs from 0. All NaN are one value.
function fingerprint(value, hash = createHash('sha256')) {
  if (ArrayBuffer.isView(value)) hash.update(value.constructor.name).update(value)
  else if (typeof value === 'number') hash.update(Float64Array.of(Number.isNaN(value) ? NaN : value))
  else if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    hash.update(keys.join() + (Array.isArray(value) ? '[' : '{'))
    for (const k of keys) fingerprint(value[k], hash)
  } else hash.update(typeof value + value)
  return hash
}

globalThis.generatedPictures = {
  async decode({ frames }, onFrame) {
    for (const f of frames) await onFrame(f, f.pts)
  },
  async decodeRange({ frames }, { fromMs, toMs, backward = true }, prepare, use) {
    const inside = frames.filter((f) => f.pts >= fromMs && f.pts < toMs)
    for (const f of backward ? inside.reverse() : inside) await use(prepare(f, f.pts), f.pts)
  },
}
// Average whole blocks when the search asks for a smaller picture.
function shrink({ data, displayWidth }, w, h) {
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
globalThis.OffscreenCanvas = class {
  getContext() {
    let shown
    return {
      // The decoder paints black first. Every picture here is opaque and covers the whole canvas.
      fillRect() {},
      drawImage: (f) => (shown = f),
      getImageData: (x, y, w, h) => ({ data: shrink(shown, w, h) }),
    }
  }
}

// While recording, the search calls fitScore and align through this function.
const calls = { fitScore: [], align: [] }
const views = new Map()
let made = 0
globalThis.recordCall = (real, args) => {
  const [p, view, state, slot, last] = args
  if (!views.has(view)) views.set(view, views.size % 9 === 4 ? structuredClone(view) : null)
  const copy = views.get(view)
  if (!copy || (real.name === 'fitScore' && made++ % 20)) return real(...args)
  const memo = ArrayBuffer.isView(last) ? last.slice() : last
  const result = real(...args)
  calls[real.name].push({ args: [p, copy, state, slot, memo], digest: digest(result, last) })
  return result
}
const digest = (result, last) => fingerprint([result, ArrayBuffer.isView(last) ? last : 0]).digest('hex')
registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const inner = /decoder\/(search|camera)\.js$/.test(context.parentURL)
    const tap = mode === 'calls' && inner && /decoder\/(project|camera)\.js$/.test(found.url)
    return tap ? { ...found, url: found.url + '?tap' } : found
  },
  load(url, context, next) {
    const module = (source) => ({ format: 'module', shortCircuit: true, source })
    if (url.endsWith('/src/offline/media.js'))
      return module('export const { decode, decodeRange } = globalThis.generatedPictures')
    if (!url.endsWith('?tap')) return next(url, context)
    const from = `from '${url.slice(0, -4)}'`
    const name = url.includes('/camera.js') ? 'align' : 'fitScore'
    return module(`export * ${from}
      import { ${name} as real } ${from}
      export const ${name} = (...args) => recordCall(real, args)`)
  },
})
const load = (path, from = root) => import(from + 'src/offline/' + path)
const { decodeSolve, decodeSpan } = await load('decoder/video.js')
const { STAGES, SPAN } = await load('analysis.js')
const { Search } = await load('decoder/search.js')

// Also cover what the worker does not post: the leaders and cameras of every picture.
let pictures
const { record } = Search.prototype
Search.prototype.record = function (...args) {
  record.apply(this, args)
  fingerprint(this.frames.at(-1), pictures)
}

function draw(spec) {
  const clip = solveClip(spec)
  const { width, height, times } = clip
  const size = width * height * 4
  const file = cache && `${cache}/${spec.seed}.raw`
  if (cache && !existsSync(file))
    writeFileSync(file, Buffer.concat(times.map((_, i) => Buffer.from(clip.render(i).buffer))))
  const stored = cache && readFileSync(file)
  const frames = times.map((ms, i) => ({
    pts: ms - times[0],
    data: stored
      ? new Uint8ClampedArray(stored.buffer, stored.byteOffset + i * size, size)
      : clip.render(i),
    displayWidth: width,
    displayHeight: height,
  }))
  const { initialState, finalState, colors, endMs } = clip
  return {
    frames,
    finalState,
    options: { initialState, colors, startMs: -times[0], endMs: endMs - times[0] },
  }
}

const total = createHash('sha256')
const spent = {}
async function run(name, kind, search, frames, options, settings) {
  pictures = createHash('sha256')
  const session = new Session()
  if (share) {
    session.connect()
    await session.post('Profiler.enable')
    await session.post('Profiler.start')
  }
  const before = process.cpuUsage()
  const result = await search({ frames }, options, settings, null)
  const { user, system } = process.cpuUsage(before)
  let inside = ''
  if (share) {
    const { nodes, samples } = (await session.post('Profiler.stop')).profile
    // A camera near the border is scored by a function that fitScore calls: count that too.
    const own = new Set()
    const add = (n) => !own.has(n.id) && (own.add(n.id), n.children?.forEach((id) => add(byId.get(id))))
    const byId = new Map(nodes.map((n) => [n.id, n]))
    // In calls mode the recorder wraps fitScore under the same name: leave its own time out.
    const real = ({ functionName, url }) => functionName === 'fitScore' && !url.endsWith('?tap')
    nodes.filter((n) => real(n.callFrame)).forEach(add)
    inside = ` fitScore ${Math.round((100 * samples.filter((id) => own.has(id)).length) / samples.length)}%`
    session.disconnect()
  }
  // The times differ from run to run. The pace also holds numbers of its own.
  const { wallMs, pace, ...posted } = result
  if (!(wallMs > 0)) throw Error('The search did not finish')
  const hash = fingerprint([posted, pictures.digest('hex')]).digest('hex')
  total.update(hash)
  const ms = (user + system) / 1000
  const sum = (spent[kind] ??= { ms: 0, pictures: 0 })
  sum.ms += ms
  sum.pictures += result.frames
  const turns = result.trace.steps.length
  console.log(
    `${name} ${kind} ${result.frames} pictures ${turns} turns ${(ms / result.frames).toFixed(1)} ms${inside} ${hash}`,
  )
  return result
}

for (const id of chosen) {
  const { stage, cut, ...spec } = clips[id]
  const { frames, finalState, options } = draw(spec)
  for (const f of cut ? frames.filter((f) => f.pts > cut.from && f.pts < cut.to) : [])
    Object.assign(f, { displayHeight: cut.rows, data: f.data.subarray(0, 4 * spec.width * cut.rows) })
  for (const backward of [false, true]) {
    const name = `${id} ${spec.width}x${spec.height}-${spec.fps}${spec.moves.includes('(') ? ' covered' : ''} ${backward ? 'backward' : 'forward'}`
    const settings = { ...STAGES[stage], backward }
    const { trace, learned } = await run(
      name,
      'stage' + (stage + 1),
      decodeSolve,
      frames,
      options,
      settings,
    )
    if ((id % 5 !== 2 && mode !== 'check') || mode === 'calls') continue
    // Search half a second again from the first resting view this search found.
    const camera = trace.rests.at(backward ? -1 : 0)
    const [fromMs, toMs] = backward ? [camera.atMs - 500, camera.atMs] : [camera.atMs, camera.atMs + 500]
    const state = backward ? finalState : options.initialState
    const span = { state, camera, learned: structuredClone(learned), fromMs, toMs }
    await run(name, 'span', decodeSpan, frames, options, { ...SPAN, backward, span })
  }
}
for (const [kind, { ms, pictures }] of Object.entries(spent))
  console.log(`${kind}: ${pictures} pictures, ${(ms / pictures).toFixed(2)} ms CPU per picture`)
console.log('all searches', total.digest('hex'))

if (mode === 'calls') {
  // A query gives fresh copies of the modules, without the recorder in between.
  const sides = {}
  for (const [side, from] of Object.entries({ recorded: root, here })) {
    const { fitScore } = await load('decoder/project.js?plain', from)
    const { align } = await load('decoder/camera.js?plain', from)
    sides[side] = { fitScore, align }
  }
  for (const [name, list] of Object.entries(calls)) {
    const times = { recorded: [], here: [] }
    let wrong = 0
    for (let round = 0; round < 15; round++)
      for (const side of Object.keys(sides)) {
        const inputs = list.map(({ args }) =>
          args.map((a, k) => (k === 4 && ArrayBuffer.isView(a) ? a.slice() : a)),
        )
        const call = sides[side][name]
        const began = process.cpuUsage()
        const results = inputs.map((args) => call(...args))
        times[side].push(process.cpuUsage(began).user / list.length)
        if (!round) results.forEach((r, i) => (wrong += digest(r, inputs[i][4]) !== list[i].digest))
      }
    const [was, now] = Object.values(times).map((t) => t.sort((a, b) => a - b)[7])
    console.log(
      `${name}: ${list.length} calls, ${wrong} differ, ${was.toFixed(2)} -> ${now.toFixed(2)} us, x${(was / now).toFixed(2)}`,
    )
    if (wrong) process.exitCode = 1
  }
}
