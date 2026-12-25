// Independent scripts versus suggestions from sparse, unposed face readings.
// No generated or physical timing evidence. A prefix is scored in order.
// Hold out sticker positions rather than inventing replacement colors.
import { GapSearch } from '../src/offline/suggestions.js'
import { reference } from '../operator/scan.mjs'
import { FACES, POSES } from '../src/cube.js'

let seed = Number(process.env.GAP_SEED ?? 40817)
if (!Number.isSafeInteger(seed)) throw Error('Use an integer seed.')
console.log('Gap review sweep', seed)
function pick(list) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return list[Math.floor((list.length * seed) / 4294967296)]
}

function script(length) {
  const moves = []
  while (moves.length < length) {
    const face = pick(FACES)
    if (face !== moves.at(-1)?.[0]) moves.push(face + pick(['', "'", '2']))
  }
  return moves
}

function observation(state, labels, missing) {
  return [...labels].map((face) => {
    const base = 9 * FACES.indexOf(face)
    const rgb = [...state.slice(base, base + 9)]
    const observed = Array(9).fill(true)
    if (missing) observed[pick([0, 1, 2, 3, 5, 6, 7, 8])] = false
    return { rgb, observed }
  })
}

const modes = ['paired', 'sparse', 'hidden inverse']
for (const mode of modes) {
  const score = { exact: 0, prefix: 0, wrong: 0, withheld: 0 }
  for (let i = 0; i < 96; i++) {
    const start = script(14)
    const expected = script(6)
    const search = new GapSearch(reference(start.join(' ')), 0, (c) => FACES.indexOf(c))
    const stride = mode === 'sparse' ? 2 : 1
    const actions = mode === 'hidden inverse' ? ['R', "R'", ...expected] : expected
    for (let n = stride; n <= expected.length; n += stride) {
      // The extra inverse pair, when present, is invisible to the reader.
      const state = reference([...start, ...expected.slice(0, n)].join(' '))
      const faces = pick(POSES).slice(0, mode === 'sparse' ? pick([1, 2]) : 2)
      const sample = observation(state, faces, mode === 'sparse')
      for (let k = 0; k < 6; k++)
        search.observe(sample, (n + actions.length - expected.length) * 350 + k * 33)
    }
    const moves = search.finish().flatMap((g) => g.moves)
    if (!moves.length) score.withheld++
    else if (moves.some((move, j) => move !== actions[j])) score.wrong++
    else if (moves.length === actions.length) score.exact++
    else score.prefix++
  }
  console.log(mode, score)
}
