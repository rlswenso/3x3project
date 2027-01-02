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
  const { failed, searched, timed, joins, log } = await stages(tiny)
  assert.deepEqual(failed, [])
  const counts = Object.values(searched).flat()
  assert.ok(counts.length && counts.every((n) => n > 0), JSON.stringify(searched))
  assert.deepEqual(
    log.events.filter((e) => e.move).map((e) => e.move),
    ['R', 'U'],
  )
  assert.equal(log.events.at(-1).verified, true)
  // The searches say how they went through the clip, and the join what it held.
  for (const { pace, seconds } of timed) {
    assert.ok(seconds > 0)
    assert.equal(pace.ms.length, 10)
    assert.ok(pace.frames.every((n) => n > 0) && pace.kept.every((n) => n > 0), JSON.stringify(pace))
  }
  assert.deepEqual(
    joins.map((j) => [j.stage, j.after, j.confirmed, j.gaps, j.verified, j.dropped.turns]),
    [[1, 'searches', 2, 0, true, 0]],
  )
})

test('the whole solves have the length, the pace and the hard spot they are named for', async (t) => {
  if (skip) return t.skip(skip)
  const { fullCases } = await import('../bench/stages.mjs')
  // The size of the picture changes nothing about the script or its times.
  const clip = (name) => solveClip({ ...fullCases[name], width: 64, height: 36 })
  const [clean, drop, hard] = ['full-clean', 'full-drop', 'full-hard'].map(clip)
  for (const name of Object.keys(fullCases)) {
    const { width, height, fps } = fullCases[name]
    assert.deepEqual([width, height, fps], [1280, 720, 60], name)
  }
  for (const { truth, endMs } of [clean, drop, hard]) {
    assert.deepEqual(
      truth.map((m) => m.move),
      clean.truth.map((m) => m.move),
    )
    assert.ok(truth.length >= 50 && truth.length <= 60, truth.length + ' turns')
    assert.ok(endMs >= 30000 && endMs <= 36000, endMs + ' ms')
    const quick = truth.filter((m) => !m.move.endsWith('2') && m.to - m.from <= 80)
    assert.ok(quick.length >= 5 && quick.every((m) => m.to - m.from >= 60), quick.length + ' quick turns')
  }
  assert.deepEqual([clean.covers, clean.drop, drop.covers, hard.drop], [[], null, [], null])
  // Away for 0.6 s after the last turn, and seen again before the solve ends.
  assert.ok(drop.drop.from > drop.truth.at(-1).to && drop.drop.to + 300 < drop.endMs)
  assert.equal(drop.drop.to - drop.drop.from, 600)
  const [{ from, to }] = hard.covers
  const hidden = hard.truth.filter((m) => m.from > from && m.to < to)
  assert.ok(hidden.length > 0 && hidden.length <= 4, hidden.length + ' hidden turns')
  const [before, after] = [hard.truth.filter((m) => m.to <= from), hard.truth.filter((m) => m.from >= to)]
  assert.ok(
    before.length >= 20 && after.length >= 20,
    before.length + ' before, ' + after.length + ' after',
  )
})

test('a clip that could not show what its options ask for is refused', () => {
  const small = { width: 64, height: 36, seed: 1204, moves: 'R U F D' }
  const { covers, truth } = solveClip({ ...small, coverAt: 0.25, coverSteps: 2 })
  const hidden = truth.filter((m) => m.from > covers[0].from && m.to < covers[0].to)
  assert.deepEqual(
    hidden.map((m) => m.move),
    ['U', 'F'],
  )
  // The cover ends before a later turn, so the last one cannot be hidden.
  for (const [coverAt, coverSteps] of [
    [0.9, 1],
    [0.5, 3],
    [1, 1],
  ])
    assert.throws(() => solveClip({ ...small, coverAt, coverSteps }), /no turn left after the cover/)
  // A final hold freezes the motion that a drop needs.
  for (const finalHold of ['visible', 'covered'])
    assert.throws(() => solveClip({ ...small, dropMs: 600, finalHold }), /drop and a final hold/)
  // No step before the first, none taken back, no part of one, and no text.
  for (const [coverAt, coverSteps] of [
    [-0.25, 1],
    [0.5, -1],
    [0.25, 1.5],
    [0.25, '2'],
  ])
    assert.throws(() => solveClip({ ...small, coverAt, coverSteps }), /whole number of steps/)
  // The first cover would slide away while the second should still hide the cube.
  for (const options of [
    { moves: '( R ) ( U ) F D' },
    { moves: 'R ( U ) F D', coverAt: 0.5 },
    { moves: 'R ( ) U F D', coverAt: 0.25 },
  ])
    assert.throws(() => solveClip({ ...small, ...options }), /covers touch/)
  assert.equal(solveClip({ ...small, moves: '( R ) U ( F ) D' }).covers.length, 2)
})

test('a drop that is too short to leave the picture is refused', () => {
  const small = { width: 128, height: 72, scale: 4.8, fps: 240, seed: 1303, moves: 'R U' }
  const spec = { ...small, dropShift: 0.2, wobble: 0, shake: 0 }
  for (const dropMs of [60, 239, -300, '600'])
    assert.throws(() => solveClip({ ...spec, dropMs }), /drop takes at least 240 ms/, String(dropMs))
  for (const dropMs of [240, 600]) {
    const { times, cameras, drop } = solveClip({ ...spec, dropMs })
    const fallen = cameras.filter((_, i) => times[i] > drop.from && times[i] < drop.to)
    assert.ok(Math.max(...fallen.map((c) => c.y)) > 2 * small.height)
  }
  // It comes to rest between the hands and the desk, not out of the picture.
  for (const dropShift of [-1, 1.5])
    assert.throws(() => solveClip({ ...spec, dropMs: 600, dropShift }), /part of the way/)
})

test('a cube too large to be hidden is refused by the stage count', { skip }, async () => {
  const { stages } = await import('../bench/stages.mjs')
  const large = { ...tiny, scale: 50 }
  for (const options of [{ moves: 'R ( ) U' }, { dropMs: 600 }])
    await assert.rejects(stages({ ...large, ...options }), /too large to be hidden/)
  // A wide, low picture: the fall is a part of its height.
  await assert.rejects(stages({ ...tiny, height: 40, scale: 30, dropMs: 600 }), /never leaves the picture/)
})

test(
  'a dropped cube leaves the picture and is seen again, solved, on large pictures',
  { skip },
  async () => {
    const { stages, details } = await import('../bench/stages.mjs')
    const spec = {
      width: 1280,
      height: 400,
      samples: 1,
      scale: 44,
      fps: 30,
      speed: 2,
      seed: 1204,
      moves: 'R U',
    }
    const result = await stages({ ...spec, dropMs: 600 })
    const { failed, joins, log, score, clip } = result
    assert.deepEqual(failed, [])
    assert.deepEqual([score.ordered.right, score.ordered.wrong, score.ordered.silent], [2, 0, 0])
    // The loss is after the last turn, and it is what keeps the log unverified.
    assert.equal(log.events.at(-1).verified, false)
    assert.equal(joins[0].firstRejected.reason, 'visibility-loss')
    assert.ok(joins[0].firstRejected.firstLoss.toMs >= clip.drop.to - 100)
    const text = details({ ...result, timed: [] }).join('\n')
    assert.match(text, /first refused join visibility-loss after 2 groups of turns, \d+ to \d+ ms;/)
  },
)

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
  const { status, stdout } = bench('stages.mjs', JSON.stringify({ ...tiny, scale: 3, detail: true }))
  assert.match(stdout, /search failed, stage 1: /)
  assert.equal(status, 1)
  // The longer report says how long a failed search took. Neither turn is a quick one.
  assert.match(stdout, /stage 1 forward: \d+ pictures, failed after \d+\.\d s, /)
  assert.match(stdout, /2 turns, no quarter turn of 80 ms or less, /)
  assert.doesNotMatch(stdout, /undefined|NaN|Infinity/)
})

test(
  'a backward search that waits for the forward one adds to the time of its stage',
  { skip },
  async () => {
    const { stages, stageSeconds } = await import('../bench/stages.mjs')
    // The first backward search sees only blank pictures. When the forward one has
    // ended, the app starts it again from the state that one found.
    const data = new Uint8ClampedArray(4 * tiny.width * tiny.height).fill(120)
    let ended = 0
    let kept
    const { timed } = await stages(tiny, ({ analysis }) => {
      const { frames } = analysis.blob
      ended++
      if (ended === 1) {
        kept = frames.splice(0)
        for (const { pts, displayWidth, displayHeight } of kept)
          frames.push({ pts, displayWidth, displayHeight, data })
      }
      if (ended === 2) frames.splice(0, frames.length, ...kept)
      if (ended === 3) analysis.settle()
    })
    const [forward, missed, again] = timed
    assert.deepEqual(
      timed.map((t) => [t.name, t.direction, t.failed, t.waited]),
      [
        ['stage 1', 'forward', false, false],
        ['stage 1', 'backward', true, false],
        ['stage 1', 'backward', false, true],
      ],
    )
    assert.deepEqual(stageSeconds(timed), [Math.max(forward.seconds, missed.seconds) + again.seconds])
    // Side by side the slower one counts, also when it failed.
    const run = (name, waited, seconds) => ({ name, waited, seconds })
    const list = [run('stage 1', false, 9), run('stage 1', false, 2), run('stage 1', true, 5)]
    assert.deepEqual(stageSeconds([...list, run('stage 2', false, 3), run('stage 2', false, 4)]), [14, 4])
  },
)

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
