// Drives the real coordinator with scripted searches. The caller decides which
// running search reports next, so every order of arrival can be played.
import { SOLVED, turn } from '../../src/cube.js'
import { Analysis, STAGES } from '../../src/offline/analysis.js'

const FACE = 'URFDLB'
const stageOf = (settings) =>
  STAGES.findLastIndex((s) => Object.entries(s).every(([k, v]) => settings[k] === v)) + 1
// 2F is the forward search of stage 2 and 2B the backward one from a solved
// cube. 2K goes back from the state that a forward search ended in. If that is
// solved too, stage 1 searches back from it again without another lookback.
const nameOf = ({ span, backward, finalState, allowLookback, ...settings }) => {
  if (span) return `span${backward ? 'B' : 'F'} ${Math.round(span.fromMs)}-${Math.round(span.toMs)}`
  const stage = stageOf(settings)
  if (!backward) return stage + 'F'
  if (finalState !== SOLVED) return stage + 'K'
  return stage + 'B' + (stage === 1 && !allowLookback ? ' again' : '')
}

// The same search asked twice answers the same, in the same time.
const asked = (name) => name.replace(' again', '')

export const LOST = { error: 'Lost' }
export const UNSEEN = { error: 'The resting cube was never located' }
const inverse = (m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'")
export const startOf = (text) => text.split(' ').reverse().map(inverse).reduce(turn, SOLVED)

/**
 * A finished report with evenly spaced turns and a rest before each of them.
 * As in a real trace, a half turn is two quarter turns, here without a rest
 * between them. Without any turn, the cube rests at idle.
 */
export function report(text, { late = 0, only = () => true, idle = 100, ...rest } = {}) {
  const steps = text
    .split(' ')
    .filter(Boolean)
    .flatMap((m, i) => {
      const from = 100 + i * 200 + late
      const one = { face: FACE.indexOf(m[0]), prime: +m.endsWith("'") }
      if (!m.endsWith('2')) return [{ ...one, from, to: from + 100 }]
      return [0, 50].map((ms) => ({ ...one, from: from + ms, to: from + ms + 50 }))
    })
    .filter(only)
  const end = steps.length ? steps.at(-1).to + 50 : idle
  const rests = steps.map((s, i) => (steps[i - 1]?.to === s.from ? null : { atMs: s.from, camera: i }))
  rests.push({ atMs: end, camera: steps.length })
  return { trace: { steps, rests, poses: [{ atMs: 0, pose: FACE }], ...rest }, learned: 'cube', frames: 9 }
}

export const firstReader = (initialState, type = 'gap') => ({
  log: {
    initialState,
    elapsedMs: 3000,
    events: [
      { type: 'pose', pose: FACE, rotation: null, atMs: 0 },
      ...(type === 'gap' ? [{ type, reason: 'Lost', lastConfirmedIndex: 0, atMs: 40 }] : []),
      { type: 'finish', source: 'manual', verified: false, atMs: 3000 },
    ],
  },
  stats: { moves: 0, gaps: 1 },
})

/**
 * script(name) lists what a search reports, the last entry being its end.
 * pick(running, count) chooses who reports next, or null for the time limit,
 * which falls at pick.limit if that is given. The coordinator's own timer then
 * fires. Without one the run fails. limits lists the delays it asked for.
 * Clock readings are left out of the outcome. They cannot repeat between runs.
 * trail and left show what the coordinator had started and stopped by the time
 * it settled, before anything is cleaned up here. That includes its timer.
 */
export function drive({ text, script, options }, pick, { cores, most } = {}) {
  let clock = 0
  let count = 0
  let peak = 0
  const running = []
  const heard = []
  const trail = []
  const progress = []
  const limits = []
  const timers = new Map()
  const { now } = performance
  const { setTimeout, clearTimeout } = globalThis
  performance.now = () => clock
  globalThis.setTimeout = (run, ms) => {
    timers.set(limits.push(ms), run)
    return limits.length
  }
  globalThis.clearTimeout = (id) => timers.delete(id)
  let result, analysis, settled
  try {
    analysis = new Analysis(() => {
      const worker = {
        postMessage({ settings }) {
          if (!settings) return
          worker.name = nameOf(settings)
          worker.next = 0
          worker.since = clock
          worker.reports = structuredClone(script(asked(worker.name)))
          trail.push('+' + worker.name)
          heard.push({ name: worker.name, next: -1 })
          running.push(worker)
          peak = Math.max(peak, running.length)
        },
        terminate() {
          if (!running.includes(worker)) return
          running.splice(running.indexOf(worker), 1)
          trail.push('-' + worker.name)
        },
      }
      return worker
    }, cores)
    if (most) analysis.most = most
    const { first } = analysis
    analysis.onmessage = ({ data }) => {
      if (data.progress != null) return progress.push([data.stage, data.progress])
      if (result) throw Error('Settled twice')
      result = data
    }
    const initialState = startOf(text)
    const all = { initialState, startMs: 0, endMs: 3000, source: 'manual', ...options }
    analysis.postMessage({ blob: null, options: all })
    first.onmessage({ data: firstReader(initialState) })
    while (!result) {
      const ready = running.filter((w) => w.next < w.reports.length)
      const worker = pick(ready, count++)
      if (!worker) {
        if (Number.isFinite(pick.limit)) clock = pick.limit
        const [[id, run] = []] = timers
        if (!run) throw Error('No time limit is set')
        timers.delete(id)
        run()
        continue
      }
      clock = worker.at ?? clock + 1
      heard.push({ name: worker.name, next: worker.next })
      worker.onmessage({ data: worker.reports[worker.next++] })
    }
    settled = { trail: [...trail], left: running.map((w) => w.name) }
    if (timers.size) settled.left.push('time limit')
  } finally {
    analysis?.terminate()
    performance.now = now
    Object.assign(globalThis, { setTimeout, clearTimeout })
  }
  const { wallMs, ...outcome } = result
  const runs = outcome.stats.decoder?.runs ?? []
  const times = runs.map(({ startMs, lastReportMs, wallMs }) => ({ startMs, lastReportMs, wallMs }))
  for (const run of runs) for (const key of ['startMs', 'lastReportMs', 'wallMs']) delete run[key]
  return { outcome, times, wallMs, heard, progress, peak, limits, ...settled }
}

/** Play every order in which the searches can report. */
export function everyOrder(play) {
  const path = []
  let count = 0
  do {
    let depth = 0
    play((ready) => {
      if (depth === path.length) path.push({ i: 0, of: ready.length })
      return ready[path[depth++].i]
    })
    count++
    while (path.length && path.at(-1).i + 1 >= path.at(-1).of) path.pop()
    if (path.length) path.at(-1).i++
  } while (path.length)
  return count
}

/** Every search takes the time that pace(name) gives between its reports. */
export const byClock = (pace, limit = Infinity) => {
  const due = (w) => w.since + (w.next + 1) * pace(asked(w.name))
  const pick = (ready) => {
    const worker = ready.reduce((a, b) => (a && due(a) <= due(b) ? a : b), null)
    if (!worker || due(worker) >= limit) return null
    worker.at = due(worker)
    return worker
  }
  return Object.assign(pick, { limit })
}

export const inTurn = (ready) => ready[0]

/**
 * The order in which one pair after another would have heard the same reports.
 * Runs out where the other run hit the time limit, so this one does as well.
 */
export function sameOrder(heard) {
  const place = new Map()
  for (const [i, { name, next }] of heard.entries()) {
    // A search that was started again reports from the beginning.
    if (next < 0) for (const key of [...place.keys()]) if (key.startsWith(name + '#')) place.delete(key)
    place.set(name + '#' + next, i)
  }
  const at = (w) => place.get(w.name + '#' + w.next) ?? Infinity
  return (ready) => {
    const best = ready.reduce((a, b) => (a && at(a) <= at(b) ? a : b), null)
    return best && at(best) < Infinity ? best : null
  }
}
