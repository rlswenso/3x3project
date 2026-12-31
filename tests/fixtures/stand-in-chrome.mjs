#!/usr/bin/env node
// Stands in for Chrome in the driver's own tests. It never closes by itself.
// `stall` requests nothing. `late` prints a finished page with a perfect log.
// `unready` has that page too, but reaches the time limit before it calls
// /ready, then closes. `partial` does the same with only a progress report.
// `overtime` is still working at the limit and finishes shortly after it.
import { chromeCase } from '../../bench/chrome-input.mjs'

const url = process.argv.at(-1)
// A driver that fails to stop this must not leave it behind for good.
setTimeout(() => process.exit(3), 20000)
const mode = process.env.STAND_IN
if (mode !== 'stall') {
  const { clip } = chromeCase(process.env.STAND_IN_CASE)
  const { initialState, truth, times } = clip
  const elapsedMs = Math.round(clip.endMs)
  const moves = truth.map(({ move, to }) => ({ type: 'move', move, atMs: Math.round(to) }))
  const events = [
    { type: 'pose', pose: 'URFDLB', rotation: null, atMs: 0 },
    ...moves,
    { type: 'finish', verified: true, atMs: elapsedMs },
  ]
  const finished = {
    log: { initialState, elapsedMs, events },
    decoded: times.length,
    lastMs: times.at(-1) - times[0],
  }
  const shown = mode === 'partial' ? { pending: true, directions: [] } : finished
  const wait = fetch(url + 'wait')
  const asked = performance.now()
  const { elapsedMs: before } = await (await fetch(url + 'clock')).json()
  if (mode === 'overtime') await wait
  await new Promise((resolve) => setTimeout(resolve, 100))
  finished.finishedMs = before + performance.now() - asked
  if (mode === 'late') await fetch(url + 'ready')
  await wait
  process.stdout.write(`<title>${encodeURIComponent(JSON.stringify(shown))}</title>`, () => {
    if (mode !== 'late') process.exit(0)
  })
}
