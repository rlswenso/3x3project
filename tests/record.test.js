import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, regrip, SOLVED, turn } from '../src/cube.js'
import { replay } from '../src/trial.js'
import { Solve } from '../src/offline/session.js'
import { correct, draftLog, notation, readLog, turnSummary } from '../src/offline/record.js'
import { HandFrames } from '../src/offline/hands.js'

const initial = { state: turn(SOLVED, "B'"), pose: FACES, source: 'scan' }
const draft = () => draftLog(initial, 2000, 'automatic', 'Camera covered')
test('manual review accepts prime, regrip and half turn, preserving fixed centers, provenance and elapsed time', () => {
  const log = correct(draft(), '100 R\n350 y′\n750 F2\n1400 U’')
  const view = replay(log)
  assert.equal(view.state, ['R', 'F2', "U'"].reduce(turn, initial.state))
  assert.equal(view.pose, regrip(FACES, "y'"))
  assert.equal(log.events.at(-1).source, 'automatic')
  assert.equal(log.elapsedMs, 2000)
  assert.equal(view.verified, false)
  assert.equal(turnSummary(log), "R F2 U' · 3 manual · 1.50 HTM/s")
  assert.deepEqual(correct(log, notation(log)), log)
  assert.deepEqual(readLog({ ...log, video: 'not part of this log' }), log)
})
test('edits preserve evidence only before the change and never assign a rate across a gap', () => {
  const log = correct(draft(), "200 R\n450 F'\n700 F2")
  for (const e of log.events.slice(1, -1)) delete e.source
  const edit = correct(log, '200 R\n450 R\n700 F2')
  assert.deepEqual(
    edit.events.slice(1, -1).map((e) => e.source),
    [undefined, 'manual', 'manual'],
  )
  const gap = correct(log, '200 R\n250 ?\n600 ' + FACES + ' ' + initial.state + '\n850 L')
  assert.equal(gap.events[2].lastConfirmedIndex, 1)
  assert.equal(replay(gap, 2).state, turn(initial.state, 'R'))
  assert.equal(replay(gap, 3).state, initial.state)
  assert.equal(replay(gap).state, turn(initial.state, 'L'))
  assert.match(turnSummary(gap), /Rate unavailable/)
  assert.deepEqual(correct(gap, notation(gap)), gap)
})
test('reject edited or imported paths with impossible checkpoints, hidden moves, invalid notation or times', () => {
  for (const text of [
    '1 Lw',
    '100 ?\n200 U',
    '45 R\n44 D',
    '0 ?\n13 ?',
    '1500 M2',
    '2001 F',
    'L',
    '50.1 B',
    '10 ?\n11 ' + FACES + ' ' + SOLVED.replace('U', 'R'),
  ])
    assert.throws(() => correct(draft(), text))
  for (const patch of [{ elapsedMs: -1 }, { events: [] }, { initialState: 'U' }])
    assert.throws(() => readLog({ ...draft(), ...patch }))
  const log = correct(draft(), '0 y')
  log.events[1].pose = FACES
  assert.throws(() => readLog(log))
})
test('delayed recorder finalization and post-solve failures do not rewrite timer boundaries', async () => {
  const s = new Solve(initial, () => {})
  const ended = Promise.withResolvers()
  s.epoch = 2430.1
  s.capture = { stop: () => ended.promise, discard: () => {} }
  s.begin(3036.2, 'automatic')
  assert.ok(Math.abs(s.startMs - 606.1) < 0.001)
  const finish = s.finish(4696.6, 'automatic')
  assert.equal(s.phase, 'stopping')
  await s.finish(5700, 'manual')
  ended.reject(new Error('Encoder stopped'))
  await finish
  assert.equal(s.phase, 'review')
  assert.equal(s.elapsed, 1660)
  assert.equal(s.log.events.at(-1).atMs, 1660)
  assert.equal(s.log.events.at(-1).source, 'automatic')
  assert.equal(replay(s.log).gap, true)
  assert.match(s.log.events[1].reason, /Encoder stopped/)
})
test('camera or encoder loss after lift leaves the clock running until manual stop', async () => {
  const s = new Solve(initial, () => {})
  s.epoch = 5
  s.begin(300, 'automatic')
  s.interrupted()
  s.failure(Error('unavailable'))
  assert.equal(s.phase, 'running')
  assert.equal(s.elapsed, null)
  await s.finish(1500, 'manual')
  assert.equal(s.elapsed, 1200)
  assert.equal(s.log.events[0].timing, 'automatic')
  assert.equal(s.log.events.at(-1).source, 'manual')
  assert.equal(s.log.events[1].type, 'gap')
})
test('cancel discards late output and terminates both worker lifetimes', async () => {
  let notified = 0,
    stopped = 0
  const s = new Solve(initial, () => notified++)
  const output = Promise.withResolvers()
  s.epoch = 0
  s.capture = { stop: () => output.promise, discard: () => stopped++ }
  s.handFrames = {
    close() {
      this.closed = true
    },
  }
  s.worker = { terminate: () => stopped++ }
  s.begin(350, 'automatic')
  const done = s.finish(2000, 'automatic')
  s.close()
  const count = notified
  output.resolve(new Blob(['late']))
  await done
  assert.equal(stopped, 2)
  assert.ok(s.handFrames.closed)
  assert.equal(notified, count)
  assert.equal(s.blob, null)
})
test('landmark timing has one request in flight, consumes only its own pixels and rejects stale answers', (t) => {
  const old = globalThis.Worker
  t.after(() => {
    if (old) globalThis.Worker = old
    else delete globalThis.Worker
  })
  const sent = [],
    seen = []
  globalThis.Worker = class {
    postMessage(message) {
      sent.push(message)
    }
    terminate() {}
  }
  const h = new HandFrames(
    (...args) => seen.push(args),
    () => assert.fail('worker failed'),
  )
  t.after(() => h.close())
  const worker = h.worker
  worker.onmessage({ data: { ready: true } })
  const now = performance.now(),
    pixels = new Uint8ClampedArray(4)
  h.send(pixels, 1, 1, now - 500)
  h.send(pixels, 1, 1, now - 200)
  assert.equal(sent.length, 1)
  worker.onmessage({ data: { ...sent[0], hands: [] } })
  assert.equal(seen.length, 0)
  h.send(pixels, 1, 1, now)
  worker.onmessage({ data: { ...sent[1], hands: [] } })
  assert.deepEqual(seen, [[pixels, 1, 1, now, []]])
  h.close()
  worker.onmessage({ data: { ...sent[1], hands: [] } })
  assert.equal(seen.length, 1)
})

test('duplicate presentations cannot advance hand timing and a persistently late detector falls back', (t) => {
  const old = globalThis.Worker
  t.after(() => {
    if (old) globalThis.Worker = old
    else delete globalThis.Worker
  })
  let sends = 0,
    failures = 0
  globalThis.Worker = class {
    postMessage() {
      sends++
    }
    terminate() {}
  }
  const h = new HandFrames(
    () => assert.fail('stale hand sample'),
    () => failures++,
  )
  const worker = h.worker
  t.after(() => h.close())
  worker.onmessage({ data: { ready: true } })
  const pixels = new Uint8ClampedArray(4)
  for (let i = 0; i < 6; i++) {
    const atMs = performance.now() - 10000 + i
    h.send(pixels, 1, 1, atMs)
    worker.onmessage({ data: { atMs, data: pixels, hands: [] } })
    h.send(pixels, 1, 1, atMs)
    assert.equal(sends, i + 1)
  }
  assert.equal(failures, 1)
  assert.equal(h.worker, null)
})
