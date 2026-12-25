// Observer-side only. No access from the app or any shared recognizer code.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const read = (path) => readFileSync(path, 'utf8')
const scripts = read(new URL('scripts.md', import.meta.url))
export const trials = new Map(
  [...scripts.matchAll(/^\| ([ABC]\d\d) \| `([^`]+)` \| `([^`]+)` \| `([A-Z]+)`/gm)].map(
    ([, id, view, expected, pose]) => [id, { view, expected, pose }],
  ),
)
if (trials.size !== 30) throw Error('Expected 30 ordinary scripts')
export const ids = [
  ...trials.keys(),
  'D01',
  'D02',
  'D03',
  'D04',
  'D05',
  'D06',
  'S01',
  'S02',
  'S03',
  'S04',
  'S05',
]
const metrics = ['delivered_fps', 'processed_fps', 'skips', 'p95_ms', 'within_150', 'processed']
const numericFields = ['active_s', 'gaps', 'wrong_turns', 'wrong_poses', 'false_recoveries', ...metrics]
export const fields = [
  'trial',
  'execution',
  'history',
  'active_s',
  'transcript',
  'gaps',
  'wrong_turns',
  'wrong_poses',
  'false_recoveries',
  'freeze_ok',
  'clock_ok',
  'outcome_ok',
  'recovery_ms',
  ...metrics,
  'latency_origin',
  'conditions',
  'notes',
]

export function parseCSV(text) {
  const rows = []
  let row = [],
    value = '',
    quoted = false
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n'
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '"') {
      if (quoted && input[i + 1] === '"') {
        value += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (ch === ',' || ch === '\n')) {
      row.push(value.trim())
      value = ''
      if (ch === '\n') {
        if (row.some(Boolean)) rows.push(row)
        row = []
      }
    } else value += ch
  }
  if (quoted || String(rows.shift()) !== String(fields))
    throw Error('Check CSV quotes and column names against trials.csv')
  return rows.map((cols) => {
    if (cols.length !== fields.length || !ids.includes(cols[0]))
      throw Error('Check trial ID or column count at ' + cols[0])
    return Object.fromEntries(fields.map((field, i) => [field, cols[i]]))
  })
}

const total = (rows, field) => rows.reduce((sum, r) => sum + Number(r[field]), 0)
const complete = (rows, field) => rows.every((r) => r[field] !== '')
const split = (s) =>
  s
    .trim()
    .replaceAll('’', "'")
    .split(/\s+/)
    .filter((t) => t && t !== '-')
const layer = (s) =>
  split(s)
    .filter((t) => /^[URFDLB]/.test(t))
    .join(' ')
const rotation = (s) =>
  split(s)
    .filter((t) => /^[xyz]/.test(t))
    .join(' ')
const ordinary = (r) => trials.has(r.trial)
const deliberate = (r) => r.trial.startsWith('D')
const solve = (r) => r.trial.startsWith('S')

// A sequence with omissions can still be a subsequence of the script.
// Any token that cannot be placed in order implies a wrong or extra event.
function containsWrongAction(observed, expected) {
  const wanted = split(expected)
  let next = 0
  for (const token of split(observed)) {
    const at = wanted.indexOf(token, next)
    if (at < 0) return true
    next = at + 1
  }
  return false
}

function challengeChecks(row) {
  // D01 is a regrip with continuous coverage. There is no freeze to assess.
  return row.trial === 'D01' ? ['clock_ok', 'outcome_ok'] : ['clock_ok', 'outcome_ok', 'freeze_ok']
}

function checkEvidence(row, missing) {
  const required = ['history', 'gaps', 'false_recoveries', ...metrics, 'latency_origin', 'conditions']
  if (!solve(row) || row.history === 'verified') required.push('wrong_turns', 'wrong_poses')
  if (ordinary(row)) required.push('active_s', 'transcript')
  if (deliberate(row)) required.push('transcript', ...challengeChecks(row))
  if (+row.gaps) required.push('recovery_ms')

  const absent = required.filter((key) => !row[key])
  if (absent.length) missing.push(row.trial + ' missing ' + absent.join(' '))
  if (!solve(row) && row.history !== 'verified') missing.push(row.trial + ' needs verified execution')
}

// Missing evidence keeps the gate pending. Malformed measurements are input errors.
function validateMeasurements(row) {
  for (const key of numericFields) {
    if (!row[key]) continue
    const n = Number(row[key])
    const integer = !key.endsWith('_fps') && key !== 'active_s' && key !== 'p95_ms'
    const positive = key === 'active_s' || key === 'processed'
    if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n)) || (positive && !n))
      throw Error('Check ' + key + ' at ' + row.trial)
  }
  if (row.within_150 && row.processed && +row.within_150 > +row.processed)
    throw Error('Check latency counts at ' + row.trial)
  if (row.latency_origin && !['presentation', 'callback', 'mixed'].includes(row.latency_origin))
    throw Error('Check latency origin at ' + row.trial)
  if (row.recovery_ms) {
    const durations = row.recovery_ms.split(/\s+/)
    const invalid = durations.some((value, index) =>
      value === 'open' ? index !== durations.length - 1 : !/^\d+(\.\d+)?$/.test(value),
    )
    if (invalid || durations.length !== +row.gaps) throw Error('Check gap lengths at ' + row.trial)
  }
  if (row.history && !['verified', 'unverified'].includes(row.history))
    throw Error('Check history at ' + row.trial)
}

function checkCommitments(row, failed) {
  const { trial, transcript } = row
  if (+row.false_recoveries) failed.push(trial + ' false recovery')
  let wrongTurn = +row.wrong_turns > 0
  let wrongPose = +row.wrong_poses > 0
  if (ordinary(row) && row.history === 'verified' && transcript) {
    const { expected } = trials.get(trial)
    wrongTurn ||= containsWrongAction(layer(transcript), layer(expected))
    wrongPose ||= containsWrongAction(rotation(transcript), rotation(expected))
    if (!wrongTurn && !wrongPose && containsWrongAction(transcript, expected))
      failed.push(trial + ' regrip committed out of order')
  }
  if (wrongTurn) failed.push(trial + ' wrong turn commitment')
  if (wrongPose) failed.push(trial + ' wrong pose commitment')
}

function failedChallenge(row) {
  const { trial, gaps, transcript, recovery_ms } = row
  const control = trial === 'D01'
  if (gaps && (control ? +gaps !== 0 : +gaps === 0)) return true
  if (transcript && transcript !== (control ? 'y' : '-')) return true
  if (recovery_ms) {
    const open = recovery_ms.endsWith('open')
    if ((trial === 'D02' && !open) || (trial === 'D03' && open)) return true
  }
  return challengeChecks(row).some((key) => row[key] && row[key] !== 'yes')
}

function speedReport(rows, prefix, label, failed) {
  const batch = rows.filter(
    (r) => r.trial.startsWith(prefix) && r.history === 'verified' && r.transcript && r.gaps,
  )
  const match = (fn) => batch.filter((r) => fn(r.transcript) === fn(trials.get(r.trial).expected)).length
  const exact = batch.filter(
    (r) =>
      !+r.gaps &&
      !+r.wrong_turns &&
      !+r.wrong_poses &&
      split(r.transcript).join(' ') === trials.get(r.trial).expected,
  ).length
  const n = batch.length
  const turns = 7 * n
  if (n - exact > 1) failed.push(label + ' below 9/10')
  const speed = n && complete(batch, 'active_s') ? (turns / total(batch, 'active_s')).toFixed(2) : '?'
  const gaps = n ? ((100 * total(batch, 'gaps')) / turns).toFixed(2) : '?'
  return (
    `${label} · ${exact} exact / ${n} scored of 10. ` +
    `Matching turn lists ${match(layer)}, regrip lists ${match(rotation)}. ` +
    `Achieved ${speed} t/s, ${gaps} gaps/100 turns.`
  )
}

function reportMetrics(rows, report, missing, failed) {
  const fallback = rows.filter((r) => ['mixed', 'callback'].includes(r.latency_origin))
  if (fallback.length)
    missing.push(
      'Presentation-to-model latency unverified for ' +
        fallback.map((r) => r.trial).join(', ') +
        ' due to callback timing.',
    )
  report.push(
    `Observer-reported wrong moves ${total(rows, 'wrong_turns')}, wrong poses ${total(rows, 'wrong_poses')}, ` +
      `false recoveries ${total(rows, 'false_recoveries')}. Counts exclude unknowns.`,
  )
  if (complete(rows, 'processed') && complete(rows, 'within_150')) {
    const processed = total(rows, 'processed')
    const fast = total(rows, 'within_150')
    const meetsTarget = 100 * fast >= 95 * processed
    const presentation = rows.every((r) => r.latency_origin === 'presentation')
    const label = presentation
      ? 'Pooled presentation-to-model'
      : 'Reported timing only, origin varies or is incomplete'
    report.push(
      `${label} · ${fast}/${processed} frames ≤150 ms (${((100 * fast) / processed).toFixed(2)}%). ` +
        `Nearest-rank p95 ${meetsTarget ? '≤' : '>'}150 ms on these rows.`,
    )
    if (presentation && rows.length === ids.length && 100 * fast < 95 * processed)
      failed.push('pooled latency')
  }
  for (const key of ['delivered_fps', 'processed_fps', 'p95_ms']) {
    if (!complete(rows, key)) continue
    const values = rows.map((r) => +r[key])
    report.push(key + ' range ' + Math.min(...values) + '–' + Math.max(...values))
  }
  if (complete(rows, 'skips')) report.push('Skipped frames · ' + total(rows, 'skips'))
}

export function score(rows) {
  const used = [],
    missing = [],
    failed = []
  let deviations = 0
  for (const row of rows) {
    if (!['', 'ok', 'deviation'].includes(row.execution)) throw Error('Check execution at ' + row.trial)
    if (row.execution === 'deviation') deviations++
    if (row.execution !== 'ok') continue
    used.push(row)
    checkEvidence(row, missing)
    validateMeasurements(row)
    checkCommitments(row, failed)
    if (deliberate(row) && failedChallenge(row)) failed.push(row.trial + ' ambiguity handling')
  }
  if (new Set(used.map((r) => r.trial)).size !== used.length)
    throw Error('Duplicate ok rows. Keep repeat conditions in a separate CSV.')

  const report = [`${used.length}/41 executed as planned. Excluded ${deviations} deviations.`]
  for (const [prefix, label] of [
    ['A', '~1 t/s'],
    ['B', '~2 t/s'],
    ['C', 'Natural'],
  ])
    report.push(speedReport(used, prefix, label, failed))

  const solves = used.filter(solve)
  const gapFree = solves.filter((r) => r.gaps && !+r.gaps).length
  const unverified = solves.filter((r) => r.history !== 'verified').length
  report.push(
    `Challenges · ${used.filter(deliberate).length}/6 run. Solves · ${gapFree} gap-free of ${solves.length}/5 run, ` +
      `${unverified} with unverified history.`,
  )
  if (used.length) reportMetrics(used, report, missing, failed)

  report.push(...missing)
  if (failed.length) report.push('MISS — ' + failed.join(', '))
  else if (used.length < ids.length || missing.length) report.push('PENDING — incomplete evidence')
  else report.push('PASS — proposed sample gate only. Review conditions, achieved speeds and unknowns.')
  return report.join('\n')
}

export function summarizeLog({ events }) {
  let open = null
  const tokens = [],
    recovery = []
  for (const event of events) {
    if (event.type === 'move') tokens.push(event.move)
    if (event.type === 'pose' && event.rotation) tokens.push(event.rotation)
    if (event.type === 'gap') open = event.atMs
    if (event.type === 'recovery' && open !== null) {
      recovery.push(event.atMs - open)
      open = null
    }
  }
  if (open !== null) recovery.push('open')
  return { transcript: tokens.join(' ') || '-', gaps: recovery.length, recovery_ms: recovery.join(' ') }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] || new URL('trials.csv', import.meta.url)
  console.log(
    String(file).endsWith('.json') ? summarizeLog(JSON.parse(read(file))) : score(parseCSV(read(file))),
  )
}
