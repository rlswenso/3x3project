// Turn a decoded path into standard notation. Opposite layers do not affect
// each other, so their order inside a run is not a real difference.
import { FACES } from '../../cube.js'

const SUFFIX = ['', '', '2', "'"]

/** Quarter turns of one search step. A slice moves both outer layers. */
export function layers(face, prime) {
  const q = prime ? 3 : 1
  return face < 6
    ? [{ face, q }]
    : [
        { face: face - 6, q },
        { face: face - 3, q: 4 - q },
      ]
}

/** Combine quarter turns into runs about one axis, dropping what cancels. Extends `list`. */
export function runs(steps, list = []) {
  for (const { face, q, from, to, step } of steps) {
    const axis = face % 3
    let run = list.at(-1)
    if (run?.axis !== axis)
      list.push((run = { axis, q: [0, 0], from, to, first: step, steps: [], parts: [null, null] }))
    const side = face < 3 ? 0 : 1
    run.q[side] = (run.q[side] + q) % 4
    run.to = to
    if (run.steps.at(-1) !== step) run.steps.push(step)
    run.parts[side] = { from: run.parts[side]?.from ?? from, to }
    if (!run.q[0] && !run.q[1]) list.pop()
  }
  return list
}

/** Moves with the time each one was completed. */
export function moves(list) {
  return list.flatMap(({ axis, q, parts }) =>
    [0, 1]
      .filter((side) => q[side])
      .map((side) => ({ move: FACES[axis + 3 * side] + SUFFIX[q[side]], ...parts[side] }))
      .sort((a, b) => a.to - b.to),
  )
}
