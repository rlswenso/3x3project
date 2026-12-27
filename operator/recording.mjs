// Observer tool for the four short, fixed-center, solved-finish trials.
// Nothing in the app imports this module or reads the key files.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { readLog } from '../src/offline/record.js'
import { score } from '../bench/score.mjs'
import { parseKey } from './covered.mjs'
import { reference } from './scan.mjs'

const inverse = (m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'")
const setupFor = (moves) => moves.toReversed().map(inverse).join(' ')

export function plans() {
  const before = "R U F' L2 D"
  const after = "R' U2 F D' L"
  return Object.entries({ visible: '', inverse: "( B B' )", single: '( B )', empty: '( )' }).map(
    ([name, middle]) => {
      const moves = [before, middle, after].filter(Boolean).join(' ')
      // B followed by B' cancels only in the setup. Keep both in the key.
      const setup = setupFor((name === 'single' ? before + ' B ' + after : before + ' ' + after).split(' '))
      return {
        name,
        setup,
        start: reference(setup),
        moves,
        observed: false,
        seconds: null,
        fps: null,
        coverMs: middle ? [null, null] : null,
        turns: parseKey(moves).list.map(({ move }) => [move, null, null]),
      }
    },
  )
}

export function prepare(dir) {
  const keys = plans()
  mkdirSync(dir, { mode: 0o700 })
  for (const key of keys)
    writeFileSync(join(dir, key.name + '.json'), JSON.stringify(key, null, 2) + '\n', { flag: 'wx' })
  writeFileSync(join(dir, 'instructions.md'), readFileSync(new URL('recording.md', import.meta.url)), {
    flag: 'wx',
  })
  return keys.map(({ name, setup, moves }) => ({ name, setup, moves }))
}

function interval(pair, label) {
  if (
    !Array.isArray(pair) ||
    pair.length !== 2 ||
    !pair.every(Number.isFinite) ||
    pair[0] < 0 ||
    pair[0] >= pair[1]
  )
    throw Error('Missing or invalid millisecond interval for ' + label)
  return { from: pair[0], to: pair[1] }
}

export function checkRecording(raw, diagnostics, key) {
  const log = readLog(raw)
  if (diagnostics.edited !== false || log.events.some((e) => e.source === 'manual' && e.type !== 'finish'))
    throw Error('Use the original unedited log and diagnostics.')
  if (
    diagnostics.state !== log.initialState ||
    !isDeepStrictEqual(diagnostics.events, raw.events) ||
    Math.round(diagnostics.toMs - diagnostics.fromMs) !== log.elapsedMs ||
    !diagnostics.recording?.frames
  )
    throw Error('The log and diagnostics do not match.')
  if (key.observed !== true) throw Error('Independent move observations are missing.')
  const { list, covers } = parseKey(key.moves)
  if (!list.length || list.length !== key.turns?.length || covers.length > 1)
    throw Error('Expected one row per turn and at most one cover.')
  if (reference(setupFor(list.map((t) => t.move))) !== key.start || reference(key.setup) !== key.start)
    throw Error('Check the independent start, setup and solved finish.')
  if (!(Number.isFinite(key.fps) && key.fps > 0)) throw Error('Missing observation frame rate.')
  if (key.seconds != null && !(Number.isFinite(key.seconds) && key.seconds > 0))
    throw Error('Invalid independent timer value.')
  if (!covers.length && key.coverMs != null) throw Error('Unexpected cover interval.')
  const window = covers.length ? interval(key.coverMs, 'cover') : null
  let previous = 0
  const truth = list.map(({ move, covered }, i) => {
    const [label, ...times] = key.turns[i]
    const { from, to } = interval(times, 'turn ' + (i + 1))
    if (label !== move || from < previous || to > log.elapsedMs)
      throw Error('Check move and timing for turn ' + (i + 1))
    previous = to
    if (window) {
      const fits = covered
        ? from > window.from && to < window.to
        : i < covers[0]
          ? to < window.from
          : from > window.to
      if (!fits || window.to > log.elapsedMs) throw Error('Cover and turn times disagree.')
    }
    return { move, from, to }
  })
  const result = score(log, {
    initialState: key.start,
    truth,
    covers: window ? [window] : [],
    fps: key.fps,
    seconds: key.seconds,
    transitionMs: null,
  })
  const passed = window ? result.coverPass : result.exact
  return {
    sequence: passed ? 'pass' : result.safe ? 'incomplete' : 'fail',
    ...result,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, ...args] = process.argv.slice(2)
  if (action === 'prepare' && args.length === 1) console.table(prepare(args[0]))
  else if (action === 'score' && args.length === 3) {
    const result = checkRecording(...args.map((file) => JSON.parse(readFileSync(file, 'utf8'))))
    console.log(JSON.stringify(result, null, 2))
    if (result.sequence !== 'pass') process.exitCode = 1
  } else throw Error('Expected prepare NEW_DIRECTORY or score LOG DIAGNOSTICS OBSERVER_KEY')
}
