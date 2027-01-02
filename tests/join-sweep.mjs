// The properties of tests/join-properties.test.js on as many made-up solves as wanted.
//   npm run join:sweep                       the stored range, against its stored seeds
//   npm run join:sweep -- 50001 100000       that many seeds from that one on
//   npm run join:sweep -- --seed 42          every failure of one seed, as join cases
//   npm run join:sweep -- --store            measure both stored ranges and keep the result
import { readFileSync, writeFileSync } from 'node:fs'
import { compare, explain, failures, tally, withoutRecord } from './fixtures/join-properties.js'
import { makeScene } from './fixtures/join-scenes.js'

const FILE = new URL('fixtures/join-known.json', import.meta.url)
const known = JSON.parse(readFileSync(FILE))
const args = process.argv.slice(2)
const bare = await withoutRecord()
if (!bare) console.log('No record of lost turns in this checkout: that property is not checked.')

// One line of seeds for each class.
const listed = (seeds) =>
  Object.fromEntries(
    Object.keys(seeds)
      .sort()
      .map((name) => [name, seeds[name].join(' ')]),
  )

function sweep(from, count) {
  const start = performance.now()
  const seeds = tally(from, count, { bare })
  const minutes = (performance.now() - start) / 60000
  console.log(`Seeds ${from} to ${from + count - 1}: ${Math.round(count / minutes)} a minute`)
  return seeds
}

if (args[0] === '--seed') {
  const seed = Number(args[1])
  const names = [...failures(makeScene(seed), { bare }).keys()]
  console.log(names.map((name) => explain(seed, name, { bare })).join('\n') || `Seed ${seed} fails nothing`)
} else if (args[0] === '--store') {
  for (const range of [known.test, known.sweep]) {
    const seeds = sweep(range.from, range.count)
    range.seeds = listed(seeds)
    for (const name of Object.keys(range.seeds)) console.log(`${name}: ${seeds[name].length}`)
  }
  writeFileSync(FILE, JSON.stringify(known, null, 2) + '\n')
} else {
  const [from, count] = args.length ? args.map(Number) : [known.sweep.from, known.sweep.count]
  if (!(from > 0 && count > 0)) throw Error('Give the first seed and how many')
  const stored = from === known.sweep.from && count === known.sweep.count
  for (const { name, now, fresh, fixed } of compare(sweep(from, count), known.sweep.seeds)) {
    if (!stored) {
      // Nothing is known of these seeds, only of the classes.
      if (now.length) console.log(`${name}: ${now.length}, first ${now.slice(0, 10).join(', ')}`)
      if (now.length && !known.sweep.seeds[name]) console.log(explain(now[0], name, { bare }))
      continue
    }
    console.log(`${name}: ${now.length}, ${fresh.length} new, ${fixed.length} fixed`)
    if (!fresh.length) continue
    process.exitCode = 1
    console.log(`NEW: ${fresh.join(', ')}\n${explain(fresh[0], name, { bare })}`)
  }
}
