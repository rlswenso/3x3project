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
import { defaults } from '../src/offline/decoder/search.js'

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

function validate(record, index, source) {
  if (record.index !== index || record.source !== source || !isDeepStrictEqual(record.spec, cases[index]))
    throw Error('Different case or sources')
  const { on, off } = record
  if (!/^[a-f0-9]{64}$/.test(on.digest) || on.digest !== off.digest) throw Error('Mismatched input')
  for (const result of [on, off]) {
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
      ![exact, coverPass, safe].every((v) => typeof v === 'boolean') ||
      ![
        silent,
        recoveryErrors,
        result.score.underCover,
        ordered.wrong,
        ordered.guessed,
        ordered.missed,
        ordered.withheld,
        ordered.silent,
      ].every(Number.isInteger)
    )
      throw Error('Invalid score')
    if (
      result.id !== String(index) ||
      !isDeepStrictEqual(result.options, { ...defaults, ...settings, glide: result === on }) ||
      result.directions.length !== 2 ||
      ![result.peakKiB, result.wallMs, result.renderMs].every((n) => Number.isFinite(n) && n > 0) ||
      !Number.isInteger(result.suggested) ||
      result.directions.some(
        (d, i) =>
          d.name !== ['forward', 'backward'][i] ||
          !Number.isFinite(d.searchMs) ||
          !(d.searchMs > 0) ||
          !d.frames ||
          d.progress.at(-1).frame !== d.frames,
      )
    )
      throw Error('Invalid measurement')
  }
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, arg, dir, ...extra] = process.argv.slice(2)
  if (command === 'stage' && arg && !dir) console.log(snapshot(arg))
  else if (command === 'case' && /^\d+$/.test(arg) && dir && !extra.length)
    console.log(JSON.stringify(runCase(Number(arg), dir)))
  else if (command === 'summary' && arg && !dir) {
    const report = summary(arg)
    console.log(JSON.stringify(report, null, 2))
    if (report.completed !== cases.length) process.exitCode = 1
  } else throw Error('Use stage NEW_DIR | case INDEX RESULTS | summary RESULTS')
}
