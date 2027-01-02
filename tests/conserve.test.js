import test from 'node:test'
import assert from 'node:assert/strict'
import { conserve } from './fixtures/conserve.js'

// Of the turns that were made and that the log lacks, none may be in two items. No item
// may name a turn that the log has. A pair has a rest exactly if one was seen between
// its turns. With a verified log and a search that missed nothing, every one of them
// must be listed.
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

// A listed pair is replaced by a pair of another layer that the log holds. No turn is
// listed twice then, and the number of quarter turns is the same as before.
test('a pair of the log in place of a lost one is noticed', () => {
  let swapped
  const spoil = ({ pairs: { list } }, chain) => {
    swapped = false
    const faces = list.flatMap((p) => p.moves.split(' ').map((m) => m[0]))
    const i = chain.findIndex((one, i) => {
      const next = chain[i + 1]
      if (!next || one.before !== next.after || one.moves.length > 1 || next.moves.length > 1) return false
      const { move } = one.moves[0]
      return !move.endsWith('2') && !faces.includes(move[0])
    })
    const pair = list.find((p) => p.moves.split(' ').length === 2)
    if (i < 0 || !pair) return
    const [a, b] = [chain[i], chain[i + 1]]
    const times = { fromMs: Math.round(a.from), toMs: Math.round(b.to) }
    const moves = `${a.moves[0].move} ${b.moves[0].move}`
    Object.assign(pair, { moves, ...times, rest: { forward: true, backward: true } })
    swapped = true
  }
  let count = 0
  for (let seed = 1; seed <= 3000; seed++) {
    const { problems, text } = conserve(seed, { losses: false, missing: false, spoil })
    if (swapped) count++
    assert.equal(problems.length > 0, swapped, text)
  }
  assert.ok(count >= 20, `only ${count} solves with such a pair`)
})

// Known limit, CUBE-91: the list can name a pair with a turn that the log has. Here one
// direction read the log's R' as R R R, and the list names R R R R. Once that is fixed,
// move the seed to the list above and take the ceiling down to 0.
test('the list seldom names a turn that the log has (CUBE-91)', () => {
  const known = 'an item names a turn that the log has'
  const found = []
  for (let seed = 1; seed <= 20000; seed++)
    if (conserve(seed, { losses: false }).problems.includes(known)) found.push(seed)
  assert.ok(found.length <= 1, `seeds ${found.join()}`)
  assert.deepEqual(conserve(12914, { losses: false }).problems, [known])
})
