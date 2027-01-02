// Made-up readings through the real join, against what must always hold. The join is known
// to break some of it, so the seeds that fail today are listed for each failure class. Any
// other seed fails the test. A listed seed that is right again only gives a note, as a fix
// should not turn the test red. Until the list is shortened it may break again unnoticed, so
// shorten it with the fix: `npm run join:sweep -- --store`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  compare,
  explain,
  failures,
  PROPERTIES,
  shrink,
  tally,
  withoutRecord,
} from './fixtures/join-properties.js'
import { SOLVED } from '../src/cube.js'
import { ENDLESS, judge, makeScene } from './fixtures/join-scenes.js'
import { drive, startOf } from './fixtures/stages.js'

const { test: known } = JSON.parse(readFileSync(new URL('fixtures/join-known.json', import.meta.url)))
const bare = await withoutRecord()
const found = compare(tally(known.from, known.count, { bare }), known.seeds)

for (const [property, promise] of Object.entries(PROPERTIES)) {
  const skip = property === 'side record' && !bare && 'this checkout keeps no record of lost turns'
  test(`${known.count} made-up solves: ${promise}`, { skip }, (t) => {
    const worse = []
    for (const { name, now, fresh, fixed } of found) {
      if (name.split(':')[0] !== property) continue
      t.diagnostic(`${name}: ${now.length} seeds fail, ${fresh.length} of them new`)
      if (fixed.length) t.diagnostic(`FIXED, take off the list with --store: ${name}: ${fixed.join(', ')}`)
      if (fresh.length)
        worse.push(`${name}: new seeds ${fresh.join(', ')}\n${explain(fresh[0], name, { bare })}`)
    }
    assert.ok(!worse.length, worse.join('\n'))
  })
}

const scene = {
  truth: ['R', 'U', "U'", 'F'].map((move, i) => ({ move, from: 100 + 300 * i, to: 190 + 300 * i })),
}
const logOf = (moves, verified = true) => ({
  events: [
    ...moves.map(([move, atMs]) => ({ type: move.length > 2 ? move : 'move', move, atMs })),
    { verified },
  ],
})
const ALL = [
  ['R', 190],
  ['U', 490],
  ["U'", 790],
  ['F', 1090],
]

test('the judge knows a right log from each kind of wrong one', () => {
  const [right, , , last] = ALL
  assert.deepEqual(judge(logOf(ALL), scene), [])
  assert.deepEqual(judge(logOf([right, last], false), scene), [])
  assert.deepEqual(judge(logOf([right, last]), scene), ['falsely verified: moves missing'])
  assert.deepEqual(judge(logOf([...ALL, ['gap', 1200]]), scene), ['falsely verified: a gap'])
  assert.deepEqual(judge(logOf([right, ['B', 490]], false), scene), ['invented: a move never made'])
  assert.deepEqual(judge(logOf([last], false), scene), ['invented: a move from a state never held'])
  // The right turn, but at a time when nothing of the kind was made.
  assert.deepEqual(judge(logOf([['R', 1500]]), scene), [
    'invented: a move never made',
    'falsely verified: a wrong log',
  ])
  // A half turn needs two quarter turns of its layer.
  assert.deepEqual(judge(logOf([['R2', 190]], false), scene), ['invented: a move never made'])
})

test('the judge wants the time of a turn that was made, not one between two of them', () => {
  const far = { truth: [100, 500, 2100].map((from, i) => ({ move: i ? 'U' : "U'", from, to: from + 90 })) }
  for (const [atMs, right] of [
    [1190, true],
    [1191, false],
    [1499, false],
    [1500, true],
  ])
    assert.deepEqual(judge(logOf([['U', atMs]], false), far), right ? [] : ['invented: a move never made'])
})

test('the judge wants the state that the cube held when the log resumes', () => {
  const start = startOf("R U U' F")
  const wrong = ['invented: a wrong state after a gap']
  const resume = (state, atMs, ...more) =>
    judge({ events: [{ type: 'recovery', state, atMs }, ...more, { verified: false }] }, scene)
  assert.deepEqual(resume(start, 50), [])
  assert.deepEqual(resume(SOLVED, 2000), [])
  assert.deepEqual(resume('another', 50), wrong)
  // Held, but later or earlier than that.
  assert.deepEqual(resume(SOLVED, 50), wrong)
  assert.deepEqual(resume(SOLVED, 999), wrong)
  assert.deepEqual(resume(start, 2000), wrong)
  // At the start of a turn that a search read late, but not later.
  assert.deepEqual(resume(start, 340), [])
  assert.deepEqual(resume(start, 341), wrong)
  // A mistake before a gap does not hide one after it.
  const both = [
    { type: 'move', move: 'B', atMs: 190 },
    { type: 'recovery', state: start, atMs: 2000 },
  ]
  assert.deepEqual(judge({ events: [...both, { verified: false }] }, scene), [
    'invented: a move never made',
    ...wrong,
  ])
})

test('a seed is compared with the list, not only the number of seeds', () => {
  const [one] = compare({ a: [1, 3] }, { a: '1 2' })
  assert.deepEqual(one, { name: 'a', now: [1, 3], fresh: [3], fixed: [2] })
  assert.deepEqual(compare({ b: [4] }, {})[0].fresh, [4])
  assert.deepEqual(compare({}, { c: '5' })[0].fixed, [5])
})

// Faults planted after the real join, so that they do not depend on what it gets wrong.
const planted = (change) => (input, pick) => {
  const out = drive(input, pick)
  const log = structuredClone(out.outcome.log)
  change(log, out)
  return { ...out, outcome: { ...out.outcome, log } }
}

test('planted faults are found, made small and printed as a join case', () => {
  const faults = {
    'falsely verified: moves missing': ({ events }) => {
      events.splice(0, events.length - 1)
      events[0].verified = true
    },
    'order: another verdict': ({ events }, { heard }) => {
      events.at(-1).verified = heard.find(({ next }) => next >= 0).name === '1F'
    },
    "crash: can't join": () => {
      throw Error("can't join")
    },
  }
  for (const [name, change] of Object.entries(faults)) {
    const run = planted(change)
    const seed = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((s) => failures(makeScene(s), { run }).has(name))
    assert.ok(seed, name)
    const { scene: small } = shrink(makeScene(seed), name, { run })
    assert.equal(small.truth.length, 1, name)
    const text = explain(seed, name, { run })
    assert.match(text, /export const build = \(api\) => coordinator\(api, truth, scene\)/)
    assert.ok(JSON.parse(text.match(/^export const source = (.*)$/m)[1]).includes(name))
  }
})

test('an analysis without an end does not hide what the other orders show', () => {
  let plays = 0
  const run = () => {
    throw Error(plays++ ? 'planted' : ENDLESS)
  }
  assert.deepEqual([...failures(makeScene(1), { run }).keys()], ['crash: ' + ENDLESS, 'crash: planted'])
})
