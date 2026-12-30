// Run the frame-by-frame reader first. If it loses the cube, search the whole
// recording from both ends. One search starts at the scan. The other starts at
// the resting cube after set-down and reads the clip backward. If they disagree
// about one short span, that span alone is searched again. Only turns that both
// directions read may fill the log. The rest stay gaps.
// This has the small part of the Worker interface that Solve uses.
import { SOLVED, turn } from '../cube.js'
import { readProfile } from './decoder/profile.js'
import { readLog } from './record.js'
import { MATCH_MS, endEvidence, Readings } from './decoder/readings.js'

export const STAGES = [
  { states: 2500, width: 90, cameras: 48 },
  // Slower and broader. Each only starts when the ones before left a gap.
  { states: 2500, width: 90, cameras: 48, slice: -3, keep: 7, cut: 60, settle: 60 },
  { states: 4000, width: 130, cameras: 64, slice: -3, alike: 6 },
]
// Far too broad for a whole recording, but affordable for a second or two.
export const SPAN = {
  ...{ states: 6000, width: 150, cameras: 80, slice: -1.5, alike: 6 },
  ...{ keep: 7, cut: 60, settle: 60, adapt: false },
}
// A search that lost the cube is also slow. Stop then with what is confirmed.
// One pair alone can need about 12 times the length of a 60 fps solve.
export const limitMs = ({ startMs, endMs }) => Math.max(20 * 60 * 1000, 30 * (endMs - startMs))

const count = (events, type) => events.filter((e) => e.type === type).length

// The turns of a log, each with the state it started from.
function turnsIn({ initialState, events }) {
  let state = initialState
  const turns = []
  for (const { type, move, atMs, state: seen } of events) {
    if (type === 'recovery') state = seen
    if (type !== 'move') continue
    turns.push({ move, atMs, before: state })
    state = turn(state, move)
  }
  return turns
}

// Whether a log holds all of these turns, in order. The same name from another
// state, or at another time, is another turn. The log may hold more turns.
function holds(log, turns) {
  let found = 0
  for (const { move, atMs, before } of turnsIn(log)) {
    const next = turns[found]
    if (next?.move === move && next.before === before && Math.abs(next.atMs - atMs) <= MATCH_MS) found++
  }
  return found === turns.length
}

// The turns that a first reading must hold to be kept: those the searches agree
// on, and those they left out for hiding a pair. A gap of the first reading over
// the time in which both directions saw a left-out turn will also do.
function required(log, readings, agreed, { initialState, startMs }) {
  const covered = ({ from, to, reverseFrom, reverseTo }) => {
    const begin = Math.round(Math.max(from, reverseFrom) - startMs)
    const end = Math.round(Math.min(to, reverseTo) - startMs)
    return log.events.some(({ type, atMs }, i) => {
      if (type !== 'gap' || atMs > begin) return false
      const recovery = log.events.slice(i).find((e) => e.type === 'recovery')
      return !recovery || recovery.atMs >= end
    })
  }
  const hiding = readings.hiding().filter((one) => !covered(one))
  const left = hiding.flatMap(({ before, moves }) =>
    turnsIn({
      initialState: before,
      events: moves.map(({ move, to }) => ({ type: 'move', move, atMs: Math.round(to - startMs) })),
    }),
  )
  return [...turnsIn({ initialState, events: agreed }), ...left].sort((a, b) => a.atMs - b.atMs)
}

/** Merge what both directions confirmed into the result of the first reader. */
export function merge(base, readings, searches, stopped = false, bridged = 0) {
  const { options, ...result } = base
  const { events, suggestions, elapsedMs, join } = readings.events(options)
  const { verified } = events.at(-1)
  const confirmed = count(events, 'move')
  const solved = readings.finalState === SOLVED
  const decoder = { searches, bridged, confirmed, complete: verified, solved, stopped, join }
  decoder.endEvidence = endEvidence(readings)
  const { deskView, suggestions: earlier, ...stats } = base.stats
  // The first reader can hold a few turns that the searches could not confirm.
  // Use it only if it also holds every turn that they did confirm. That
  // includes turns the log leaves out because they prove no resume. Leaving
  // turns out must not change when, or how, a first reading is kept. Where a
  // turn hides a pair, it may not hold another move or pass over the turn.
  // Never replace a measured loss with a longer but unsupported first
  // reading. Its open gap must already contain the entire loss.
  const firstGap = base.log.events.find((e) => e.type === 'gap')
  const coversLoss = readings.losses.every(
    (b) =>
      // A cover before or after the solve hides none of its turns.
      b.to <= options.startMs ||
      b.from >= options.endMs ||
      (firstGap &&
        firstGap.atMs <= Math.round(b.from - options.startMs) &&
        !base.log.events.some((e) => e.type === 'recovery' && e.atMs >= firstGap.atMs)),
  )
  const agreed = readings.agreedEvents(options)
  const agrees = holds(base.log, required(base.log, readings, agreed, options))
  if (coversLoss && agrees && count(base.log.events, 'move') && !agreed.at(-1).verified) {
    // On identical timed prefixes keep the first reader's original gap and
    // append only the independently supported terminal checkpoint.
    const recovery = agreed.at(-2)
    const first = base.log.events
    const prefix = first.filter((e) => e.type === 'move')
    if (
      recovery.type === 'recovery' &&
      first.at(-2) === firstGap &&
      firstGap.atMs < recovery.atMs &&
      prefix.length === count(agreed, 'move') &&
      agreed
        .filter((e) => e.type === 'move')
        .every((e, i) => e.move === prefix[i].move && e.atMs === prefix[i].atMs)
    ) {
      const log = readLog({ ...base.log, events: [...first.slice(0, -1), recovery, agreed.at(-1)] })
      return { ...result, log, stats: { ...base.stats, recoveries: 1, decoder } }
    }
    return { ...result, stats: { ...base.stats, decoder } }
  }
  const log = readLog({ initialState: options.initialState, elapsedMs, events })
  const list = suggestions.length || confirmed ? suggestions : (earlier ?? [])
  if (deskView && list === earlier) stats.deskView = deskView
  Object.assign(stats, {
    moves: confirmed,
    gaps: count(events, 'gap'),
    recoveries: count(events, 'recovery'),
    suggestions: list,
    decoder,
  })
  return { ...result, log, stats }
}

export class Analysis {
  constructor(open = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })) {
    this.open = open
    this.workers = new Set()
    this.first = this.start()
  }

  start() {
    const worker = this.open()
    this.workers.add(worker)
    return worker
  }

  stop(worker) {
    worker.terminate()
    this.workers.delete(worker)
  }

  terminate() {
    this.closed = true
    clearTimeout(this.timer)
    for (const worker of this.workers) worker.terminate()
    this.workers.clear()
  }

  postMessage({ blob, options }) {
    this.began = performance.now()
    const worker = this.first
    worker.onerror = (event) => this.onerror?.(event)
    worker.onmessage = ({ data }) => {
      if (this.closed) return
      if (data.progress != null || data.error) return this.onmessage({ data })
      this.stop(worker)
      const gap = data.log.events.some((e) => e.type === 'gap')
      if (!gap || options.checkpoints?.length) return this.onmessage({ data })
      this.blob = blob
      this.base = { ...data, options }
      this.readings = new Readings(options)
      this.stage = -1
      this.searches = 0
      this.runs = []
      this.reverseCandidates = new Set()
      this.bridged = 0
      this.ending = 'solved'
      this.timer = setTimeout(() => this.settle(true), limitMs(options))
      this.deepen()
    }
    worker.postMessage({ blob, options })
  }

  /** End now with everything confirmed so far. False if nothing was searched. */
  settle(stopped = false) {
    return this.#finish(stopped ? 'timeout' : 'cancelled')
  }

  #finish(interruption = null, stopReason = null) {
    if (this.closed || !this.readings) return false
    // The UI's existing stopped flag means the time limit specifically.
    const stopped = interruption === 'timeout'
    const result = merge(this.base, this.readings, this.searches, stopped, this.bridged)
    const elapsed = performance.now() - this.began
    for (const run of this.runs) {
      if (run.status !== 'running') continue
      run.status = stopped ? 'timeout' : 'ended early'
      run.wallMs = Math.round(elapsed) - run.startMs
    }
    result.stats.decoder.runs = this.runs
    result.stats.decoder.interruption = interruption
    if (stopReason) result.stats.decoder.stopReason = stopReason
    this.terminate()
    this.onmessage({ data: { ...result, wallMs: performance.now() - this.began } })
    return true
  }

  // Measure overlapping worker lifetimes on the page clock. Keep only the
  // latest progress counters per direction. Never copy traces or error text.
  measuredWorker(backward, span, receive) {
    const startMs = Math.round(performance.now() - this.began)
    const worker = this.start()
    const run = {
      stage: this.stage + 1,
      direction: backward ? 'backward' : 'forward',
      span,
      startMs,
      frames: 0,
      covered: 0,
      status: 'running',
    }
    this.runs.push(run)
    if (backward && !span) run.origin = this.readings.endEvidence.origin
    const update = (data) => {
      if (this.closed || !this.workers.has(worker)) return
      run.lastReportMs = Math.round(performance.now() - this.began) - startMs
      if (Number.isSafeInteger(data.frames) && data.frames >= 0) run.frames = data.frames
      if (this.base.options.profileSearch === true && data.profile) {
        const snapshot = readProfile(data.profile, run.profile)
        if (snapshot && snapshot.steps + snapshot.held === run.frames) run.profile = snapshot
      }
      if (data.error)
        run.status = data.error === 'The resting cube was never located' ? 'no resting view' : 'failed'
      else if (data.covered == null) {
        run.covered = 1
        run.status = 'finished'
      } else run.covered = Math.min(1, Math.max(0, data.covered))
      if (run.origin) {
        // Only aggregate counts and a media timestamp leave the worker.
        if (data.lookback) {
          const { reads, outcome, observedMs } = data.lookback
          if (Number.isSafeInteger(reads) && reads > 0) {
            if (outcome === 'missed') run.lookback = { attempts: 1, reads, outcome }
            if (
              outcome === 'found' &&
              Number.isFinite(observedMs) &&
              observedMs >= this.base.options.startMs &&
              observedMs < this.base.options.endMs
            )
              run.lookback = { attempts: 1, reads, outcome, observedMs }
          }
        }
        if (run.status === 'no resting view') {
          run.view = 'not-located'
          this.readings.noteEndView(run.view)
        } else if (!data.error) {
          const view = data.trace?.endView
          run.view = view === 'matched' || view === 'conflict' ? view : 'unknown'
        }
      }
      if (run.status !== 'running') run.wallMs = run.lastReportMs
      receive(data)
    }
    worker.onerror = () => update({ error: true })
    worker.onmessage = ({ data }) => update(data)
    return worker
  }

  deepen() {
    const settings = STAGES[++this.stage]
    if (!settings) return this.#finish()
    const pair = { settings, covered: [0, 0], done: [false, false] }
    pair.reported = [false, false]
    this.readings.awaitingFinal = true
    this.search(pair, false)
    if (this.ending !== 'waiting') this.search(pair, true)
  }

  search(pair, backward) {
    const side = +backward
    if (backward) pair.reversed = true
    this.searches++
    const end = (error) => {
      if (this.closed || !this.workers.has(worker)) return
      this.stop(worker)
      pair.covered[side] = 1
      pair.done[side] = true
      this.next(pair, backward && error)
    }
    const worker = this.measuredWorker(backward, false, (data) => {
      if (data.error) return end(true)
      const { trace, covered, learned } = data
      const { readings } = this
      // Progress can preserve partial turns on timeout, but even 100% coverage
      // can precede the last visibility report. Errors are not reports.
      readings.add(trace, backward)
      if (covered == null) pair.reported[side] = true
      const news = pair.reported.every(Boolean)
      readings.awaitingFinal = !news
      if (covered == null) {
        readings.finish({ ...trace, learned }, backward)
        if (!backward) pair.final = readings.read(trace, false).at(-1)?.after
      }
      if (news && readings.complete()) return this.#finish()
      if (covered == null) return end(false)
      pair.covered[side] = covered
      const progress = Math.min(99, Math.floor(50 * (pair.covered[0] + pair.covered[1])))
      this.onmessage({ data: { progress, stage: this.stage ? 'deeper' : 'search' } })
    })
    const settings = { ...pair.settings, backward }
    if (backward) {
      const candidate = this.readings.finalState
      settings.finalState = candidate
      settings.allowLookback = !this.reverseCandidates.has(candidate)
      this.reverseCandidates.add(candidate)
    }
    worker.postMessage({ blob: this.blob, options: this.base.options, settings })
  }

  next(pair, missed) {
    // No solved cube at rest. The state that the forward search ended in can
    // start the backward one instead, if the resting cube visibly matches it.
    if (missed && this.ending === 'solved' && !this.readings.known[1].size) {
      this.ending = 'waiting'
      pair.reversed = false
    }
    if (pair.done[0] && !pair.reversed && this.ending === 'waiting' && pair.final) {
      this.ending = 'known'
      this.readings.retryFrom(pair.final)
    }
    if (pair.done[0] && !pair.reversed && this.ending === 'known') {
      pair.done[1] = false
      pair.covered[1] = 0
      return this.search(pair, true)
    }
    if (pair.done[0] && (pair.done[1] || !pair.reversed)) this.bridge()
  }

  // Search the span that two finished readings disagree about from both sides.
  bridge() {
    const { readings } = this
    const span = readings.dispute()
    // This is the first point after both complete reports and the
    // bridge check. Partial agreement, failure and timeouts cannot stop it.
    if (!span && this.stage === 0 && !this.bridged && readings.onlyBlankTail())
      return this.#finish(null, 'blank-tail')
    if (!span) return this.deepen()
    const traces = [null, null]
    const covered = [0, 0]
    let left = 2
    for (const side of [0, 1]) {
      const end = (trace) => {
        if (this.closed || !this.workers.has(worker)) return
        this.stop(worker)
        traces[side] = trace
        covered[side] = 1
        if (--left) return
        if (readings.bridge(span, traces)) this.bridged++
        if (readings.complete()) this.#finish()
        else this.bridge()
      }
      const worker = this.measuredWorker(!!side, true, (data) => {
        if (data.error) return end(null)
        if (data.covered == null) return end(data.trace)
        covered[side] = data.covered
        const progress = Math.min(99, Math.floor(50 * (covered[0] + covered[1])))
        this.onmessage({ data: { progress, stage: 'span' } })
      })
      const { fromMs, toMs } = span
      const { learned } = [span.forward, span.backward][side].trace
      const job = { state: span.states[side], camera: span.cameras[side], learned, fromMs, toMs }
      const settings = { ...SPAN, backward: !!side, span: job }
      worker.postMessage({ blob: this.blob, options: this.base.options, settings })
    }
  }
}
