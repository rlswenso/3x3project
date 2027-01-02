// What must hold for every made-up scene, whatever the searches read, and how to make a
// scene that breaks it small enough to look at.
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { END_MS, ENDLESS, judge, makeScene, play } from './join-scenes.js'

/** The part of a failure class before the colon, and what it promises. */
export const PROPERTIES = {
  invented: 'no log holds a move never made, or resumes in a state not held then',
  'falsely verified': 'no verified log has moves missing',
  order: 'the log does not depend on the order in which reports arrive',
  'side record': 'the record of lost turns never changes the log',
  crash: 'the analysis ends with a log, in a bounded number of searches',
}

// Three orders of arrival to compare, and one that the time limit ends early.
const playsFor = (seed) => [{ order: 0 }, { order: 1 }, { order: 2 }, { order: 1, cut: 1 + (seed % 12) }]

const RECORD = 'src/offline/decoder/lost.js'
/**
 * The same code with the record of lost turns taken out, to play scenes with. Null if this
 * checkout has no such record. It is a copy, as a module cannot be replaced once loaded.
 */
export async function withoutRecord(root = join(import.meta.dirname, '../..')) {
  if (!existsSync(join(root, RECORD))) return null
  const names = Object.keys(await import(pathToFileURL(join(root, RECORD))))
  const copy = mkdtempSync(join(tmpdir(), 'cube-join-'))
  try {
    for (const part of ['package.json', 'src', 'tests/fixtures/stages.js'])
      cpSync(join(root, part), join(copy, part), { recursive: true })
    writeFileSync(join(copy, RECORD), names.map((n) => `export const ${n} = () => ({})\n`).join(''))
    return (await import(pathToFileURL(join(copy, 'tests/fixtures/stages.js')))).drive
  } finally {
    rmSync(copy, { recursive: true })
  }
}

const LEVELS = [
  ['another verdict', ({ events }) => events.at(-1).verified],
  ['other moves or gaps', ({ events }) => events.map((e) => [e.type, e.move, e.state])],
  ['other times only', ({ events }) => events],
]

const textWith = (run, scene, one) => {
  try {
    return JSON.stringify(play(scene, one, { run }).outcome.log)
  } catch (error) {
    return error.message
  }
}

/**
 * Every failure class of a scene, each with the plays that show it. `bare` is from
 * withoutRecord, and `run` plays the scene some other way than drive().
 */
export function failures(scene, { plays = playsFor(scene.seed), bare, run } = {}) {
  const found = new Map()
  const note = (name, ...shown) => found.has(name) || found.set(name, shown)
  let first
  for (const one of plays) {
    let log
    try {
      log = play(scene, one, { run }).outcome.log
    } catch (error) {
      note('crash: ' + error.message, one)
      // The other orders would take as long and say the same.
      if (error.message === ENDLESS) break
      continue
    }
    for (const name of judge(log, scene)) note(name, one)
    if (bare && textWith(bare, scene, one) !== JSON.stringify(log)) note('side record: another log', one)
    // Where the time limit falls, another order has heard other reports.
    if (one.cut) continue
    first ??= { one, log }
    const level = LEVELS.find(([, part]) => JSON.stringify(part(first.log)) !== JSON.stringify(part(log)))
    if (level) note('order: ' + level[0], first.one, one)
  }
  return found
}

/** The seeds of a range that fail, by failure class. */
export function tally(from, count, how) {
  const seeds = {}
  for (let seed = from; seed < from + count; seed++) {
    // Kept for the one last check of other work.
    if (seed >= 2001 && seed <= 2060) continue
    for (const name of failures(makeScene(seed), how).keys()) (seeds[name] ??= []).push(seed)
  }
  return seeds
}

/** What a stored list and the seeds that fail now say about each class. */
export function compare(seeds, known) {
  const names = [...new Set([...Object.keys(known), ...Object.keys(seeds)])].sort()
  return names.map((name) => {
    const [now, before] = [seeds[name] ?? [], new Set(known[name]?.split(' ').map(Number))]
    const fresh = now.filter((seed) => !before.has(seed))
    const fixed = [...before].filter((seed) => !now.includes(seed))
    return { name, now, fresh, fixed }
  })
}

// Take a turn out of the solve, and out of everything that was read of it.
function dropTurn({ truth, searches }, turn) {
  truth.splice(turn, 1)
  for (const report of Object.values(searches).flat()) {
    if (report.error) continue
    for (let i = report.steps.length - 1; i >= 0; i--)
      if (report.steps[i].turns.includes(turn)) dropStep(report, i)
    for (const step of report.steps) step.turns = step.turns.map((k) => k - (k > turn))
    for (const rest of report.rests) rest[0] -= rest[0] > turn
  }
}
function dropStep(report, i) {
  report.steps.splice(i, 1)
  report.cameras.splice(i, 1)
}

// The edits that make a scene smaller, one kind after another, big ones first. Each takes
// a copy of the scene. They run from the last to the first, so the places stay right.
const eachReport = (edits) => (scene) =>
  Object.entries(scene.searches).flatMap(([name, reports]) =>
    reports.flatMap((report, k) =>
      report.error ? [] : edits(report, (copy) => copy.searches[name][k], [name, k, reports]),
    ),
  )
const EDITS = [
  ({ truth }) => (truth.length > 1 ? truth.map((_, i) => (copy) => dropTurn(copy, i)) : []),
  ({ searches }) => Object.keys(searches).map((name) => (copy) => delete copy.searches[name]),
  eachReport((_, at, [name, k, { length }]) =>
    k < length - 1 ? [(copy) => copy.searches[name].splice(k, 1)] : [],
  ),
  eachReport(({ blind }, at) => blind.map((_, i) => (copy) => at(copy).blind.splice(i, 1))),
  eachReport(({ steps }, at) => steps.map((_, i) => (copy) => dropStep(at(copy), i))),
  eachReport(({ rests }, at) => rests.map((_, i) => (copy) => at(copy).rests.splice(i, 1))),
]

/** Drop turns, searches, reports and readings one at a time while the scene still fails. */
export function shrink(scene, name, how) {
  const plays = failures(scene, how).get(name)
  if (!plays) throw Error(`Seed ${scene.seed} does not fail with "${name}"`)
  // From here on a search that is not in the scene any more has failed.
  let best = { ...scene, frozen: true }
  for (let smaller = true; smaller;) {
    smaller = false
    for (const edits of EDITS)
      for (const edit of edits(best).toReversed()) {
        const copy = structuredClone(best)
        edit(copy)
        if (!failures(copy, { ...how, plays }).has(name)) continue
        best = copy
        smaller = true
      }
  }
  return { scene: best, plays }
}

const quote = (text) => (text.includes("'") ? JSON.stringify(text) : `'${text}'`)
const turnsText = (list) => quote(list.map(({ move, from, to }) => `${move} ${from}-${to}`).join(', '))
const listText = (value) =>
  JSON.stringify(value)
    .replaceAll(',', ', ')
    .replace(/"(\w+)":/g, '$1: ')
    .replace(/{/g, '{ ')
    .replace(/}/g, ' }')
const reportText = ({ error, covered, steps, rests, blind, cameras }) =>
  error
    ? '{ error: true }'
    : [
        `{ steps: ${turnsText(steps)}`,
        `rests: ${listText(rests)}`,
        `blind: ${listText(blind)}`,
        `cameras: ${listText(cameras)}${covered ? ', progress: true' : ''} }`,
      ].join(', ')

/** The scene as files for the hand-made join cases, one for each play that shows the failure. */
export function caseFiles({ scene, plays }, name) {
  return plays.map((one, i) => {
    const messages = []
    let limit
    try {
      limit = play(scene, one, { messages }).outcome.stats.decoder?.interruption === 'timeout'
    } catch {
      // The messages up to the crash are the case.
    }
    const words = name.toLowerCase().replace(/[^a-z]+/g, '-')
    const id = `property-${scene.seed}-${words}${plays.length > 1 ? '-' + 'ab'[i] : ''}`
    return `// ${id}.mjs
import { turns } from '../lib/notation.mjs'
import { coordinator } from '../lib/coordinator.mjs'

export const id = '${id}'
export const source = 'Made up, npm run join:sweep -- --seed ${scene.seed}: ${name}, order ${one.order}'
export const level = 'analysis'
export const truth = turns(${turnsText(scene.truth)})

const scene = {
  endMs: ${END_MS},
  source: 'manual',
  first: [['gap', 40]],${limit ? '\n  timeLimit: true,' : ''}
  messages: [
${messages.map(([number, report]) => `    [${number}, ${reportText(report)}],`).join('\n')}
  ],
}

export const build = (api) => coordinator(api, truth, scene)
`
  })
}

/** What to print about one failing seed. An endless analysis has no short list of reports. */
export const explain = (seed, name, how) =>
  name.endsWith(ENDLESS)
    ? `Seed ${seed}, ${name}. Turns: ${turnsText(makeScene(seed).truth)}\n`
    : `Seed ${seed}, ${name}. As small as it gets:\n\n` +
      caseFiles(shrink(makeScene(seed), name, how), name).join('\n')
