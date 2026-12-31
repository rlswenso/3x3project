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

/**
 * Combine quarter turns into runs about one axis, dropping what cancels. Extends
 * `list`. A run holds the quarter turns that make it up, per layer. Those that
 * only took a layer back to where it had been go to `canceled`, loop by loop.
 */
export function runs(steps, list = [], canceled = []) {
  for (const one of steps) {
    const { face, q, from, to, step } = one
    const axis = face % 3
    let run = list.at(-1)
    if (run?.axis !== axis)
      list.push((run = { axis, q: [0, 0], from, to, first: step, own: [[], []], parts: [null, null] }))
    const side = face < 3 ? 0 : 1
    run.q[side] = (run.q[side] + q) % 4
    run.to = to
    run.last = step
    const own = run.own[side]
    const sum = run.q[side]
    own.push({ ...one, sum })
    const loop = own.splice(sum && own.findIndex((a) => a.sum === sum) + 1)
    if (loop.length) canceled.push(loop)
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
