import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { cases, settings } from './cases.mjs'
import { score, stateAt } from './score.mjs'
import { MOVE } from '../operator/covered.mjs'
import { SOLVED, turn } from '../src/cube.js'
import { defaults } from '../src/offline/decoder/search.js'
import { readLog } from '../src/offline/record.js'
import { solveClip } from '../tests/fixtures/solve-clip.js'

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
const sources = readFileSync(join(root, 'bench/sources.txt'), 'utf8').trim().split('\n')

// No directory traversal or wildcard copies. Never mix sources with existing output.
export function snapshot(dest) {
  const hash = createHash('sha256')
  if (dest) mkdirSync(dest)
  for (const name of sources) {
    const path = join(root, name)
    if (
      !/^(package\.json|(?:bench|operator|src|tests)\/[\w/-]+\.(?:m?js|sbatch|txt))$/.test(name) ||
      realpathSync(path) !== path
    )
      throw Error('Invalid source: ' + name)
    const bytes = readFileSync(path)
    hash.update(name + '\0' + bytes.length + '\0').update(bytes)
    if (dest) {
      const target = join(dest, name)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, bytes, { flag: 'wx' })
    }
  }
  return hash.digest('hex')
}

function measure(index, variant) {
  const result = spawnSync(process.execPath, [join(root, 'bench/run.mjs'), String(index), variant], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(variant + ' failed, see task stderr')
  return JSON.parse(result.stdout)
}

const machine = ({ node, arch, platform }) => [node, arch, platform].join(' ')
const finite = (...values) => values.every(Number.isFinite)
const boolean = (...values) => values.every((v) => typeof v === 'boolean')
const count = (n) => Number.isInteger(n) && n >= 0
const interval = ({ from, to }) => finite(from, to) && from <= to

const clips = new Map()
function clipFor(index) {
  if (!clips.has(index)) {
    const { initialState, truth, covers, fps, endMs } = solveClip(cases[index])
    clips.set(index, { initialState, truth, covers, fps, endMs })
  }
  return clips.get(index)
}

// The event orders a score can come from. A turn at the start of a gap was
// confirmed before it. Only a gap of no length leaves that open.
function* orders(moves, spans) {
  if (!spans.length) return yield moves
  const [gap, ...rest] = spans
  const last = moves.filter((m) => m.atMs <= gap.from).length
  const first = gap.from === gap.to ? moves.filter((m) => m.atMs < gap.from).length : last
  for (let n = last; n >= first; n--)
    for (const tail of orders(moves.slice(n), rest)) yield [...moves.slice(0, n), gap, ...tail]
}

const MAX_RECONSTRUCTIONS = 3000

function consistent(index, { score: given, log }) {
  const { endMs, ...clip } = clipFor(index)
  const elapsedMs = Math.round(endMs)
  if (log !== undefined) {
    const checked = readLog(log)
    return (
      checked.elapsedMs === elapsedMs &&
      checked.initialState === clip.initialState &&
      isDeepStrictEqual(score(checked, clip), given)
    )
  }

  // Older records need their logs reconstructed from the score.
  const { truth } = clip
  const { confirmed, spans, ordered } = given
  const lastRecovery = spans.findLast((s) => s.recovered)
  const wrongRecovery = lastRecovery?.stateRight === false
  const pose = 'URFDLB'
  let attempts = 0
  for (const order of orders(confirmed, spans)) {
    attempts++
    if (attempts > MAX_RECONSTRUCTIONS) throw Error('Validation could not complete: too many event orders')
    if (wrongRecovery && ordered.endStateRight) {
      // Turns are reversible. If the correct recovery solves with this suffix,
      // only that recovery state can solve with it.
      const suffix = order.slice(order.indexOf(lastRecovery) + 1)
      const end = suffix.reduce(
        (state, e) => (e.move ? turn(state, e.move) : state),
        stateAt(truth, lastRecovery.to),
      )
      if (end === SOLVED) continue
    }
    const events = [{ type: 'pose', pose, atMs: 0 }]
    for (const e of order) {
      if (e.move) {
        events.push({ ...e, type: 'move' })
        continue
      }
      events.push({ type: 'gap', atMs: e.from, reason: '', lastConfirmedIndex: events.length - 1 })
      if (!e.recovered) continue
      const right = stateAt(truth, e.to)
      events.push({ type: 'recovery', atMs: e.to, state: e.stateRight ? right : turn(right, 'U'), pose })
    }
    events.push({ type: 'finish', atMs: elapsedMs, verified: ordered.markedVerified })
    try {
      const again = score(readLog({ initialState: clip.initialState, elapsedMs, events }), clip)
      if (wrongRecovery) again.ordered.endStateRight = ordered.endStateRight
      if (isDeepStrictEqual(again, given)) return true
    } catch {
      // Not a log the decoder can write.
    }
  }
  return false
}

// Checks everything the reports read, so one malformed case cannot stop them.
function wellFormed(record) {
  const { on, off, node, arch, platform } = record
  if (![node, arch, platform].every((v) => v && typeof v === 'string')) throw Error('Unknown machine')
  if (!/^[a-f0-9]{64}$/.test(on.digest) || on.digest !== off.digest) throw Error('Mismatched input')
  for (const result of [on, off]) {
    if (!result.options || typeof result.options !== 'object') throw Error('Invalid options')
    const {
      confirmed,
      spans,
      windows,
      unmatched,
      ordered,
      exact,
      coverPass,
      safe,
      silent,
      recoveryErrors,
    } = result.score
    if (
      ![confirmed, spans, windows, unmatched].every(Array.isArray) ||
      !confirmed.every((m) => MOVE.test(m?.move) && finite(m.atMs)) ||
      !windows.every((w) => w && interval(w) && boolean(w.spanned)) ||
      !spans.every(
        (s) =>
          s && interval(s) && boolean(s.recovered) && (!s.recovered || boolean(s.midTurn, s.stateRight)),
      ) ||
      !boolean(exact, coverPass, safe, ordered.endStateRight, ordered.markedVerified) ||
      ![
        silent,
        recoveryErrors,
        result.score.underCover,
        ordered.right,
        ordered.wrong,
        ordered.guessed,
        ordered.missed,
        ordered.withheld,
        ordered.silent,
      ].every(count)
    )
      throw Error('Invalid score')
    if (
      result.id !== String(record.index) ||
      result.directions.length !== 2 ||
      ![result.peakKiB, result.wallMs, result.renderMs].every((n) => Number.isFinite(n) && n > 0) ||
      !count(result.suggested) ||
      result.directions.some(
        (d, i) =>
          d.name !== ['forward', 'backward'][i] ||
          !Number.isFinite(d.searchMs) ||
          !(d.searchMs > 0) ||
          !count(d.frames) ||
          !d.frames ||
          d.progress.at(-1).frame !== d.frames,
      )
    )
      throw Error('Invalid measurement')
    if (!consistent(record.index, result)) throw Error('Contradictory score')
  }
  return record
}

const optionsFor = (variant) => ({ ...defaults, ...settings, glide: variant === 'on' })

function validate(record, index, source) {
  if (record.index !== index || record.source !== source || !isDeepStrictEqual(record.spec, cases[index]))
    throw Error('Different case or sources')
  wellFormed(record)
  for (const variant of ['on', 'off'])
    if (!isDeepStrictEqual(record[variant].options, optionsFor(variant))) throw Error('Invalid measurement')
  return record
}

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))

// A completed pair wins even if jobs overlap or a later attempt fails.
// Hard-link a closed file so a reader cannot see a partially written success.
function publish(path, record, success) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, JSON.stringify(record) + '\n', { flag: 'wx' })
  if (!success) return renameSync(tmp, path)
  try {
    linkSync(tmp, path)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  } finally {
    unlinkSync(tmp)
  }
}

export function runCase(index, dir, run = measure) {
  if (!Number.isInteger(index) || !cases[index]) throw Error('Expected index 0..23')
  const source = snapshot()
  const path = join(dir, index + '.json')
  if (existsSync(path)) return validate(read(path), index, source)
  mkdirSync(dir, { recursive: true })
  const spec = cases[index]
  const record = {
    source,
    index,
    spec,
    node: process.version,
    arch: process.arch,
    platform: process.platform,
  }
  try {
    // Counterbalance order within each script across seeds.
    const order = spec.seed % 2 ? ['on', 'off'] : ['off', 'on']
    for (const variant of order) record[variant] = run(index, variant)
    if (snapshot() !== source) throw Error('Sources changed during measurement')
    publish(path, validate(record, index, source), true)
    return validate(read(path), index, source)
  } catch (error) {
    publish(path + '.failed', { source, index, error: error.message }, false)
    throw error
  }
}

export function summary(dir) {
  const source = snapshot()
  const failed = [],
    missing = [],
    invalid = [],
    completed = []
  for (const index of cases.keys()) {
    const path = join(dir, index + '.json')
    try {
      if (existsSync(path)) completed.push(validate(read(path), index, source))
      else if (existsSync(path + '.failed')) {
        const failure = read(path + '.failed')
        if (failure.source !== source || failure.index !== index) throw Error('Different case or sources')
        failed.push({ index, error: failure.error })
      } else missing.push(index)
    } catch (error) {
      invalid.push({ index, error: error.message })
    }
  }
  const report = { source, expected: cases.length, completed: completed.length, failed, missing, invalid }
  for (const variant of ['on', 'off']) {
    const rows = completed.map((r) => r[variant])
    const sum = (fn) => rows.reduce((n, r) => n + Number(fn(r)), 0)
    report[variant] = {
      uncoveredCases: sum((r) => !r.score.windows.length),
      coveredCases: sum((r) => r.score.windows.length > 0),
      exact: sum((r) => r.score.exact),
      coverPass: sum((r) => r.score.coverPass),
      unresolved: sum((r) => r.score.spans.length > 0),
      gaps: sum((r) => r.score.spans.length),
      unsafe: completed.filter((r) => !r[variant].score.safe).map((r) => r.index),
      confirmed: sum((r) => r.score.confirmed.length),
      suggested: sum((r) => r.suggested),
      wrong: sum((r) => r.score.ordered.wrong),
      guessed: sum((r) => r.score.ordered.guessed),
      underCover: sum((r) => r.score.underCover),
      withheld: sum((r) => r.score.ordered.withheld),
      sequenceSilent: sum((r) => r.score.ordered.silent),
      missedCovers: sum((r) => r.score.windows.filter((w) => !w.spanned).length),
      silent: sum((r) => r.score.silent),
      unmatched: sum((r) => r.score.unmatched.length),
      missed: sum((r) => r.score.ordered.missed),
      recoveryErrors: sum((r) => r.score.recoveryErrors),
      midTurnRecoveries: sum((r) => r.score.spans.filter((s) => s.midTurn).length),
      searchMs: Math.round(sum((r) => r.directions.reduce((n, d) => n + d.searchMs, 0))),
      renderMs: sum((r) => r.renderMs),
      peakKiB: Math.max(0, ...rows.map((r) => r.peakKiB)),
    }
  }
  return report
}

// One side of a pair: its record, or the list it belongs in and why.
function load(dir, source, index) {
  const path = join(dir, index + '.json')
  try {
    if (existsSync(path)) {
      const record = read(path)
      if (record.source !== source) return { list: 'stale' }
      if (record.index !== index || !isDeepStrictEqual(record.spec, cases[index]))
        return { list: 'mismatched', error: 'Different case, seed or clip settings' }
      return { record: wellFormed(record) }
    }
    if (!existsSync(path + '.failed')) return { list: 'missing' }
    const failure = read(path + '.failed')
    if (failure.source !== source) return { list: 'stale' }
    if (failure.index !== index) throw Error('Different case')
    return { list: 'failed', error: failure.error }
  } catch (error) {
    return { list: 'invalid', error: error.message }
  }
}

function outcome({ score, suggested }) {
  const { ordered, spans, windows } = score
  return {
    moves: score.confirmed.map((m) => m.move).join(' '),
    intervals: spans,
    safe: score.safe,
    exact: score.exact,
    coverPass: score.coverPass,
    verified: ordered.markedVerified,
    endStateRight: ordered.endStateRight,
    right: ordered.right,
    wrong: ordered.wrong,
    guessed: ordered.guessed,
    underCover: score.underCover,
    silent: score.silent,
    sequenceSilent: ordered.silent,
    missed: ordered.missed,
    withheld: ordered.withheld,
    unmatched: score.unmatched.length,
    recoveryErrors: score.recoveryErrors,
    missedCovers: windows.filter((w) => !w.spanned).length,
    gaps: spans.length,
    unrecovered: spans.filter((s) => !s.recovered).length,
    openMs: spans.reduce((n, s) => n + s.to - s.from, 0),
    suggested,
  }
}

const goods = ['safe', 'exact', 'coverPass', 'verified', 'endStateRight', 'right']
const harms = [
  'wrong',
  'guessed',
  'underCover',
  'silent',
  'sequenceSilent',
  'missed',
  'unmatched',
  'recoveryErrors',
  'missedCovers',
  'gaps',
  'unrecovered',
]
// A verified finish is only worth something on a safe log.
const worse = (from, to) => [
  ...goods.filter((k) => to[k] < from[k] && (k !== 'verified' || from.safe)),
  ...harms.filter((k) => to[k] > from[k]),
]

// Pair two result sets. The candidate must come from this tree and its settings.
// `difference` holds the base value of everything that is meant to differ:
// a source fingerprint, or search options such as { glide: false }.
export function compare(base, candidate, difference) {
  const current = snapshot()
  const wanted = optionsFor(candidate.variant)
  const { source = current, ...options } = difference
  if (![base, candidate].every((set) => ['on', 'off'].includes(set.variant)))
    throw Error('Expected variant on or off')
  if (
    !Object.keys(difference).length ||
    ('source' in difference && (source === current || !/^[a-f0-9]{64}$/.test(source))) ||
    Object.keys(options).some((name) => isDeepStrictEqual(options[name], wanted[name]))
  )
    throw Error('Declare at least one difference, each with a base value unlike the candidate')
  const report = { label: '', passed: false, difference, source: { base: source, candidate: current } }
  const lists = { missing: [], failed: [], stale: [], invalid: [], mismatched: [] }
  const rows = []
  let pool
  for (const index of cases.keys()) {
    const pair = { base: load(base.dir, source, index), candidate: load(candidate.dir, current, index) }
    for (const [set, { list, error }] of Object.entries(pair))
      if (list) lists[list].push({ index, set, ...(error && { error }) })
    if (!pair.base.record || !pair.candidate.record) continue
    const [a, b] = [pair.base.record, pair.candidate.record]
    const [was, now] = [a[base.variant], b[candidate.variant]]
    const strays = (got, expected) =>
      Object.keys({ ...got, ...expected }).filter((k) => !isDeepStrictEqual(got[k], expected[k]))
    const drift = new Set([
      ...strays(was.options, { ...wanted, ...options }),
      ...strays(now.options, wanted),
    ])
    const error =
      was.digest !== now.digest
        ? 'Different generated input'
        : drift.size
          ? 'Undeclared or absent difference: ' + [...drift].join(', ')
          : [a, b].some((r) => machine(r) !== (pool ?? machine(b)))
            ? 'Different machine or Node version'
            : null
    if (error) {
      lists.mismatched.push({ index, error })
      continue
    }
    pool ??= machine(b)
    const versus = (fn) => {
      const [x, y] = [fn(was), fn(now)]
      return { base: x, candidate: y, ratio: Number((y / x).toFixed(3)) }
    }
    const [from, to] = [outcome(was), outcome(now)]
    rows.push({
      index,
      kind: a.spec.kind,
      seed: a.spec.seed,
      worse: worse(from, to),
      better: worse(to, from),
      searchMs: {
        forward: versus((r) => r.directions[0].searchMs),
        backward: versus((r) => r.directions[1].searchMs),
      },
      peakKiB: versus((r) => r.peakKiB),
      base: from,
      candidate: to,
    })
  }
  const complete = rows.length === cases.length
  report.label = `${complete ? 'COMPLETE' : 'PARTIAL'}: ${rows.length} of ${cases.length} cases compared`
  report.compared = rows.length
  Object.assign(report, lists)
  report.worse = rows.filter((r) => r.worse.length).map((r) => r.index)
  report.unsafe = {}
  report.totals = {}
  for (const set of ['base', 'candidate']) {
    report.unsafe[set] = rows.filter((r) => !r[set].safe).map((r) => r.index)
    const sum = (fn) => rows.reduce((n, r) => n + Number(fn(r)), 0)
    const totals = { forwardMs: sum((r) => r.searchMs.forward[set]) }
    totals.backwardMs = sum((r) => r.searchMs.backward[set])
    totals.searchMs = totals.forwardMs + totals.backwardMs
    totals.peakKiB = Math.max(0, ...rows.map((r) => r.peakKiB[set]))
    for (const name of [...goods, ...harms, 'withheld', 'openMs', 'suggested'])
      totals[name] = sum((r) => r[set][name])
    report.totals[set] = totals
  }
  report.passed = complete && !report.worse.length && !report.unsafe.candidate.length
  report.cases = rows
  return report
}

// NAME=BASE_VALUE, where "absent" is an option the base did not have yet.
function declared(args) {
  const entries = args.map((arg) => {
    const [, name, value] = /^(\w+)=(.+)$/.exec(arg) ?? []
    if (!name) throw Error('Expected NAME=BASE_VALUE, not ' + arg)
    return [name, name === 'source' ? value : value === 'absent' ? undefined : JSON.parse(value)]
  })
  if (new Set(entries.map(([name]) => name)).size !== entries.length) throw Error('Repeated difference')
  return Object.fromEntries(entries)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, arg, dir, ...extra] = process.argv.slice(2)
  if (command === 'stage' && arg && !dir) console.log(snapshot(arg))
  else if (command === 'case' && /^\d+$/.test(arg) && dir && !extra.length)
    console.log(JSON.stringify(runCase(Number(arg), dir)))
  else if (command === 'summary' && arg && !dir) {
    const report = summary(arg)
    console.log(JSON.stringify(report, null, 2))
    if (report.completed !== cases.length) process.exitCode = 1
  } else if (command === 'compare' && extra.length > 1) {
    const [other, variant, ...difference] = extra
    const report = compare({ dir: arg, variant: dir }, { dir: other, variant }, declared(difference))
    console.log(JSON.stringify(report, null, 2))
    if (!report.passed) process.exitCode = 1
  } else
    throw Error(
      'Use stage NEW_DIR | case INDEX RESULTS | summary RESULTS | compare BASE on|off CANDIDATE on|off NAME=BASE_VALUE...',
    )
}
