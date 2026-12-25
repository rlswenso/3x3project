// Observer only. Derive a reference independently of the application's
// 3D permutations by cycling literal strips around each clockwise turn.
import { pathToFileURL } from 'node:url'

const order = 'URFDLB'
const strips = {
  U: ['B012', 'R012', 'F012', 'L012'],
  R: ['U258', 'B630', 'D258', 'F258'],
  F: ['U876', 'R630', 'D012', 'L258'],
  D: ['F876', 'R876', 'B876', 'L876'],
  L: ['U630', 'F630', 'D630', 'B258'],
  B: ['U012', 'L630', 'D876', 'R258'],
}

export function reference(scramble) {
  const cube = Object.fromEntries([...order].map((face) => [face, Array(9).fill(face)]))
  for (const move of scramble.trim().split(/\s+/).filter(Boolean)) {
    if (!/^[URFDLB]['2]?$/.test(move)) throw new Error('Unsupported move ' + move)
    const face = move[0]
    const turns = move.endsWith('2') ? 2 : move.endsWith("'") ? 3 : 1
    for (let n = 0; n < turns; n++) {
      cube[face] = [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => cube[face][i])
      const ring = strips[face]
      const colors = ring.map(([f, ...ids]) => ids.map((i) => cube[f][i]))
      ring.forEach(([f, ...ids], side) =>
        ids.forEach((i, j) => {
          cube[f][i] = colors[(side + 3) % 4][j]
        }),
      )
    }
  }
  return [...order].map((face) => cube[face].join('')).join('')
}

export function differences(expected, report) {
  const observed = report.replace(/\s/g, '')
  if (!/^[URFDLB]{54}$/.test(observed))
    throw new Error('Expected all 54 accepted facelets in URFDLB order.')
  return [...expected].flatMap((color, i) =>
    observed[i] === color
      ? []
      : [order[Math.floor(i / 9)] + ((i % 9) + 1) + ' expected ' + color + ', read ' + observed[i]],
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [moves, report, ...extra] = process.argv.slice(2)
    if (moves === undefined || extra.length)
      throw new Error('Usage: node operator/scan.mjs "scramble" ["scanned facelets"]')
    const expected = reference(moves)
    console.log('Expected URFDLB', expected.match(/.{9}/g).join(' '))
    if (report !== undefined) {
      const errors = differences(expected, report)
      console.log(errors.length ? errors.join('\n') : 'Exact match across all 54 positions.')
      if (errors.length) process.exitCode = 1
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
