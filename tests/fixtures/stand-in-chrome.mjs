#!/usr/bin/env node
// Stands in for Chrome in the driver's own tests. It never closes by itself.
// `stall` requests nothing. `late` prints a finished page with a perfect log.
import { chromeCase } from '../../bench/chrome-input.mjs'

const url = process.argv.at(-1)
// A driver that fails to stop this must not leave it behind for good.
setTimeout(() => process.exit(3), 20000)
if (process.env.STAND_IN === 'late') {
  const { clip } = chromeCase(process.env.STAND_IN_CASE)
  const { initialState, truth, times } = clip
  const elapsedMs = Math.round(clip.endMs)
  const moves = truth.map(({ move, to }) => ({ type: 'move', move, atMs: Math.round(to) }))
  const events = [
    { type: 'pose', pose: 'URFDLB', rotation: null, atMs: 0 },
    ...moves,
    { type: 'finish', verified: true, atMs: elapsedMs },
  ]
  const shown = {
    log: { initialState, elapsedMs, events },
    decoded: times.length,
    lastMs: times.at(-1) - times[0],
  }
  const wait = fetch(url + 'wait')
  await new Promise((resolve) => setTimeout(resolve, 100))
  await fetch(url + 'ready')
  await wait
  process.stdout.write(`<title>${encodeURIComponent(JSON.stringify(shown))}</title>`)
}
