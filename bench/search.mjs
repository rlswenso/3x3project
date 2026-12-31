// Only the generated pixels, clock, scan and search settings cross this boundary.
import { SOLVED } from '../src/cube.js'
import { detect } from '../src/vision/detect.js'
import { searchProfile } from '../src/offline/decoder/profile.js'
import { Decoder } from '../src/offline/decoder/decoder.js'
import { restingCamera } from '../src/offline/decoder/resting.js'
import { trace } from '../src/offline/decoder/trace.js'
import { layers, moves, runs } from '../src/offline/decoder/turns.js'
import { Readings } from '../src/offline/decoder/readings.js'
import { readLog } from '../src/offline/record.js'

const now = () => performance.now()
const ms = (n) => Math.round(n * 10) / 10

function direction({ frames, initialState, colors, endMs }, options, backward, check, detailed) {
  const began = now()
  const origin = backward ? SOLVED : initialState
  const decoder = new Decoder({ initialState: origin, colors, options })
  const first = backward ? -endMs : 0
  const last = backward ? 0 : endMs
  const ordered = backward ? frames.toReversed() : frames
  const solve = []
  for (const frame of ordered) {
    const at = backward ? -frame.pts : frame.pts
    if (at > last + 300) break
    if (at >= first) {
      solve.push({ frame, at })
      continue
    }
    if (decoder.camera && frame.index % 4) continue
    check()
    const faces = detect(frame.data, frame.width, frame.height)
    const camera = restingCamera({ ...frame, faces }, origin, colors)
    if (camera) decoder.learn(frame, camera)
  }
  decoder.begin(first)
  const search = decoder.search
  const samples = []
  let heldFrames = 0
  let expandAt, scoreAt, scoreEnd, candidates, cameras
  const totals = detailed || options.profileSearch === true ? searchProfile() : null
  if (totals) search.measurePhase = totals
  if (detailed) {
    search.profile = (phase, count, views) => {
      if (phase === 'expand') expandAt = now()
      if (phase === 'score') {
        scoreAt = now()
        candidates = count
        cameras = views
      }
      if (phase === 'prune') scoreEnd = now()
    }
  }
  // Time the actual implementation, without branching inside the hot loops.
  let fitMs = 0,
    beamMs = 0,
    rows = 0,
    maxRows = 0
  const fit = search.fit.bind(search)
  search.fit = (...args) => {
    const t = now()
    const result = fit(...args)
    fitMs += now() - t
    return result
  }
  const step = search.step.bind(search)
  search.step = (...args) => {
    const t = now()
    step(...args)
    beamMs += now() - t
  }
  const progress = []
  const start = now()
  const name = backward ? 'backward' : 'forward'
  for (const [i, { frame, at }] of solve.entries()) {
    check()
    const beforeFit = fitMs
    const beforeStep = detailed && now()
    decoder.step(frame, at)
    const held = search.heldUntil != null
    if (held) heldFrames++
    if (detailed) {
      samples.push({
        pts: frame.pts,
        stepMs: now() - beforeStep,
        fitMs: fitMs - beforeFit,
        held,
        expandMs: held ? 0 : scoreAt - expandAt,
        scoreMs: held ? 0 : scoreEnd - scoreAt,
        candidates: held ? 0 : candidates,
        cameras: held ? 0 : cameras,
        retained: search.rows.length,
      })
    }
    rows += search.rows.length
    maxRows = Math.max(maxRows, search.rows.length)
    if ((i + 1) % 50 === 0 || i + 1 === solve.length) {
      const sample = {
        frame: i + 1,
        ptsMs: ms(frame.pts),
        searchMs: ms(now() - start),
        rows: search.rows.length,
      }
      progress.push(sample)
      console.error(name, i + 1, '/', solve.length, sample.ptsMs, 'ms clip', sample.searchMs, 'ms search')
    }
  }
  const end = now()
  const reading = trace(search, backward)
  return {
    reading,
    metrics: {
      name,
      views: decoder.views,
      frames: solve.length,
      heldFrames,
      ...(totals ? { profile: totals.snapshot(solve.length) } : {}),
      restMs: ms(start - began),
      searchMs: ms(end - start),
      fitMs: ms(fitMs),
      otherBeamMs: ms(beamMs - fitMs),
      pixelAndAdaptMs: ms(end - start - beamMs),
      traceMs: ms(now() - end),
      meanRows: ms(rows / solve.length),
      maxRows,
      progress,
      blind: reading.blind,
      // What this search read, before gaps decide what the log may keep.
      steps: reading.steps,
      unseen: heldFrames + search.frames.filter((f) => f.seen < 3).length,
      samples: detailed ? samples : undefined,
    },
  }
}

export function decode(input, options, check, detailed = false) {
  const { initialState, endMs } = input
  const clock = { initialState, startMs: 0, endMs, source: 'automatic' }
  const readings = new Readings(clock)
  const directions = [false, true].map((backward) => {
    const { reading, metrics } = direction(input, options, backward, check, detailed)
    readings.add(reading, backward)
    readings.finish(reading, backward)
    return metrics
  })
  const { events, elapsedMs, suggestions } = readings.events(clock)
  // What each direction read before the join, for the timing diagnostic only.
  const [forward, backward] = readings.traces.map(([{ trace, list }]) => ({
    steps: trace.steps.map(({ face, prime, from, to }) => ({
      moves: moves(runs(layers(face, prime).map((l) => ({ ...l, from, to })))).map((m) => m.move),
      from,
      to,
    })),
    turns: list.flatMap((t) => t.moves.map(({ move, from, to }) => ({ move, from, atMs: to }))),
  }))
  return {
    estimates: { forward, backward },
    log: readLog({ initialState, elapsedMs, events }),
    directions,
    suggested: suggestions.flatMap((s) => s.moves).length,
  }
}
