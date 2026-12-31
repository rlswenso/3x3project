import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { DEFAULT } from '../src/vision/colors.js'
import { Analysis } from '../src/offline/analysis.js'
import { AttemptMetrics, diagnostics, FINISH_SLACK_MS, readAttempt } from '../src/offline/diagnostics.js'
import { readLog } from '../src/offline/record.js'
import { Solve } from '../src/offline/session.js'

const media = { width: 1280, height: 720, codec: 'vp8', durationMs: 13000.4, firstPtsMs: 0, rotation: 0 }
const report = {
  version: 1,
  state: turn(SOLVED, 'R'),
  colors: DEFAULT,
  fromMs: 9100.5,
  toMs: 12900.5,
  startMethod: 'automatic',
  finishMethod: 'manual',
  recording: { ...media, frames: 180, decodedFromMs: 8100 },
}

test('export a bounded join summary without exposing search inputs, errors or traces', () => {
  const workers = []
  const analysis = new Analysis(() => {
    const worker = { postMessage() {}, terminate() {} }
    workers.push(worker)
    return worker
  })
  let result
  analysis.onmessage = ({ data }) => {
    if (data.progress == null) result = data
  }
  const options = { initialState: report.state, startMs: 1000, endMs: 3000, source: 'manual' }
  analysis.postMessage({ blob: null, options })
  const events = [
    { type: 'pose', atMs: 0, pose: FACES, rotation: null },
    { type: 'move', atMs: 200, move: "R'" },
    { type: 'gap', atMs: 200, lastConfirmedIndex: 1, reason: 'Lost' },
    { type: 'finish', atMs: 2000, verified: false },
  ]
  const log = { initialState: report.state, elapsedMs: 2000, events }
  workers[0].onmessage({ data: { log, stats: { moves: 1, gaps: 1 } } })
  const image = { pixels: 'private-image' }
  const trace = {
    steps: [{ face: 1, prime: 1, from: 1100, to: 1200 }],
    poses: [{ pose: FACES, atMs: 1000, camera: image }],
    blind: [{ from: 1500, to: 3500, image }],
    learned: image,
  }
  for (const i of [1, 2]) workers[i].onmessage({ data: { covered: 0.7, frames: 17, trace } })
  for (let i = 1; i < workers.length; i++)
    workers[i].onmessage({ data: { error: 'private-worker-error', frames: image, trace } })
  // The first reader wins the tie. Keep the search diagnostic off its log.
  assert.equal(result.log, log)
  const session = {
    initial: { state: report.state },
    metrics: new AttemptMetrics(),
    timer: { stats: {} },
    log: result.log,
    stats: result.stats,
  }
  const exported = JSON.parse(JSON.stringify(diagnostics(session)))
  assert.deepEqual(exported.events, events)
  assert.deepEqual(exported.analysis.decoder.join.final, {
    reason: 'visibility-loss',
    index: 1,
    fromMs: 100,
    toMs: 2000,
    firstLoss: { fromMs: 500, toMs: 2000 },
  })
  // Which log was kept is said once, as the first reader's moves have no span.
  assert.deepEqual(exported.analysis.decoder.join.firstReader, { moves: 1, kept: true })
  assert.deepEqual(exported.analysis.decoder.join.turns, {
    total: 1,
    once: [null, null],
    unlogged: [null, null],
    longWay: [null, null],
    canceled: [null, null],
    list: [
      {
        moves: "R'",
        forward: { fromMs: 100, toMs: 200, by: ['forward'] },
        backward: { fromMs: 100, toMs: 200, by: ['backward'] },
      },
    ],
  })
  assert.equal(exported.analysis.decoder.runs[0].frames, 17)
  assert.doesNotMatch(JSON.stringify(exported), /private-|pixels|trace|camera|learned|steps|poses/)
  assert.equal(diagnostics({ ...session, stats: { moves: 1 } }).analysis.decoder, undefined)
  assert.deepEqual(
    readAttempt({ ...report, analysis: exported.analysis }, media),
    readAttempt(report, media),
  )
})

test('diagnostics supply only the starting scan and timing marks for a fresh analysis', () => {
  const data = {
    ...report,
    events: [
      { type: 'pose', pose: 'invalid' },
      { type: 'move', move: 'R' },
    ],
    edited: true,
    analysis: { moves: 1 },
    checkpoints: [{ state: SOLVED }],
  }
  assert.throws(() => readLog(data))
  const attempt = readAttempt(data, media)
  assert.deepEqual(attempt, {
    initial: { state: report.state, colors: DEFAULT, source: 'import', pose: FACES },
    startMs: report.fromMs,
    endMs: report.toMs,
    method: 'automatic',
    source: 'manual',
  })
  assert.notEqual(attempt.initial.colors[0], data.colors[0])
  const fallback = readAttempt({ ...report, startMethod: {}, finishMethod: 'other' }, media)
  assert.equal(fallback.method, 'import')
  assert.equal(fallback.source, 'manual')
  assert.equal(readAttempt({ ...report, finishMethod: 'automatic' }, media).source, 'automatic')
  assert.equal(readAttempt({ ...report, startMethod: 'manual' }, media).method, 'manual')
})

test('paired import requires a legal v1 state, six distinct RGB references and a usable interval', () => {
  const flipped = [...SOLVED]
  ;[flipped[7], flipped[19]] = [flipped[19], flipped[7]]
  for (const invalid of [
    { version: '1' },
    { version: 2 },
    { state: flipped.join('') },
    { state: null },
    { colors: null },
    { colors: DEFAULT.slice(1) },
    ...[null, [1, 2], [-1, 2, 3], [256, 0, 0], ['0', 1, 2], [NaN, 1, 2], DEFAULT[1]].map((rgb) => ({
      colors: [rgb, ...DEFAULT.slice(1)],
    })),
    { fromMs: -1 },
    { fromMs: null },
    { fromMs: report.toMs },
    { toMs: 9000 },
    { toMs: Infinity },
    { toMs: media.durationMs + FINISH_SLACK_MS + 0.1 },
  ])
    assert.throws(() => readAttempt({ ...report, ...invalid }, media))
})

test('a manual finish stamped just after the last picture reopens with its time unchanged', () => {
  // The click is timed before the recorder stops, so toMs can pass the video's end.
  for (const over of [0.7, 5, FINISH_SLACK_MS]) {
    const toMs = media.durationMs + over
    const attempt = readAttempt({ ...report, toMs }, media)
    assert.equal(attempt.endMs, toMs)
    const s = new Solve(attempt.initial, () => {})
    s.media = media
    s.trim(attempt.startMs, attempt.endMs)
    assert.equal(s.endMs, toMs)
    assert.equal(s.elapsed, Math.round(toMs - report.fromMs))
  }
  const late = media.durationMs + FINISH_SLACK_MS + 0.1
  assert.throws(() => readAttempt({ ...report, toMs: late }, media), /set-down/)
  const s = new Solve({ state: report.state, pose: FACES, source: 'import' }, () => {})
  s.media = media
  assert.throws(() => s.trim(report.fromMs, late), /within this clip/)
  assert.throws(() => s.trim(report.fromMs, report.fromMs), /within this clip/)
  assert.throws(() => s.trim(-1, report.toMs), /within this clip/)
  // The allowance is for a manual finish with the lift inside the video.
  const over = Math.ceil(media.durationMs) + 5
  assert.throws(() => readAttempt({ ...report, toMs: over, finishMethod: 'automatic' }, media), /set-down/)
  assert.throws(() => readAttempt({ ...report, fromMs: media.durationMs, toMs: over }, media), /set-down/)
  assert.throws(() => s.trim(media.durationMs, over), /within this clip/)
  s.source = 'automatic'
  assert.throws(() => s.trim(report.fromMs, over), /within this clip/)
  s.trim(report.fromMs, Math.ceil(media.durationMs))
  // Retiming a logged automatic solve makes it manual, so the first try already counts as manual.
  s.log = { events: [] }
  s.trim(report.fromMs, over)
  assert.equal(s.source, 'manual')
  // An unchanged finish at the limit survives the review screen's seconds field.
  const round = { ...media, durationMs: 1957 }
  const edge = new Solve({ state: report.state, pose: FACES, source: 'import' }, () => {})
  edge.media = round
  assert.notEqual(2.007 * 1000, 2007)
  edge.trim(100, Number((2007 / 1000).toFixed(3)) * 1000)
  assert.throws(() => edge.trim(100, 2007.1), /within this clip/)
})

test('paired import rejects mismatched video metadata and tolerates submillisecond rounding', () => {
  for (const invalid of [
    { width: 1281 },
    { height: 721 },
    { rotation: 180 },
    { codec: 'vp9' },
    { firstPtsMs: 33 },
    { durationMs: undefined },
    { durationMs: media.durationMs + 1.01 },
    { durationMs: media.durationMs - 1.01 },
  ])
    assert.throws(() => readAttempt({ ...report, recording: { ...media, ...invalid } }, media), /match/)
  assert.throws(() => readAttempt({ ...report, recording: null }, media), /match/)
  assert.doesNotThrow(() => readAttempt(report, { ...media, durationMs: media.durationMs - 0.1 }))
})
