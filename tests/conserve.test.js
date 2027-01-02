import test from 'node:test'
import assert from 'node:assert/strict'
import { conserve } from './fixtures/conserve.js'

// Of the turns that were made and that the log lacks, none may be in two items, and a
// pair has a rest exactly if one was seen between its turns. With a verified log and a
// search that missed nothing, every one of them must be listed.
// Few made-up cases tell some faults apart. Those that do are named by their seeds.
for (const [name, options, seeds] of [
  ['searches that miss nothing', { losses: false, missing: false }, []],
  ['searches that miss some pairs', { losses: false }, [8468, 10696, 25659]],
  ['searches with late times', { losses: false, drift: 550 }, []],
  ['losses of the cube', {}, [715, 1583, 4300, 8771]],
  ['losses and late times', { drift: 300 }, [8365, 10168, 16694]],
  ['losses, and no search that misses a pair', { missing: false }, [694, 1319, 6363]],
])
  test(`every lost turn is listed at most once, with ${name}`, () => {
    const first = Array.from({ length: 300 }, (_, i) => i + 1)
    const runs = [...first, ...seeds].map((seed) => conserve(seed, options))
    for (const { problems, text } of runs) assert.deepEqual(problems, [], text)
    // The cases must hold what they are for.
    const total = (k) => runs.reduce((n, { counts }) => n + counts[k], 0)
    assert.ok(total(2) > 200 && runs.some((r) => r.verified))
    assert.equal(total(0) > 0 && total(1) > 0, options.losses !== false)
  })
