// The bench scripts stand in for the canvas and the video decoder by hand. A new
// canvas call in the decoder breaks them, and no other test notices.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import nodeModule from 'node:module'
import { fileURLToPath } from 'node:url'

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
test('the fingerprint run finishes the searches of a short clip', { skip }, () => {
  const { status, stdout, stderr } = bench('fit.mjs', 'check')
  assert.equal(status, 0, stderr)
  // Forward and backward, each with a search and a span that read pictures.
  for (const kind of ['stage1', 'span'])
    assert.equal(
      stdout.match(RegExp(` ${kind} [1-9]\\d* pictures .* [\\da-f]{64}$`, 'gm'))?.length,
      2,
      stdout,
    )
  assert.match(stdout, /^all searches [\da-f]{64}$/m)
})

test('the stage count ends with an error when a search failed', { skip }, () => {
  // A cube this small is never located.
  const { status, stdout } = bench('stages.mjs', JSON.stringify({ ...tiny, scale: 3 }))
  assert.match(stdout, /search failed, stage 1: /)
  assert.equal(status, 1)
})
