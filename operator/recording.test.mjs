import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { SOLVED, turn } from '../src/cube.js'
import { parseKey } from './covered.mjs'
import { checkRecording, plans, prepare } from './recording.mjs'

// Artificial logs with reference motion windows, never hardware results.
function sample(name) {
  const key = plans().find((p) => p.name === name)
  const { list } = parseKey(key.moves)
  let state = key.start
  const events = [{ type: 'pose', atMs: 0, pose: 'URFDLB', source: 'scan' }]
  let t = 500
  const move = (i) => {
    const { move, covered } = list[i]
    state = turn(state, move)
    key.turns[i] = [move, t, t + 110]
    if (!covered) events.push({ type: 'move', atMs: t + 110, move, source: 'offline' })
    t += 300
  }
  for (let i = 0; i < 5; i++) move(i)
  if (key.coverMs) {
    events.push({ type: 'gap', atMs: t - 100, lastConfirmedIndex: events.length - 1, reason: 'Loss' })
    key.coverMs = [t, t + 1200]
    t += 200
    for (let i = 5; i < list.length - 5; i++) move(i)
    t = key.coverMs[1] + 100
    events.push({ type: 'recovery', atMs: t, state, pose: 'URFDLB', source: 'offline' })
    t += 120
  }
  for (let i = list.length - 5; i < list.length; i++) move(i)
  assert.equal(state, SOLVED)
  events.push({ type: 'finish', atMs: t, verified: !key.coverMs, source: 'automatic' })
  Object.assign(key, { observed: true, fps: 60, seconds: (t - 10) / 1000 })
  const log = { events, initialState: key.start, elapsedMs: t }
  const report = {
    state: key.start,
    events,
    fromMs: 500,
    toMs: 500 + t,
    edited: false,
    recording: { frames: 280 },
  }
  return [log, report, key]
}

test('prepared keys match the card, have no observations and never overwrite existing work', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'cube-observer-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const dir = join(scratch, 'trial')
  const rows = prepare(dir)
  assert.deepEqual(
    rows.map((r) => r.name),
    ['visible', 'inverse', 'single', 'empty'],
  )
  const card = readFileSync(join(dir, 'instructions.md'), 'utf8')
  for (const { name, setup, moves } of rows) {
    const key = JSON.parse(readFileSync(join(dir, name + '.json')))
    assert.equal(key.observed, false)
    assert.ok(card.includes('| ' + name + ' | `' + setup + '` | `' + moves + '`'))
  }
  assert.throws(() => prepare(dir), /EEXIST/)
})

test('all four setups solve and require independent clock and recovery checks', () => {
  for (const { name } of plans()) {
    const result = checkRecording(...sample(name))
    assert.equal(result.sequence, 'pass')
    assert.equal(result.ordered.timeErrorMs, 10)
    assert.equal(result.ordered.right, 10)
    assert.equal(result.exact, name === 'visible')
    if (result.coverPass) assert.equal(result.windows[0].fullOcclusionSpanned, null)
  }
})

test('an early gap closure, a wrong recovery or an untimely event fails even with the right names', () => {
  const [log, report, key] = sample('single')
  const jump = log.events.find((e) => e.type === 'recovery')
  jump.atMs = key.coverMs[1] - 10
  assert.equal(checkRecording(log, report, key).sequence, 'fail')
  jump.atMs += 100
  jump.state = SOLVED
  assert.equal(checkRecording(log, report, key).recoveryErrors, 1)
  const visible = sample('visible')
  visible[0].events[1].atMs = 1
  assert.equal(checkRecording(...visible).sequence, 'fail')
})

test('incomplete observations, changed setup, edits and unrelated diagnostics cannot pass', () => {
  const [log, report, key] = sample('inverse')
  const check = (overrides) => checkRecording(log, report, { ...key, ...overrides })
  assert.throws(() => check({ observed: false }), /observations/)
  assert.throws(() => check({ coverMs: [null, null] }), /interval/)
  assert.throws(() => check({ coverMs: [400, 2000] }), /disagree/)
  assert.throws(() => check({ fps: 0 }), /frame rate/)
  assert.throws(() => check({ setup: 'D' }), /setup/)
  assert.throws(() => checkRecording(log, { ...report, edited: true }, key), /unedited/)
  assert.throws(() => checkRecording(log, { ...report, events: [] }, key), /match/)
})
