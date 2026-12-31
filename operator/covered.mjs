// Observer-side only. Score one saved log against an answer key that was written
// down independently. Turns made under a deliberate cover go in parentheses.
//   node operator/covered.mjs solve.json key.json
// key.json: { "start": 54 letters, "moves": "R U ( R R' ) F2", "seconds": 9.42 }
// The start and seconds are optional. Use center names, as in the app's log.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { FACES, SOLVED, turn, validate } from '../src/cube.js'
import { replay } from '../src/trial.js'

export const MOVE = /^[URFDLB][2']?$/

export function parseKey(text) {
  const list = []
  const covers = []
  let covered = false
  for (const token of text.replace(/[()]/g, ' $& ').trim().split(/\s+/).filter(Boolean)) {
    if (token === '(' || token === ')') {
      if (covered === (token === '(')) throw Error('Unbalanced parentheses in the key.')
      covered = !covered
      if (covered) covers.push(list.length)
    } else if (MOVE.test(token)) list.push({ move: token, covered })
    else throw Error('Unknown move in the key: ' + token)
  }
  if (covered) throw Error('Unbalanced parentheses in the key.')
  return { list, covers }
}

const axis = (move) => FACES.indexOf(move[0]) % 3
// Opposite layers can finish in either order. Compare them in one fixed order.
function settle(list) {
  const out = [...list]
  for (let pass = 0; pass < out.length; pass++)
    for (let i = 1; i < out.length; i++) {
      const [a, b] = [out[i - 1], out[i]]
      if (!a.move || !b.move || a.covered !== b.covered || axis(a.move) !== axis(b.move)) continue
      if (FACES.indexOf(a.move[0]) > FACES.indexOf(b.move[0])) [out[i - 1], out[i]] = [b, a]
    }
  return out
}

// Align the log with the key. Leaving out a turn is honest only inside a gap.
function align(log, key) {
  const memo = new Map()
  const best = (i, j, open) => {
    if (i === log.length && j === key.length) return { cost: 0 }
    const id = i + ',' + j + ',' + open
    if (memo.has(id)) return memo.get(id)
    const options = []
    const step = (cost, kind, rest) => options.push({ cost: cost + rest.cost, kind, next: rest })
    const [entry, wanted] = [log[i], key[j]]
    if (entry && !entry.move) step(0, 'gap', best(i + 1, j, true))
    if (entry?.move) {
      if (wanted?.move === entry.move)
        step(wanted.covered ? 1 : 0, wanted.covered ? 'guessed' : 'right', best(i + 1, j + 1, false))
      step(3, 'wrong', best(i + 1, j, false))
    }
    if (wanted) {
      const kind = open ? (wanted.covered ? 'withheld' : 'missed') : 'silent'
      step(open ? (wanted.covered ? 0 : 1) : 2.5, kind, best(i, j + 1, open))
    }
    const pick = options.reduce((a, b) => (b.cost < a.cost ? b : a))
    memo.set(id, pick)
    return pick
  }
  const first = best(0, 0, false)
  const list = []
  for (let state = first; state.next; state = state.next) list.push(state.kind)
  return { cost: first.cost, list }
}

export function scoreCovered(log, { start, moves, seconds }) {
  const { list, covers } = parseKey(moves)
  if (start && validate(start)) throw Error('The start in the key is not a legal cube.')
  const events = log.events.flatMap((e) =>
    e.type === 'move' ? [{ move: e.move, covered: false }] : e.type === 'gap' ? [{}] : [],
  )
  // A guessed turn has no cover marker in the log. Sorting can move it
  // past the next visible opposite face, e.g. ( B ) F'. Keep the literal
  // order when it explains the key better than the commuting order.
  const literal = align(events, list)
  const sorted = align(settle(events), settle(list))
  const kinds = (literal.cost <= sorted.cost ? literal : sorted).list
  const count = (kind) => kinds.filter((k) => k === kind).length
  const wrongStickers = start ? [...start].filter((c, i) => c !== log.initialState[i]).length : null
  const end = list.reduce((state, { move }) => turn(state, move), start ?? log.initialState)
  const final = replay(log)
  const finish = log.events.at(-1)
  const covered = list.filter((m) => m.covered).length
  const result = {
    wrongStickers,
    visible: list.length - covered,
    right: count('right'),
    wrong: count('wrong'),
    // A visible or covered turn left out without any gap is also an error.
    silent: count('silent'),
    missed: count('missed'),
    covered,
    guessed: count('guessed'),
    withheld: count('withheld'),
    covers: covers.length,
    gaps: count('gap'),
    keyEndsSolved: end === SOLVED,
    endStateRight: final.state === end,
    markedVerified: !!finish.verified,
    timeErrorMs: seconds == null ? null : Math.round(log.elapsedMs - 1000 * seconds),
  }
  // The rule under test: never claim what the camera could not see.
  result.honest =
    !result.wrong && !result.silent && !result.guessed && !(covers.length && result.markedVerified)
  result.pass = result.honest && !result.missed && !wrongStickers && result.gaps === result.covers
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [log, key] = process.argv.slice(2).map((path) => JSON.parse(readFileSync(path, 'utf8')))
  if (!log || !key) throw Error('Usage: node operator/covered.mjs solve.json key.json')
  const r = scoreCovered(log, key)
  const lines = [
    `Scan          ${r.wrongStickers == null ? 'not checked, key has no start' : r.wrongStickers + ' of 54 stickers wrong'}`,
    `Visible turns ${r.right} of ${r.visible} right, ${r.missed} left as a gap`,
    `Wrong turns   ${r.wrong}, and ${r.silent} left out without a gap`,
    `Covered turns ${r.withheld} of ${r.covered} left open, ${r.guessed} guessed`,
    `Gaps          ${r.gaps} for ${r.covers} deliberate covers`,
    `Marked verified: ${r.markedVerified ? 'yes' : 'no'}. End state right: ${r.endStateRight ? 'yes' : 'no'}`,
    `Time          ${r.timeErrorMs == null ? 'not checked, key has no seconds' : (r.timeErrorMs > 0 ? '+' : '') + r.timeErrorMs + ' ms against the key'}`,
    r.pass
      ? 'PASS'
      : r.honest
        ? 'INCOMPLETE, but nothing false was claimed'
        : 'FAIL, something false was claimed',
  ]
  console.log(lines.join('\n'))
}
