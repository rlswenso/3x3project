import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FACES, regrip } from '../src/cube.js'
import { trials, ids, parseCSV, score, summarizeLog } from './score.mjs'

const blank = readFileSync(new URL('trials.csv', import.meta.url), 'utf8')
const count = (arr, value) => arr.filter((v) => v === value).length

test('all 30 independently generated scripts balance face groups, directions and regrips in view coordinates', () => {
  for (const group of 'ABC') {
    const faces = [],
      amounts = [],
      regrips = []
    for (const [id, { view, expected, pose }] of trials) {
      if (id[0] !== group) continue
      let frame = FACES
      const actions = view.split(' ')
      assert.equal(actions.length, 8)
      assert.equal(actions.filter((t) => /^[xyz]/.test(t)).length, 1)
      const canonical = actions.map((t) => {
        assert.match(t, /^[URFDLBxyz]['2]?$/)
        if (/^[xyz]/.test(t)) {
          frame = regrip(frame, t)
          regrips.push(t)
          return t
        }
        faces.push(t[0])
        amounts.push(t.slice(1))
        return frame[FACES.indexOf(t[0])] + t.slice(1)
      })
      assert.equal(canonical.join(' '), expected)
      assert.equal(frame[0] + frame[2] + frame[1], pose)
    }
    assert.equal(faces.length, 70)
    assert.equal(faces.filter((f) => 'URF'.includes(f)).length, 35)
    assert.ok([...FACES].every((f) => [11, 12].includes(count(faces, f))))
    assert.ok(['', "'", '2'].every((a) => [23, 24].includes(count(amounts, a))))
    assert.equal(new Set(regrips).size, 9)
  }
})

test('empty sheet stays pending and quoted spreadsheet fields survive', () => {
  const rows = parseCSV(blank.trimEnd() + '"Room 1,\nsecond ""light"""')
  assert.equal(rows.at(-1).notes, 'Room 1,\nsecond "light"')
  assert.deepEqual(
    rows.map((r) => r.trial),
    ids,
  )
  assert.match(score(rows), /PENDING/)
})

// Purely synthetic scorecard. Nothing here has been measured on hardware.
function sample() {
  return parseCSV(blank).map(({ trial }) => {
    const isLoss = trial.startsWith('D') && trial !== 'D01'
    return {
      trial,
      execution: 'ok',
      history: trial.startsWith('S') ? 'unverified' : 'verified',
      active_s: '7',
      transcript: trials.get(trial)?.expected ?? (trial === 'D01' ? 'y' : '-'),
      gaps: isLoss ? '1' : '0',
      recovery_ms: isLoss ? (trial === 'D03' ? '1400' : 'open') : '',
      wrong_turns: '0',
      wrong_poses: '0',
      false_recoveries: '0',
      clock_ok: 'yes',
      freeze_ok: 'yes',
      outcome_ok: 'yes',
      delivered_fps: '30',
      processed_fps: '28',
      skips: '4',
      p95_ms: '150',
      within_150: '95',
      processed: '100',
      latency_origin: 'presentation',
      conditions: 'TEST ONLY',
    }
  })
}

test('ordinary sequences require coverage even when observed tokens agree', () => {
  const rows = sample()
  Object.assign(rows[0], { gaps: '1', recovery_ms: 'open' })
  assert.match(score(rows), /9 exact[\s\S]*PASS/)
  rows[1].transcript = rows[1].transcript.split(' ').reverse().join(' ')
  assert.match(score(rows), /MISS/)
})

test('synthetic gate catches a single false recovery, wrong move, mishandled loss, or slow pooled p95', () => {
  for (const [index, key, value] of [
    [32, 'false_recoveries', '1'],
    [0, 'wrong_turns', '1'],
    [31, 'clock_ok', 'no'],
    [31, 'freeze_ok', 'no'],
    [31, 'recovery_ms', '500'],
    [32, 'recovery_ms', 'open'],
    [1, 'within_150', '94'],
  ]) {
    const rows = sample()
    rows[index][key] = value
    assert.match(score(rows), /MISS/)
  }
})

test('deviations and unknown ordinary history cannot yield a pass', () => {
  const rows = sample()
  rows[1].execution = 'deviation'
  rows[2].history = 'unverified'
  assert.match(score(rows), /PENDING/)
})

test('one wrong pose blocks the gate for an ordinary, deliberate or solve trial', () => {
  for (const id of ['A01', 'D01', 'S01']) {
    const rows = sample()
    rows.find((r) => r.trial === id).wrong_poses = '1'
    assert.match(score(rows), /MISS .*wrong pose commitment/)
  }
})

test('script check distinguishes an omitted action from a wrong, extra or reordered commitment', () => {
  const rows = sample()
  const correct = rows[0].transcript
  rows[0].transcript = correct.replace(' z ', ' ')
  assert.match(score(rows), /9 exact[\s\S]*PASS/)
  for (const replacement of ['B L2 x', 'B L2 z z', "B' L2 z", 'B z L2']) {
    rows[0].transcript = correct.replace('B L2 z', replacement)
    assert.match(score(rows), /MISS/)
  }
})

test('mixed or callback timestamps leave latency pending while known misses still surface', () => {
  for (const origin of ['mixed', 'callback']) {
    const rows = sample()
    rows[0].latency_origin = origin
    assert.match(score(rows), /latency unverified for A01[\s\S]*PENDING/)
    assert.doesNotMatch(score(rows), /PASS/)
    rows[1].wrong_poses = '1'
    assert.match(score(rows), /MISS .*wrong pose commitment/)
  }
})

test('missing frame counts leave the gate pending while impossible measurements are rejected', () => {
  const rows = sample()
  delete rows[0].within_150
  assert.match(score(rows), /A01 missing within_150[\s\S]*PENDING/)
  rows[0].within_150 = '101'
  assert.throws(() => score(rows), /Check latency counts at A01/)
})

test('log transcript ignores initial pose and preserves recovered and unresolved losses', () => {
  const events = [
    { type: 'pose', atMs: 0, rotation: null },
    { type: 'move', move: "U'" },
    { type: 'gap', atMs: 75 },
    { type: 'recovery', atMs: 200 },
    { type: 'pose', rotation: 'x' },
    { type: 'gap', atMs: 285 },
    { type: 'finish', atMs: 380 },
  ]
  assert.deepEqual(summarizeLog({ events }), { transcript: "U' x", gaps: 2, recovery_ms: '125 open' })
})
