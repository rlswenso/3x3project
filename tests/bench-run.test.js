// The bench scripts stand in for the canvas and the video decoder by hand. A new
// canvas call in the decoder breaks them, and no other test notices.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import nodeModule from 'node:module'
import { fileURLToPath } from 'node:url'
import { solveClip } from './fixtures/solve-clip.js'

const skip = !nodeModule.registerHooks && 'the bench scripts need Node 22.15 or newer'
// FIT_CACHE and FIT_PROFILE of the caller must not reach the scripts.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('FIT_')))
const bench = (script, ...args) =>
  spawnSync(process.execPath, [fileURLToPath(new URL('../bench/' + script, import.meta.url)), ...args], {
    encoding: 'utf8',
    env,
  })
const tiny = { width: 320, height: 180, samples: 1, fps: 30, seed: 1204, moves: 'R U' }

test('the stage count reads the pictures of a short clip', { skip }, async () => {
  const { stages } = await import('../bench/stages.mjs')
  const { failed, searched, log } = await stages(tiny)
  assert.deepEqual(failed, [])
  const counts = Object.values(searched).flat()
  assert.ok(counts.length && counts.every((n) => n > 0), JSON.stringify(searched))
  assert.deepEqual(
    log.events.filter((e) => e.move).map((e) => e.move),
    ['R', 'U'],
  )
  assert.equal(log.events.at(-1).verified, true)
})

// Large pictures are shrunk, some are cut to fewer rows, and a span is searched again.
// The fingerprints are not pinned here: a change to the searches may change them.
test('the fingerprint run finishes the searches of a short clip', { skip }, async () => {
  // A second run on a clock three times as fast must print the same: no time that
  // a search reports may count in its fingerprint.
  const fast = 'const now = performance.now.bind(performance); performance.now = () => 3 * now()'
  const script = fileURLToPath(new URL('../bench/fit.mjs', import.meta.url))
  const check = (...flags) =>
    promisify(execFile)(process.execPath, [...flags, script, 'check'], { encoding: 'utf8', env })
  const [{ stdout }, other] = await Promise.all([
    check(),
    check('--import', 'data:text/javascript,' + encodeURIComponent(fast)),
  ])
  // Forward and backward, each with a search and a span that read pictures.
  for (const kind of ['stage1', 'span'])
    assert.equal(
      stdout.match(RegExp(` ${kind} [1-9]\\d* pictures .* [\\da-f]{64}$`, 'gm'))?.length,
      2,
      stdout,
    )
  assert.match(stdout, /^all searches [\da-f]{64}$/m)
  const prints = (text) => text.match(/[\da-f]{64}$/gm)
  assert.deepEqual(prints(other.stdout), prints(stdout))
})

test('the stage count ends with an error when a search failed', { skip }, () => {
  // A cube this small is never located.
  const { status, stdout } = bench('stages.mjs', JSON.stringify({ ...tiny, scale: 3 }))
  assert.match(stdout, /search failed, stage 1: /)
  assert.equal(status, 1)
})

test(
  'every search reports a pace for each tenth of its clip, and the statistics keep it',
  { skip },
  async () => {
    const { stages } = await import('../bench/stages.mjs')
    const seen = []
    let runs
    await stages(tiny, ({ data, analysis }) => {
      seen.push(data)
      runs = analysis.runs
    })
    assert.equal(seen.length, 2)
    for (const { pace, frames } of seen) {
      assert.equal(pace.frames.length, 10)
      // Pictures come at an even rate. The last tenth also has those just after the end.
      const even = pace.frames.slice(0, 9)
      assert.ok(Math.min(...even) > 0 && Math.max(...even) <= Math.min(...even) + 2, pace.frames.join())
      assert.equal(
        pace.frames.reduce((a, b) => a + b),
        frames,
      )
      assert.ok(Math.min(...pace.kept) > 1, pace.kept.join())
    }
    assert.deepEqual(
      runs.map((r) => r.pace),
      seen.map((data) => data.pace),
    )
  },
)

test('the pace counts the pictures under a cover as held, and no others', { skip }, async () => {
  const { stages } = await import('../bench/stages.mjs')
  const seen = []
  // One turn, a cover over the resting cube, another turn. The first pair is enough.
  await stages({ ...tiny, moves: 'R ( ) U' }, ({ data, analysis }) => {
    if (seen.push(data.pace) === 2) analysis.settle()
  })
  assert.equal(seen.length, 2)
  for (const { frames, held, kept } of seen) {
    const shown = JSON.stringify({ frames, held, kept })
    // The cover slides in during the fourth tenth and out during the seventh.
    for (const i of [4, 5]) assert.ok(frames[i] > 0 && held[i] === frames[i] && kept[i] === 0, shown)
    for (const i of [0, 1, 2, 7, 8, 9]) assert.ok(held[i] === 0 && kept[i] > 1, shown)
  }
})

test('a search of a solve that ends as it starts still reports its pace', { skip }, async () => {
  const { modules } = await import('../bench/stages.mjs')
  const { decodeSolve, STAGES } = await modules()
  const clip = solveClip(tiny)
  const frames = clip.times.map((ms, i) => ({
    ...{ pts: ms - clip.times[0], data: clip.render(i) },
    ...{ displayWidth: clip.width, displayHeight: clip.height },
  }))
  const atRest = clip.times.findIndex((ms) => ms >= clip.endMs)
  for (const [backward, index] of [
    [false, 5],
    [true, atRest],
  ]) {
    // One picture lies exactly on both marks.
    const at = frames[index].pts
    const options = { initialState: clip.initialState, colors: clip.colors, startMs: at, endMs: at }
    const result = await decodeSolve({ frames }, options, { ...STAGES[0], backward })
    // That picture is the start of the span. Those after it are past its end.
    assert.ok(result.frames > 1)
    assert.deepEqual(result.pace.frames, [1, 0, 0, 0, 0, 0, 0, 0, 0, result.frames - 1])
  }
})
