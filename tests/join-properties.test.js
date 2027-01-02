// Made-up readings through the real join, against what must always hold. The join is known
// to break some of it, so each failure class has a ceiling: the seeds that fail today.
// More failures or a new class fail the test. Lower the ceilings when a fix lands, with
// `npm run join:sweep -- --store`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { explain, failures, PROPERTIES, shrink, tally, withoutRecord } from './fixtures/join-properties.js'
import { judge, makeScene } from './fixtures/join-scenes.js'
import { drive, startOf } from './fixtures/stages.js'

const { test: known } = JSON.parse(readFileSync(new URL('fixtures/join-ceilings.json', import.meta.url)))
const bare = await withoutRecord()
const found = tally(known.from, known.count, { bare })

for (const [property, promise] of Object.entries(PROPERTIES)) {
  const skip = property === 'side record' && !bare && 'this checkout keeps no record of lost turns'
  test(`${known.count} made-up solves: ${promise}`, { skip }, (t) => {
    const names = new Set([...Object.keys(found), ...Object.keys(known.seeds)])
    for (const name of names) {
      if (name.split(':')[0] !== property) continue
      const [seeds, ceiling] = [found[name] ?? [], known.seeds[name] ?? []]
      const fresh = seeds.filter((seed) => !ceiling.includes(seed))
      t.diagnostic(`${name}: ${seeds.length} of at most ${ceiling.length}, ${fresh.length} new`)
      if (seeds.length > ceiling.length)
        assert.fail(
          `${name}: ${seeds.length} seeds fail, at most ${ceiling.length} may. New: ${fresh.join(', ')}\n` +
            explain(fresh[0], name, { bare }),
        )
    }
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
  const lost = { events: [{ type: 'recovery', state: 'another', atMs: 5 }, { verified: false }] }
  assert.deepEqual(judge(lost, scene), ['invented: resumes in a state never held'])
  const resumed = {
    events: [{ type: 'recovery', state: startOf("R U U' F"), atMs: 5 }, { verified: false }],
  }
  assert.deepEqual(judge(resumed, scene), [])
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
    'crash: planted': () => {
      throw Error('planted')
    },
  }
  for (const [name, change] of Object.entries(faults)) {
    const run = planted(change)
    const seed = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((s) => failures(makeScene(s), { run }).has(name))
    assert.ok(seed, name)
    const { scene: small } = shrink(makeScene(seed), name, { run })
    assert.equal(small.truth.length, 1, name)
    assert.match(
      explain(seed, name, { run }),
      /export const build = \(api\) => coordinator\(api, truth, scene\)/,
    )
  }
})
