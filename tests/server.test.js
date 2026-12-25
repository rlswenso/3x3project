import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { once } from 'node:events'
import test from 'node:test'
import { serve } from '../server.js'

async function localServer(t) {
  const server = serve(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  return `http://${address}:${port}`
}

test('the loopback server delivers each runtime module with a JavaScript MIME type', async (t) => {
  const root = await localServer(t)
  const entries = await readdir(new URL('../src/', import.meta.url), { recursive: true })
  const modules = entries.filter((file) => file.endsWith('.js'))
  assert.ok(modules.includes('app.js'))
  for (const file of modules) {
    const url = new URL('/src/' + file, root)
    const response = await fetch(url, { method: 'HEAD' })
    assert.equal(response.status, 200, file)
    assert.equal(response.headers.get('content-type'), 'text/javascript', file)
  }
})

test('the server excludes operator scripts, tests, private files and uploads', async (t) => {
  const root = await localServer(t)
  const response = await fetch(root)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-security-policy'), /connect-src 'none'/)
  assert.match(response.headers.get('permissions-policy'), /microphone=\(\)/)
  for (const path of [
    '/operator/scripts.md',
    '/operator/trials.csv',
    '/operator/scan.mjs',
    '/tests/fixtures/render-fixture.js',
    '/tests/fixed/recognizer.js',
    '/docs/verification.md',
    '/.local/archive/VERIFICATION.md',
    '/.git/config',
    '/package.json',
    '/server.js',
    '/src/recognizer.js',
    '/trial.json',
    '/src/missing.js',
  ])
    assert.equal((await fetch(root + path)).status, 404, path)
  assert.equal((await fetch(root, { method: 'POST' })).status, 404)
})

test('only the hand worker can read bundled assets with fetch, with no cross-origin destinations', async (t) => {
  const root = await localServer(t)
  for (const path of ['/', '/src/offline/worker.js', '/src/offline/hands-worker.js']) {
    const csp = (await fetch(root + path)).headers.get('content-security-policy')
    assert.match(csp, /default-src 'none'/)
    if (path.endsWith('hands-worker.js')) {
      assert.match(csp, /connect-src 'self';/)
      assert.match(csp, /script-src 'self' 'wasm-unsafe-eval';/)
    } else {
      assert.match(csp, /connect-src 'none';/)
      assert.match(csp, /script-src 'self';/)
    }
  }
  for (const [path, mime] of [
    ['mediabunny.js', 'text/javascript'],
    ['mediapipe/vision_wasm_module_internal.wasm', 'application/wasm'],
    ['mediapipe/hand_landmarker.task', 'application/octet-stream'],
  ]) {
    const response = await fetch(root + '/vendor/' + path, { method: 'HEAD' })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), mime)
  }
  for (const path of ['mediapipe/NOTICE', 'unknown.js', 'mediapipe/other.task', 'mediapipe/other.wasm'])
    assert.equal((await fetch(root + '/vendor/' + path)).status, 404)
})
