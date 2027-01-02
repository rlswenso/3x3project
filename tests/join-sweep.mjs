// The properties of tests/join-properties.test.js on as many made-up solves as wanted.
//   npm run join:sweep                       the stored range, against its stored counts
//   npm run join:sweep -- 50001 100000       that many seeds from that one on
//   npm run join:sweep -- --seed 42          every failure of one seed, as join cases
//   npm run join:sweep -- --store            measure both stored ranges and keep the result
import { readFileSync, writeFileSync } from 'node:fs'
import { explain, failures, tally, withoutRecord } from './fixtures/join-properties.js'
import { makeScene } from './fixtures/join-scenes.js'

const FILE = new URL('fixtures/join-ceilings.json', import.meta.url)
const known = JSON.parse(readFileSync(FILE))
const args = process.argv.slice(2)
const bare = await withoutRecord()
if (!bare) console.log('No record of lost turns in this checkout: that property is not checked.')

const counts = (seeds) =>
  Object.fromEntries(
    Object.keys(seeds)
      .sort()
      .map((name) => [name, seeds[name].length]),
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
  known.test.seeds = sweep(known.test.from, known.test.count)
  known.sweep.counts = counts(sweep(known.sweep.from, known.sweep.count))
  writeFileSync(FILE, JSON.stringify(known, null, 2) + '\n')
  console.log(counts(known.test.seeds), known.sweep.counts)
  console.log('Stored. Run npm run format.')
} else {
  const [from, count] = args.length ? args.map(Number) : [known.sweep.from, known.sweep.count]
  if (!(from > 0 && count > 0)) throw Error('Give the first seed and how many')
  const same = from === known.sweep.from && count === known.sweep.count
  const seeds = sweep(from, count)
  for (const [name, n] of Object.entries(counts(seeds))) {
    const ceiling = same ? (known.sweep.counts[name] ?? 0) : null
    const over = same && n > ceiling
    if (over) process.exitCode = 1
    console.log(
      `${over ? 'WORSE ' : ''}${name}: ${n}${same ? ` of at most ${ceiling}` : ''}, first ${seeds[name][0]}`,
    )
    if (over || (!same && !(name in known.sweep.counts)))
      console.log(explain(seeds[name][0], name, { bare }))
  }
}
