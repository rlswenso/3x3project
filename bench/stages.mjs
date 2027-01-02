// Count the pictures that every search stage reads. The real coordinator, join
// and searches run in Node on raw generated pictures. Only the video decoder and
// the canvas are replaced. One search at a time and no progress reports, so a
// run always gives the same log and the same counts, however busy the machine is.
import nodeModule from 'node:module'
import { pathToFileURL } from 'node:url'
import { solveClip } from '../tests/fixtures/solve-clip.js'
import { album, shrink } from './pictures.mjs'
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

// Whole solves as the app records them, of about 30 s. Quick turns in groups with
// a look at the cube in between. All three have the same script and the same
// turning speeds. They take minutes to hours, so they only run when named.
const full = {
  ...{ width: 1280, height: 720, fps: 60, scale: 48, samples: 2 },
  ...{ seed: 1303, turns: 50, speed: 1.4, thinkMs: 900, detail: true },
}
export const fullCases = {
  'full-clean': full,
  // Out of the picture for 0.6 s after the last turn, then at rest, solved, close to
  // where it was. With dropShift 1 it lands on the desk, too far for the backward search.
  'full-drop': { ...full, dropMs: 600, dropShift: 0.2 },
  // Three turns in a row in the middle are covered. Both searches lose the cube there.
  'full-hard': { ...full, coverAt: 0.5, coverSteps: 3 },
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
        getImageData: (x, y, w, h) => ({
          data: shown.displayWidth === w ? shown.data : shrink(shown, w, h),
        }),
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
  // The searches use at most 1280, half of that to find the resting cube, and
  // even sides. The canvas here can only halve.
  const { width: w = 640, height: h = 360 } = spec
  const large = Math.max(w, h) === 1280 && w % 4 === 0 && h % 4 === 0
  if (!large && (Math.max(w, h) > 640 || w % 2 || h % 2))
    throw Error(`Pictures of ${w} x ${h} are not supported: use even sides of at most 640, or 1280`)
  const searched = {}
  const failed = []
  const timed = []
  const clip = solveClip(spec)
  // The report calls covers and drops out of sight, so the cube must really be hidden.
  // The arm reaches 7.1 units from the middle of the cube towards the camera, which has to
  // be further away. From there no corner is seen more than 4 units from the middle.
  const { covers, drop, cameras } = clip
  if ((covers.length || drop) && cameras.some((c) => c.s > 0.11 * w))
    throw Error('The cube is too large to be hidden')
  const gone = ({ y, s }, i) => clip.times[i] > drop.from && clip.times[i] < drop.to && y - 4 * s > h
  if (drop && !cameras.some(gone)) throw Error('The dropped cube never leaves the picture')
  const drawing = performance.now()
  const all = album(clip)
  const drawMs = performance.now() - drawing
  let readMs = 0
  const { initialState, colors, endMs, width, height, times } = clip
  const startMs = -times[0]
  const options = { initialState, colors, startMs, endMs: endMs + startMs, source: 'automatic' }
  if (spec.detail) options.profileSearch = true
  const frames = times.map((ms, i) => ({
    ...{ pts: ms + startMs, displayWidth: width, displayHeight: height },
    get data() {
      const began = performance.now()
      const data = all.get(i)
      readMs += performance.now() - began
      return data
    },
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
        const name = settings.span ? 'spans' : 'stage ' + (analysis.stage + 1)
        // A backward search is started after the forward one of its stage has ended
        // only if it needs the state that one found. The app then waits as well.
        const waited = !settings.span && timed.some((t) => t.name === name && t.direction === 'forward')
        queue = queue.then(async () => {
          if (worker.ended) return
          // The limit of the app would end a long clip at a point that depends on this
          // machine, and here the two searches of a pair do not run side by side.
          clearTimeout(analysis.timer)
          const [cpu, reading, began] = [process.cpuUsage(), readMs, performance.now()]
          const search = settings.span ? decodeSpan : decodeSolve
          const data = await search({ frames }, options, settings).catch((error) => ({
            error: error?.message || String(error) || 'failed',
          }))
          const spentMs = performance.now() - began - (readMs - reading)
          // A search that failed did not read all it was meant to: say so, do not count it.
          if (data.error) failed.push(name + ': ' + data.error)
          ;(searched[name] ??= []).push(data.error ? null : drawn.size)
          const { user, system } = process.cpuUsage(cpu)
          const run = { name, direction: settings.backward ? 'backward' : 'forward', pictures: drawn.size }
          Object.assign(run, { failed: !!data.error, waited, seconds: spentMs / 1000 })
          run.cpuSeconds = (user + system) / 1e6
          timed.push({ ...run, pace: data.pace, profile: data.profile })
          if (spec.detail) console.error(new Date().toTimeString().slice(0, 8), searchLine(timed.at(-1)))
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
  }).finally(all.close)
  const { log, stats } = result
  const { join, joins } = stats.decoder ?? {}
  return { clip, log, searched, failed, timed, drawMs, join, joins, score: score(log, clip) }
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

const searchLine = ({ name, direction, pictures, failed, seconds, cpuSeconds, pace, profile }) => {
  const total = `${name} ${direction}: ${pictures} pictures, ${failed ? 'failed after ' : ''}${seconds.toFixed(1)} s, ${cpuSeconds.toFixed(1)} s CPU`
  if (!pace) return total
  const each = pace.ms.map((ms, i) => Math.round(ms / Math.max(1, pace.frames[i])))
  const { candidates, steps } = profile
  return `${total}, by tenth: ${each.join(' ')} ms per picture, ${pace.kept.join(' ')} states kept, ${pace.held.join(' ')} held, ${Math.round(candidates / Math.max(1, steps))} candidates per picture`
}

/**
 * How long each stage would take in the app, which runs its two directions side by
 * side. A backward search that waited for the forward one comes on top of the slower.
 */
export function stageSeconds(timed) {
  const names = [...new Set(timed.map((t) => t.name))]
  return names.map((name) => {
    const [together, after] = [false, true].map((waited) =>
      timed.filter((t) => t.name === name && t.waited === waited).map((t) => t.seconds),
    )
    return Math.max(0, ...together) + after.reduce((a, b) => a + b, 0)
  })
}

/** What a whole solve cost, and what the join held after each stage, line by line. */
export function details({ clip, timed, drawMs, joins, log, score }) {
  const lines = []
  const { truth, endMs, drop, covers } = clip
  const lengths = truth.filter((t) => !t.move.endsWith('2')).map((t) => t.to - t.from)
  const quick = lengths.filter((ms) => ms <= 80)
  const fast = quick.length
    ? `${quick.length} quarter turns of ${Math.round(Math.min(...quick))} to 80 ms`
    : 'no quarter turn of 80 ms or less'
  lines.push(
    `   ${(endMs / 1000).toFixed(1)} s, ${truth.length} turns, ${fast}, drawn in ${Math.round(drawMs / 1000)} s`,
  )
  for (const { from, to } of drop ? [...covers, drop] : covers) {
    const hidden = truth.filter((t) => t.to > from && t.from < to).map((t) => t.move)
    lines.push(
      `   out of sight ${Math.round(from)} to ${Math.round(to)} ms: ${hidden.join(' ') || 'no turn'}`,
    )
  }
  for (const run of timed) lines.push('   ' + searchLine(run))
  // The searches take turns here. Spans run between the stages, so leave those out.
  if (!timed.some((t) => t.name === 'spans')) {
    const each = stageSeconds(timed).map((s) => Math.round(s) + ' s')
    lines.push(`   each stage with its directions side by side: ${each.join(', ')}`)
  }
  for (const { stage, after, confirmed, gaps, verified, firstRejected, dropped } of joins) {
    const why = firstRejected
      ? `, first refused join ${firstRejected.reason} after ${firstRejected.index} groups of turns, ${firstRejected.fromMs} to ${firstRejected.toMs} ms`
      : ''
    const { runs, turns, voided, fromMs, toMs, list } = dropped
    const rivals = list.filter((r) => r.rival).length
    const left = runs ? ` from ${fromMs} to ${toMs} ms, ${rivals} of the runs beside logged turns` : ''
    lines.push(
      `   after stage ${stage} ${after}: ${confirmed} turns, ${gaps} gaps, verified ${verified}${why}; left out ${turns} agreed turns in ${runs} runs${left}, ${voided} voided`,
    )
  }
  const { right, visible, missed, silent, wrong, gaps } = score.ordered
  const { verified } = log.events.at(-1)
  lines.push(
    `   log: ${right} of ${visible} turns right, ${missed} missing in ${gaps} gaps, ${silent} missing without a gap, ${wrong} wrong, ${score.recoveryErrors} wrong states, verified ${verified}`,
  )
  return lines
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = process.argv.slice(2)
  for (const name of names.length ? names : Object.keys(stageCases)) {
    const known = { ...stageCases, ...fullCases }
    const { case: base, ...rest } = known[name] ? { case: name } : JSON.parse(name)
    if (base && !known[base]) throw Error('Unknown case ' + base)
    const spec = { ...known[base], ...rest }
    const result = await stages(spec)
    const { clip, log, searched, failed, score } = result
    const { ordered, recoveryErrors: wrongStates } = score
    const { silent: missing, wrong } = ordered
    console.log(name, '|', clip.script, '|', clip.times.length, 'pictures')
    console.log('  ', line(log))
    console.log('  ', JSON.stringify(searched), JSON.stringify({ missing, wrong, wrongStates }))
    for (const text of lostLines(result)) console.log('  ', text)
    if (spec.detail) for (const text of details(result)) console.log(text)
    for (const error of failed) console.log('   search failed,', error)
    if (failed.length) process.exitCode = 1
  }
}
