// Local observer-side diagnostic, not part of the pilot. Decode one generated
// case with glide on and off and show where a reported time first leaves its
// expected interval. Optional moves replace the script but keep the seed.
//   node bench/timing.mjs CASE ["MOVES"]
import { defaults } from '../src/offline/decoder/search.js'
import { cases, settings } from './cases.mjs'
import { snapshot } from './pilot.mjs'
import { measure } from './run.mjs'
import { timing } from './score.mjs'

const [id, moves, ...rest] = process.argv.slice(2)
if (!/^\d+$/.test(id) || !cases[id] || rest.length) throw Error('Expected case 0..23 and optional moves')
const spec = { ...cases[id], ...(moves ? { moves } : {}) }
const source = snapshot()
const result = { source, node: process.version, case: Number(id), spec, settings }
const ms = (n) => Math.round(n * 10) / 10
const show = (s) => (s ? ms(s.atMs) + (s.departsMs ? ` (${ms(s.departsMs)} outside)` : '') : 'not read')
const lines = []
for (const variant of ['on', 'off']) {
  const options = { ...defaults, ...settings, glide: variant === 'on' }
  const observe = ({ log, clip, estimates }) => {
    result[variant] = { ...timing(log, clip, estimates), estimates }
  }
  const { digest, score } = measure(id, variant, options, false, { spec, observe })
  if (result.digest && result.digest !== digest) throw Error('Mismatched input')
  result.digest = digest
  const t = Object.assign(result[variant], {
    safe: score.safe,
    exact: score.exact,
    unmatched: score.unmatched,
  })
  lines.push(
    `glide ${variant}: verified ${t.verified}, sequence ${t.sequenceRight ? 'right' : t.ambiguous ? 'ambiguous' : 'wrong'}, on time ${t.onTime}, scorer agrees ${t.scorerAgrees}`,
    ...t.moves.map((m) => {
      const { forward, backward } = m.stages ?? {}
      const window = `${m.expected.padEnd(2)} [${ms(m.earliest)}, ${ms(m.latest)}] ${m.status}`
      if (!m.stages) return '  ' + window + (m.reported ? ` ${m.reported} at ${m.atMs}` : '')
      const read = `logged ${show(m.stages.joined)}, forward ${show(forward)}, backward ${show(backward)}`
      return `  ${window} ${read}${m.origin ? ', from ' + m.origin : ''}`
    }),
    ...t.extra.map((e) => `  extra ${e.move} at ${e.atMs}`),
    // Steps before folding. Turns that cancel here are missing above.
    ...Object.entries(t.estimates).map(
      ([name, { steps }]) =>
        `  ${name} steps: ` + steps.map((s) => `${s.moves.join('+')} ${ms(s.from)}-${ms(s.to)}`).join(', '),
    ),
  )
}
if (snapshot() !== source) throw Error('Sources changed during measurement')
console.error([`source ${source}`, `input ${result.digest}`, ...lines].join('\n'))
console.log(JSON.stringify(result))
