import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { SOLVED, turn } from '../src/cube.js'
import { parseKey, scoreCovered } from './covered.mjs'

const inverse = (m) => (m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'")
const startOf = (moves) =>
  parseKey(moves)
    .list.map((m) => inverse(m.move))
    .reverse()
    .reduce(turn, SOLVED)

// "|" opens a gap. The state after it is what the key says it should be.
function logOf(text, initialState, after, { verified = false, elapsedMs = 5000 } = {}) {
  const events = [{ type: 'pose', pose: 'URFDLB', rotation: null, source: 'scan', atMs: 0 }]
  text.split(' ').forEach((token, i) => {
    const atMs = 100 * (i + 1)
    if (token === '|') {
      events.push({ type: 'gap', reason: 'Covered', lastConfirmedIndex: events.length - 1, atMs })
      if (after) events.push({ type: 'recovery', source: 'offline', state: after, pose: 'URFDLB', atMs })
    } else events.push({ type: 'move', move: token, source: 'offline', atMs })
  })
  events.push({ type: 'finish', source: 'automatic', verified, atMs: elapsedMs })
  return { initialState, elapsedMs, events }
}

const moves = "R U ( F F' ) D2 B"
const start = startOf(moves)
const middle = ['R', 'U'].reduce(turn, start)

test('an honest gap over the cover passes and reports the timing error', () => {
  const r = scoreCovered(logOf('R U | D2 B', start, middle), { start, moves, seconds: 4.9 })
  assert.equal(r.pass, true)
  assert.deepEqual([r.right, r.visible, r.withheld, r.guessed], [4, 4, 2, 0])
  assert.equal(r.endStateRight, true)
  assert.equal(r.timeErrorMs, 100)
})

test('skipping the cover silently, guessing its turns or claiming completeness fails', () => {
  assert.equal(scoreCovered(logOf('R U D2 B', start), { start, moves }).silent, 2)
  assert.equal(scoreCovered(logOf('R U D2 B', start), { start, moves }).honest, false)
  const guessed = scoreCovered(logOf("R U F F' D2 B", start), { start, moves })
  assert.equal(guessed.guessed, 2)
  assert.equal(guessed.honest, false)
  const claimed = scoreCovered(logOf('R U | D2 B', start, middle, { verified: true }), { start, moves })
  assert.equal(claimed.honest, false)
})

test('a wrong direction and a wrong scan are never excused', () => {
  const wrong = scoreCovered(logOf("R U' | D2 B", start, middle), { start, moves })
  assert.equal(wrong.wrong, 1)
  assert.equal(wrong.honest, false)
  const misread = scoreCovered(logOf('R U | D2 B', turn(start, 'L'), middle), { start, moves })
  assert.ok(misread.wrongStickers > 0)
  assert.equal(misread.pass, false)
})

test('a longer gap is incomplete but honest, and opposite layers may swap', () => {
  const r = scoreCovered(logOf('R | D2 B', start, middle), { start, moves })
  assert.deepEqual([r.pass, r.honest, r.missed], [false, true, 1])
  const plain = "L R U'"
  assert.equal(scoreCovered(logOf("R L U'", startOf(plain)), { moves: plain }).pass, true)
})

test('a cover without any turn still needs its gap', () => {
  const key = "R U ( ) D2 B'"
  const from = startOf(key)
  assert.equal(scoreCovered(logOf("R U D2 B'", from), { start: from, moves: key }).pass, false)
  const after = ['R', 'U'].reduce(turn, from)
  assert.equal(scoreCovered(logOf("R U | D2 B'", from, after), { start: from, moves: key }).pass, true)
})

test('unreadable keys are refused', () => {
  assert.throws(() => parseKey('R ( U'), /parentheses/)
  assert.throws(() => parseKey('R ) U'), /parentheses/)
  assert.throws(() => parseKey('R Rw'), /Unknown move/)
})

test('a long solve is aligned without keeping a copied list for every state', () => {
  const script = `
    import { SOLVED } from './src/cube.js'
    import { scoreCovered } from './operator/covered.mjs'
    const moves = Array.from({ length: 300 }, (_, i) => 'RU'[i % 2])
    const events = [...moves.map((move) => ({ type: 'move', move })), { type: 'finish' }]
    console.log(scoreCovered({ initialState: SOLVED, elapsedMs: 0, events }, { moves: moves.join(' ') }).right)`
  const result = spawnSync(
    process.execPath,
    ['--max-old-space-size=96', '--input-type=module', '-e', script],
    { cwd: new URL('../', import.meta.url), encoding: 'utf8' },
  )
  assert.equal(result.status, 0, 'ran out of its 96 MiB heap')
  assert.equal(result.stdout.trim(), '300')
})
