import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, turn } from '../src/cube.js'
import { DEFAULT } from '../src/vision/colors.js'
import { readAttempt } from '../src/offline/diagnostics.js'
import { readLog } from '../src/offline/record.js'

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
    { toMs: Math.ceil(media.durationMs) + 1 },
  ])
    assert.throws(() => readAttempt({ ...report, ...invalid }, media))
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
