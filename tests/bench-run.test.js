// The bench scripts stand in for the canvas and the video decoder by hand. A new
// canvas call in the decoder breaks them, and no other test notices.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import nodeModule from 'node:module'
import { fileURLToPath } from 'node:url'

const skip = !nodeModule.registerHooks && 'the bench scripts need Node 22.15 or newer'
const tiny = { width: 320, height: 180, samples: 1, fps: 30, seed: 1204, moves: 'R U' }

test('the stage count reads the pictures of a short clip', { skip }, async () => {
  const { stages } = await import('../bench/stages.mjs')
  const { failed, searched, log } = await stages(tiny)
  assert.deepEqual(failed, [])
  const counts = Object.values(searched).flat()
  assert.ok(counts.length && counts.every((n) => n > 0), JSON.stringify(searched))
  assert.equal(log.events.at(-1).verified, true)
})

test('the fingerprint run finishes the searches of a small clip', { skip }, () => {
  const script = fileURLToPath(new URL('../bench/fit.mjs', import.meta.url))
  const run = spawnSync(process.execPath, [script, 'check'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /^all searches [\da-f]{64}$/m)
})
