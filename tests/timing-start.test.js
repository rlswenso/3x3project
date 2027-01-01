import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DeskTimer } from '../src/offline/timing.js'
import { height, landmarks, scene, width } from './fixtures/desk-scene.js'

// An automatic start is the cube leaving the desk in both hands. Generated
// views only: a ray-cast cube and simplified hands, in cube-edge lengths.
// y is the cube and dy the palms, both down the picture. A gap of 0 is contact.
const rest = { dx: 1.95, dy: 0.67 }
const on = { dx: 1.14, dy: 0.4 }
const mix = (a, b, k) => a + (b - a) * Math.min(1, Math.max(0, k))
const between = (a, b, k) => ({ dx: mix(a.dx, b.dx, k), dy: mix(a.dy, b.dy, k) })

function trial(size = 88) {
  const timer = new DeskTimer()
  const starts = []
  const frame = (t, options = {}, hands = landmarks({ ...options, size })) => {
    const { data, anchor } = scene(size, t, { tone: [38, 42, 44], ...options })
    // The session finds the cube only where it rests, not in the hands.
    const held = Math.abs(options.y ?? 0) > 0.05 || (options.dx ?? 1.95) < 1.3
    const at = { ...anchor, x: anchor.x + (options.x ?? 0) * size }
    const event = timer.read(data, width, height, t, held ? null : at, hands)
    if (event.phase === 'record') timer.arm(t + 10)
    if (event.phase === 'start') starts.push(event.atMs)
    return event
  }
  const play = (from, to, path, step = 33) => {
    let event
    for (let t = from; t < to; t += step) event = frame(t, ...[path(t - from)].flat(1))
    return event
  }
  const ready = (options = rest) => {
    for (let t = 0; t <= 550; t += 50) frame(t, options)
    assert.equal(timer.phase, 'ready')
  }
  return { timer, starts, frame, play, ready }
}

// Reach for 200 ms, hold the cube for a while, then raise it within 200 ms.
function lift({ from = rest, hold = 0, up = 0.9, x = 0, back = Infinity } = {}) {
  return (ms) => {
    const y = ms < back ? -mix(0, up, (ms - 200 - hold) / 200) : -mix(up, 0, (ms - back) / 150)
    const hands = between(from, on, ms / 200)
    return { x, y, dx: hands.dx, dy: hands.dy + y }
  }
}
const near = (starts, at, note) => {
  assert.equal(starts.length, 1, `${note} starts ${starts}`)
  assert.ok(
    starts[0] >= at - 10 && starts[0] <= at + 75,
    `${note} lifted at ${at}, started at ${starts[0]}`,
  )
}

test('a lift starts once, at the first movement, and only after the cube is up', () => {
  for (const size of [60, 88])
    for (const hold of [0, 300, 600]) {
      const { ready, play, starts, frame } = trial(size)
      ready()
      // Gripping is not yet a start.
      play(583, 583 + 200 + hold, lift({ hold }))
      assert.deepEqual(starts, [], `hold ${hold}`)
      for (let t = 583 + 200 + hold; t < 2300 && !starts.length; t += 33) frame(t, lift({ hold })(t - 583))
      near(starts, 583, `size ${size} hold ${hold}`)
    }
})

test('hands that rise beside an untouched cube do not start', () => {
  let value = 9
  const u = (a, b) => a + (b - a) * ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  let armed = 0
  for (let n = 0; n < 60; n++) {
    const yaw = u(0, 90)
    // Half the width of the turned cube, then the fingertip's reach.
    const wide = (Math.cos((yaw * Math.PI) / 180) + Math.sin((yaw * Math.PI) / 180)) / 2 + 0.53
    const gap = u(0.4, 1.2) / 3
    const end = Math.max(0.1, gap + u(-0.4, 0.5) / 3)
    const up = u(0.33, 1)
    const ms = u(150, 350)
    const size = u(55, 88)
    const { frame, timer, starts } = trial(size)
    const at = (k) => {
      const options = { yaw, dx: wide + mix(gap, end, k), dy: 0.5 - up * Math.min(1, Math.max(0, k)) }
      const hands = landmarks({ ...options, size })
      for (const p of hands.flat()) {
        p.x += (u(-0.02, 0.02) * size) / width
        p.y += (u(-0.02, 0.02) * size) / height
      }
      return [options, hands]
    }
    for (let t = 0; t <= 550; t += 50) frame(t, ...at(0))
    armed += timer.phase === 'ready'
    for (let t = 583; t <= 1700; t += 33) frame(t, ...at((t - 550) / ms))
    assert.deepEqual(starts, [], `case ${n}`)
  }
  assert.ok(armed > 30, `${armed} of 60 were ready`)
})

// A hand on the cube while it stays on the desk. The palms also move up in the
// picture, since that is away from the camera.
const handled = {
  slide: (k) => ({ x: 0.5 * k }),
  'slide away': (k) => ({ y: -0.2 * k }),
  turn: (k) => ({ yaw: 31 + 40 * k }),
  nudge: (k) => ({ x: 0.08 * k }),
}
function handle(change) {
  return (ms) => {
    const k = mix(0, 1, (ms - 200) / 250)
    const moved = change(k)
    const hands = ms < 600 ? between(rest, on, ms / 200) : between(on, rest, (ms - 600) / 200)
    return { ...moved, dx: hands.dx, dy: hands.dy - 0.25 * (ms < 600 ? k : mix(1, 0, (ms - 600) / 200)) }
  }
}

test('a cube moved on the desk does not start, and can become ready again', () => {
  for (const [name, change] of Object.entries(handled)) {
    const { ready, play, starts, timer, frame } = trial()
    ready()
    play(583, 1400, handle(change))
    assert.deepEqual(starts, [], name)
    if (name === 'slide away') continue
    for (let t = 1420; t < 2200; t += 40) frame(t, { ...change(1), ...rest })
    assert.equal(timer.phase, 'ready', name)
    assert.deepEqual(starts, [], name)
  }
})

test('a slide along the desk and later a lift give one start, at the lift', () => {
  const { ready, play, starts } = trial()
  ready()
  play(583, 1400, handle(handled.slide))
  play(1420, 2200, () => ({ x: 0.5, ...rest }))
  play(2220, 3600, (ms) => (starts.length ? { x: 0.5, ...rest } : lift({ x: 0.5 })(ms)))
  near(starts, 2220, 'after the slide')
})

test('a cube raised for a moment and put back does not start', () => {
  const { ready, play, starts } = trial()
  ready()
  play(583, 1900, lift({ up: 0.7, back: 560 }))
  assert.deepEqual(starts, [])
})

// The first still picture is the reference for the hands. Here they drift a
// little after it, or after the next one, and swing outward as they rise.
test('the start does not depend on the picture that began the rest or on a small swing', () => {
  for (const drift of [0, 50, 100])
    for (const swing of [0.02, 0.06, 0.12, 0.2])
      for (const step of [17, 33, 50]) {
        const { frame, play, starts } = trial()
        for (let t = 0; t <= 550; t += 50) frame(t, t < drift ? { dx: 1.88, dy: 0.67 } : rest)
        const top = { dx: 1.95 + swing, dy: 0.45 }
        const reach = lift({ from: top })
        play(
          583,
          2000,
          (ms) => (starts.length ? rest : ms < 120 ? between(rest, top, ms / 120) : reach(ms - 120)),
          step,
        )
        near(starts, 583, `drift ${drift} swing ${swing} every ${step}`)
      }
})

test('hands that wait raised beside the cube are timed from the lift that follows', () => {
  const { ready, play, starts } = trial()
  const raised = { dx: 1.9, dy: -0.15 }
  ready()
  play(583, 783, (ms) => between(rest, raised, ms / 200))
  play(783, 2000, () => raised)
  play(2000, 3300, (ms) => (starts.length ? rest : lift({ from: raised, hold: 50 })(ms)))
  near(starts, 2000, 'after the wait')
})

test('a hand lost from view after the cube is up does not lose the start', () => {
  const { ready, play, starts } = trial()
  ready()
  play(583, 2000, (ms) => {
    const options = starts.length ? rest : lift()(ms)
    return ms < 420 ? options : [options, [landmarks(options)[0]]]
  })
  near(starts, 583, 'one hand')
})

test('a finger left on the cube ends ready, and nothing starts from it', () => {
  const { ready, play, starts, timer } = trial()
  ready()
  const touch = () => {
    const hands = landmarks(rest)
    hands[0][8] = { ...landmarks({ dx: 0.9, dy: 0.1 })[0][8] }
    return [rest, hands]
  }
  play(583, 1200, touch)
  assert.equal(timer.phase, 'prepare')
  assert.deepEqual(starts, [])
})

test('one hand alone picks the cube up without a start, as before', () => {
  for (const other of [[], [1]]) {
    const { ready, play, starts } = trial()
    ready()
    play(583, 2200, (ms) => {
      const options = lift()(ms)
      const hands = landmarks(options)
      return [options, other.length ? [hands[0], landmarks(rest)[1]] : [hands[0]]]
    })
    assert.deepEqual(starts, [])
  }
})

test('the later hand sets the time when one leads, also when its palm turns edge-on', () => {
  for (const late of [0, 100, 200])
    for (const span of [1, 0.45]) {
      const { ready, play, starts } = trial()
      ready()
      play(583, 2200, (ms) => {
        if (starts.length) return rest
        const [first, second] = [ms, ms - late].map((at) => lift({ hold: late })(Math.max(0, at)))
        const options = { ...first, y: Math.max(first.y, second.y) }
        const hands = [landmarks(first)[0], landmarks(second)[1]]
        const middle = (hands[0][5].x + hands[0][17].x) / 2
        if (ms > 120) for (const i of [5, 9, 13, 17]) hands[0][i].x = mix(middle, hands[0][i].x, span)
        return [options, hands]
      })
      near(starts, 583 + late, `late ${late} span ${span}`)
    }
})

test('a cube that rises without both hands on it does not start', () => {
  const { ready, play, starts } = trial()
  ready()
  play(583, 2200, (ms) => {
    const { y } = lift()(ms)
    return { y, ...between(rest, { dx: 1.75, dy: 0.3 }, ms / 200) }
  })
  assert.deepEqual(starts, [])
})
