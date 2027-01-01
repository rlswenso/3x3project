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
  // `grow` is how much larger a nearer cube looks.
  const frame = (t, options = {}, hands = landmarks({ ...options, size })) => {
    const { data, anchor } = scene(size * (options.grow ?? 1), t, { tone: [38, 42, 44], ...options })
    // The session finds the cube only where it rests, not in the hands.
    const held = Math.abs(options.y ?? 0) > 0.05 || (options.dx ?? 1.95) < 1.3 || options.grow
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
// The start is due when the cube leaves the desk, `hold` after the reach.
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

test('a lift starts once, when the cube leaves the desk, and only after it has stayed up', () => {
  for (const size of [60, 88])
    for (const hold of [0, 300, 600]) {
      const { ready, play, starts, frame } = trial(size)
      ready()
      // Gripping is not yet a start.
      play(583, 583 + 200 + hold, lift({ hold }))
      assert.deepEqual(starts, [], `hold ${hold}`)
      for (let t = 583 + 200 + hold; t < 2300 && !starts.length; t += 33) frame(t, lift({ hold })(t - 583))
      near(starts, 783 + hold, `size ${size} hold ${hold}`)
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
  near(starts, 2420, 'after the slide')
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
        near(starts, 903, `drift ${drift} swing ${swing} every ${step}`)
      }
})

test('hands that wait raised beside the cube are timed from the lift that follows', () => {
  const { ready, play, starts } = trial()
  const raised = { dx: 1.9, dy: -0.15 }
  ready()
  play(583, 783, (ms) => between(rest, raised, ms / 200))
  play(783, 2000, () => raised)
  play(2000, 3300, (ms) => (starts.length ? rest : lift({ from: raised, hold: 50 })(ms)))
  near(starts, 2250, 'after the wait')
})

test('a hand lost from view after the cube is up does not lose the start', () => {
  const { ready, play, starts } = trial()
  ready()
  play(583, 2000, (ms) => {
    const options = starts.length ? rest : lift()(ms)
    return ms < 420 ? options : [options, [landmarks(options)[0]]]
  })
  near(starts, 783, 'one hand')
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

test('the cube sets the time when one hand leads, also when its palm turns edge-on', () => {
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
      near(starts, 783 + 2 * late, `late ${late} span ${span}`)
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

// Everything below goes from Ready to the end through the pictures alone.
// Pictures keep coming until `until`. `skip` drops those of a pause.
function follow({ size, until = 3000, step = 33, path, skip = () => false, hide = () => [] }) {
  const { ready, frame, starts, timer } = trial(size)
  // The camera does not move between Ready and the reach.
  ready({ ...rest, pitch: path(0).pitch })
  const events = []
  for (let ms = 0; ms < until && timer.phase !== 'finish'; ms += step) {
    if (skip(ms)) continue
    const options = path(ms)
    const hands = landmarks({ ...options, size: size ?? 88 }).filter((_, i) => !hide(ms).includes(i))
    events.push({ ms, ...frame(583 + ms, options, hands) })
  }
  return { starts, timer, events }
}
// Up at `from` and down at `to`, with the hands leaving the cube after that.
const raised =
  (from, to, up = 0.9) =>
  (ms) => {
    const y = -up * (mix(0, 1, (ms - from) / 150) - mix(0, 1, (ms - to) / 150))
    const away = (ms - to - 250) / 200
    return { y, ...(ms < to + 250 ? between(rest, on, ms / 200) : between(on, rest, away)), dy: 0 }
  }
const onCube = (path) => (ms) => {
  const options = path(ms)
  const away = ms < 200 ? 1 - ms / 200 : 0
  return { ...options, dx: mix(on.dx, rest.dx, away), dy: mix(on.dy, rest.dy, away) + (options.y ?? 0) }
}

test('every start of a cube that is set down again also stops', () => {
  let started = 0
  for (const unseen of [[], [1]])
    for (let up = 100; up <= 1500; up += 50) {
      const path = (ms) => {
        const options = raised(200, 200 + up)(ms)
        return { ...options, dy: options.dx < 1.3 ? on.dy + options.y : rest.dy }
      }
      // One hand is hidden for as long as the cube is well up.
      const hide = (ms) => (ms > 330 && ms < 260 + up ? unseen : [])
      const { starts, timer } = follow({ path, hide, until: up + 1600 })
      if (up <= 300) assert.deepEqual(starts, [], `up for ${up}`)
      if (up >= 800) assert.equal(starts.length, 1, `up for ${up}`)
      started += starts.length
      if (starts.length) assert.equal(timer.phase, 'finish', `up for ${up}, hidden ${unseen}`)
    }
  assert.ok(started > 30)
})

test('a pause in the pictures does not lose the start of a lift', () => {
  const late = []
  for (const length of [200, 300, 400])
    for (let at = 50; at <= 950; at += 100) {
      const skip = (ms) => ms > at && ms < at + length
      const { starts } = follow({ path: lift(), skip })
      assert.equal(starts.length, 1, `${length} ms from ${at}`)
      late.push(Math.abs(starts[0] - 783))
    }
  // Only a pause over the rise itself can hide when it was.
  assert.ok(Math.max(...late) <= 220, late.join(' '))
  assert.ok(late.filter((ms) => ms > 75).length <= 9, late.join(' '))
})

test('a pause in the pictures does not confirm a lift', () => {
  for (const length of [200, 400, 560]) {
    // Up for a moment before the pause, and down after it or soon after it.
    for (const more of [-100, 0, 150]) {
      const path = onCube(raised(200, 380 + length + more))
      const { starts } = follow({ path, skip: (ms) => ms > 400 && ms < 400 + length })
      assert.deepEqual(starts, [], `${length} ms, then ${more}`)
    }
  }
})

test('a low lift that stays up starts, and a cube that barely moves does not', () => {
  for (const [up, count] of [
    [0.33, 1],
    [0.25, 1],
    [0.06, 0],
  ]) {
    const { starts } = follow({ path: lift({ up }) })
    assert.equal(starts.length, count, `up ${up}`)
  }
})

test('a lift toward the camera starts, and a cube pulled nearer or turned on the desk does not', () => {
  const k = (ms) => mix(0, 1, (ms - 200) / 300)
  const nearer = (grow, y) => onCube((ms) => ({ yaw: 40, grow: 1 + (grow - 1) * k(ms), y: y * k(ms) }))
  for (const [note, path, count] of [
    ['toward the camera', nearer(1.25, -0.17), 1],
    ['pulled nearer', nearer(1.12, 0.3), 0],
    ['pulled near', nearer(1.25, 0.6), 0],
    ['turned', onCube((ms) => ({ yaw: 45 * k(ms) })), 0],
    ['turned back', onCube((ms) => ({ yaw: 90 - 45 * k(ms) })), 0],
  ]) {
    const { starts } = follow({ size: 60, path })
    assert.equal(starts.length, count, note)
  }
})

test('a lift can carry the cube well to one side', () => {
  const path = (ms) => ({ ...lift()(ms), x: mix(0, 1.35, (ms - 200) / 400) })
  const { starts } = follow({ size: 60, path })
  near(starts, 783, 'to the side')
})

test('hands can wait on the cube before the lift', () => {
  for (const hold of [1300, 2000, 5000]) {
    const { starts } = follow({ path: lift({ hold }), until: hold + 1500 })
    near(starts, 783 + hold, `hold ${hold}`)
  }
})

test('the ten seconds that hands can wait on the cube end at the lift', () => {
  const path = (hold) => follow({ path: lift({ hold }), until: hold + 2000, step: 50 }).starts
  near(path(9700), 10483, 'just before')
  assert.deepEqual(path(10100), [])
})

test('hands hidden around the grip do not lose the start', () => {
  for (const [note, hidden, from, to] of [
    ['both for 300 ms before the lift', [0, 1], 220, 520],
    ['both for 300 ms in the lift', [0, 1], 400, 700],
    ['one for 500 ms', [1], 250, 750],
    ['one from the grip on', [0], 250, Infinity],
  ]) {
    const hide = (ms) => (ms > from && ms < to ? hidden : [])
    const { starts } = follow({ path: lift({ hold: 300 }), hide })
    near(starts, 1083, note)
  }
})

test('a hand hidden on its way to the cube does not lose the start', () => {
  // Last seen 0.45 from the cube, after more than half of its way.
  const far = { dx: 2.3, dy: 0.67 }
  const { ready, play, starts } = trial(60)
  ready(far)
  play(583, 2600, (ms) => {
    const options = lift({ from: far, hold: 100 })(ms)
    const hands = landmarks({ ...options, size: 60 })
    return [options, options.dx < 1.66 ? [hands[0]] : hands]
  })
  near(starts, 883, 'hidden on the way')
})

// One hand raises the cube from 200 ms on and sets it down at `land`, within
// `down` ms. The other hand leaves its rest to be on the cube at `join`.
function oneHand({ join, land = Infinity, down = 150, up = 0.9 }) {
  const { ready, play, starts } = trial()
  ready()
  play(583, 583 + Math.min(land, 3000) + 1000, (ms) => {
    if (starts.length) return rest
    const y = -up * (mix(0, 1, (ms - 200) / 200) - mix(0, 1, (ms - land + down) / down))
    const first = { ...between(rest, on, ms / 200), y }
    const second = between(rest, on, (ms - join + 200) / 200)
    const share = mix(0, 1, (ms - join + 200) / 200)
    const hands = [
      { ...first, dy: first.dy + y },
      { ...second, dy: second.dy + share * y },
    ]
    return [first, hands.map((hand, i) => landmarks(hand)[i])]
  })
  return starts
}

test('the second hand can come late, also once the cube is up', () => {
  for (const late of [-100, 0, 150, 300, 600, 900, 1100, 2700])
    near(oneHand({ join: 200 + late }), 783, `${late} ms after the cube left the desk`)
})

test('a cube raised by one hand does not start when the other one takes it at the landing', () => {
  for (const up of [0.6, 0.9])
    for (const down of [150, 400])
      for (const join of [-300, -200, -100, 0, 100]) {
        const land = 1200 + down
        const starts = oneHand({ up, down, land, join: land + join })
        assert.deepEqual(starts, [], `up ${up}, down in ${down}, other hand at ${join}`)
      }
})

test('a cube raised and put back in the hands is timed from the lift that follows', () => {
  const again = (ms) => ({ y: raised(200, 450)(ms).y + lift({ hold: 1000 })(ms).y })
  const { starts } = follow({ path: onCube(again) })
  near(starts, 1783, 'second lift')
})

// Up from 200 ms on and hidden after 700 for `gap` ms. In between it can be set
// down and raised again, so that it is up in every picture that shows it.
const hiddenLift = (gap, again) =>
  onCube((ms) => {
    const down = again == null ? 0 : mix(0, 1, (ms - 720) / 120) - mix(0, 1, (ms - again) / 150)
    return { y: -0.9 * (mix(0, 1, (ms - 200) / 150) - down), visible: ms <= 700 || ms >= 700 + gap }
  })

test('a raised cube that is hidden for a while and stays up keeps its time', () => {
  for (const gap of [300, 1500, 4000])
    near(follow({ path: hiddenLift(gap), until: gap + 1800 }).starts, 783, `hidden for ${gap}`)
})

test('a hidden cube that shows its lower part first, or is only nearer, keeps its time', () => {
  const size = 88
  const { ready, timer, starts } = trial(size)
  ready()
  for (let ms = 0; ms < 2600 && !starts.length; ms += 33) {
    const options = { ...lift({ up: 0.4 })(ms), visible: ms <= 500 || ms >= 800 }
    const { data } = scene(size, ms, { tone: [38, 42, 44], ...options })
    // A hand still covers the top in the first picture, down to where it was.
    if (ms >= 800 && ms < 833) data.fill(0, 0, 4 * width * Math.round(215 - 0.6 * size))
    const event = timer.read(data, width, height, 583 + ms, null, landmarks({ ...options, size }))
    if (event.phase === 'start') starts.push(event.atMs)
  }
  near(starts, 783, 'lower part first')
  const nearer = onCube((ms) => {
    const k = mix(0, 1, (ms - 200) / 300)
    return { yaw: 40, grow: 1 + 0.25 * k, y: -0.05 * k, visible: ms <= 900 || ms >= 1200 }
  })
  const shown = follow({ size: 60, path: nearer }).starts
  assert.equal(shown.length, 1)
  assert.ok(shown[0] < 983, `nearer, started at ${shown}`)
})

test('a cube put down while it is hidden is timed from the lift that follows', () => {
  for (const gap of [400, 1500, 4000]) {
    const until = gap + 2200
    // Up again when it shows. Only the hands were seen back at the desk.
    const { starts } = follow({ path: hiddenLift(gap, 550 + gap), until })
    assert.equal(starts.length, 1)
    assert.ok(Math.abs(starts[0] - 1133 - gap) <= 120, `hidden for ${gap}, ${starts}`)
    // The hands are hidden too, and one picture shows the cube in its place.
    const hide = (ms) => (ms > 700 && ms < 700 + gap ? [0, 1] : [])
    near(follow({ path: hiddenLift(gap, 730 + gap), until, hide }).starts, 1313 + gap, `found after ${gap}`)
  }
})

test('a candidate start is told before it is confirmed, and taken back with the cube', () => {
  const told = (path) => follow({ path }).events.filter((e) => e.phase === 'ready' && e.sinceMs != null)
  const { starts, events } = follow({ path: lift() })
  const first = events.find((e) => e.sinceMs != null)
  assert.ok(first.ms < 400, `told at ${first.ms}`)
  for (const e of events.filter((e) => e.phase === 'ready' && e.ms >= first.ms))
    assert.equal(e.sinceMs, starts[0])
  const back = follow({ path: onCube(raised(200, 500)) })
  assert.deepEqual(back.starts, [])
  assert.ok(back.events.some((e) => e.sinceMs != null))
  assert.equal(back.events.at(-1).sinceMs, undefined)
  assert.deepEqual(
    told((ms) => between(rest, on, ms / 200)),
    [],
  )
  for (const change of Object.values(handled)) assert.deepEqual(told(handle(change)), [])
})

// Both hands shift the cube on the desk by `by` cubies and stay on it. A cube
// pushed away goes up the picture and looks smaller.
const pitch = 35
const shifts = {
  away: (by) => ({ y: -(by / 3) * Math.sin((pitch * Math.PI) / 180), grow: 1 - 0.05 * by }),
  nearer: (by) => ({ y: (by / 3) * Math.sin((pitch * Math.PI) / 180), grow: 1 + 0.05 * by }),
  left: (by) => ({ x: -by / 3 }),
  right: (by) => ({ x: by / 3 }),
}
// Shifted from 250 to 400 ms, then up `wait` ms later.
const shifted = (direction, by, wait) =>
  onCube((ms) => {
    const moved = shifts[direction](by * mix(0, 1, (ms - 250) / 150))
    return { pitch, ...moved, y: (moved.y ?? 0) - 0.9 * mix(0, 1, (ms - 400 - wait) / 200) }
  })

test('a cube shifted on the desk in the hands is timed from the later lift', () => {
  for (const direction of Object.keys(shifts))
    for (const by of [0.3, 0.5, 0.7, 1])
      for (const wait of [500, 1500, 2500, 3500, 6000]) {
        const path = shifted(direction, by, wait)
        const { starts } = follow({ size: 70, path, until: wait + 1600 })
        near(starts, 983 + wait, `${by} cubies ${direction}, ${wait} ms before the lift`)
      }
})

test('a cube pushed away by one cubie rests there, however steeply the camera looks down', () => {
  // In ray-cast views such a push measures up to 0.035 more than a third of the
  // slope. A quick one is not seen on its way, so it is measured in full.
  for (const pitch of [25, 30, 35, 40, 44, 50])
    for (const quick of [30, 150]) {
      const rise = Math.sin((pitch * Math.PI) / 180) / 3 + 0.035
      const path = (wait) =>
        onCube((ms) => ({
          pitch,
          y: -rise * mix(0, 1, (ms - 250) / quick) - 0.9 * mix(0, 1, (ms - 400 - wait) / 200),
        }))
      const note = `${pitch} degrees in ${quick} ms`
      near(follow({ size: 70, path: path(1000), until: 2600 }).starts, 1983, note)
      assert.deepEqual(follow({ size: 70, path: path(Infinity), until: 5000 }).starts, [], `held, ${note}`)
    }
})

test('a cube held too low to count as raised rests there, also for a camera near the desk', () => {
  for (const pitch of [10, 15, 20]) {
    const path = onCube((ms) => ({
      pitch,
      y: -0.19 * mix(0, 1, (ms - 250) / 150) - 0.9 * mix(0, 1, (ms - 1900) / 200),
    }))
    near(follow({ size: 70, path }).starts, 2483, `${pitch} degrees`)
  }
})

test('a shifted cube rests after 250 ms, so a lift soon after the shift has its own time', () => {
  for (const by of [0.7, 1])
    near(follow({ size: 70, path: shifted('away', by, 400) }).starts, 1383, `${by} cubies away`)
})

test('an outline that widens as a shifted cube comes to rest does not bring the shift back', () => {
  for (const grow of [1.06, 1.08])
    for (const from of [462, 528, 594]) {
      const path = onCube((ms) => ({
        pitch: 45,
        yaw: 45,
        y: ms < 300 ? 0 : ms < 700 ? -0.24 : -mix(0.24, 1.1, (ms - 700) / 150),
        ...(ms >= from ? { grow } : {}),
      }))
      const { starts } = follow({ size: 60, path })
      assert.equal(starts.length, 1)
      assert.ok(
        starts[0] >= 583 + from,
        `${grow} times as wide from ${from}, started at ${starts[0] - 583}`,
      )
    }
})

test('a cube pushed along the desk and held there is not a start and is not told as one', () => {
  for (const direction of Object.keys(shifts))
    for (const by of [0.5, 1]) {
      const { starts, events } = follow({ size: 70, path: shifted(direction, by, Infinity), until: 5000 })
      assert.deepEqual(starts, [], `${by} cubies ${direction}`)
      assert.ok(!events.some((e) => e.sinceMs != null), `${by} cubies ${direction}`)
    }
})

test('a hand that rests close beside the cube does not count for the other one', () => {
  for (const off of [0.13, 0.17, 0.2, 0.25])
    for (const up of [0.4, 0.6, 0.9]) {
      const beside = { dx: 1.22 + off, dy: 0.5 }
      const { frame, starts, timer } = trial()
      const see = (t, options, second) => frame(t, options, [landmarks(options)[0], landmarks(second)[1]])
      for (let t = 0; t <= 550; t += 50) see(t, rest, beside)
      assert.equal(timer.phase, 'ready', `${off}`)
      for (let ms = 0; ms < 2200; ms += 33) see(583 + ms, lift({ up })(ms), beside)
      assert.deepEqual(starts, [], `${off} beside the cube, raised by ${up}`)
    }
})

test('a hand that stays behind, or never left its rest, does not count', () => {
  const beside = { dx: 1.35, dy: 0.5 }
  const toward = (ms) => {
    const k = mix(0, 1, (ms - 200) / 300)
    return { ...onCube(() => ({}))(ms), yaw: 40, grow: 1 + 0.25 * k, y: -0.17 * k }
  }
  // `share` is how far the second hand goes up, as a part of the cube's rise.
  for (const [note, size, path, from, share] of [
    ['reached the cube and stayed', 88, lift({ up: 0.4 }), rest, 0],
    ['reached the cube and rose a quarter as far', 88, lift({ up: 0.6 }), rest, 0.25],
    ['rests beside a cube raised toward the camera', 60, toward, beside, 0],
  ]) {
    const { frame, starts, timer } = trial(size)
    const see = (t, options, second) =>
      frame(t, options, [landmarks({ ...options, size })[0], landmarks({ ...second, size })[1]])
    for (let t = 0; t <= 550; t += 50) see(t, rest, from)
    assert.equal(timer.phase, 'ready', note)
    for (let ms = 0; ms < 2600; ms += 33) {
      const options = path(ms)
      const second = between(from, beside, ms / 200)
      see(583 + ms, options, { ...second, dy: second.dy + share * options.y })
    }
    assert.deepEqual(starts, [], note)
  }
})

test('a hand that joins long after the other one raised the cube does not start', () => {
  const { ready, play, starts } = trial()
  ready()
  play(583, 6500, (ms) => {
    const first = lift()(ms)
    const second = ms < 4000 ? rest : { ...first, dx: mix(rest.dx, on.dx, (ms - 4000) / 200) }
    return [first, [landmarks(first)[0], landmarks(second)[1]]]
  })
  assert.deepEqual(starts, [])
})

test('a hand that came to the cube and is seen away again does not count', () => {
  const { ready, play, starts } = trial()
  ready()
  play(583, 2600, (ms) => {
    const first = lift({ hold: 300 })(ms)
    const second = ms < 300 ? between(rest, on, ms / 200) : between(on, rest, (ms - 300) / 150)
    // Out of view before the cube is up.
    const hands = [landmarks(first)[0], landmarks(second)[1]]
    return [first, ms < 480 ? hands : [hands[0]]]
  })
  assert.deepEqual(starts, [])
})

test('a cube kept moving low in the hands does not lose the later lift or date it back', () => {
  const low = (ms) => (ms < 250 ? 0 : ms % 260 < 130 ? 0.1 : 0.2)
  const path = (ms) => ({ y: ms < 4000 ? -low(ms) : -mix(0.1, 0.9, (ms - 4000) / 200) })
  const { starts } = follow({ path: onCube(path), until: 5600 })
  assert.equal(starts.length, 1)
  assert.ok(Math.abs(starts[0] - 4583) <= 1050, `${starts[0]}`)
})

test('the time between a picture on the desk and one of a raised cube does not count', () => {
  const path = onCube((ms) => ({ y: ms >= 300 && ms <= 800 ? -0.6 : 0 }))
  const { starts } = follow({ path, step: 100 })
  assert.deepEqual(starts, [])
})

test('a cube bounced in the hands does not add up to a start', () => {
  const bounce = (ms) => ({ y: ms < 200 ? 0 : (ms - 200) % 450 < 250 ? -0.6 : -0.15 })
  const { starts } = follow({ path: onCube(bounce), until: 2600 })
  assert.deepEqual(starts, [])
})

test('one odd outline during a lift keeps its time', () => {
  // For one picture the cube seems to be back in its place.
  const path = (ms) => {
    const options = lift()(ms)
    return ms > 500 && ms <= 533 ? { ...options, y: 0 } : options
  }
  const { starts } = follow({ path })
  near(starts, 783, 'one odd outline')
})

test('a raised cube is measured whole when a finger splits its outline', () => {
  const size = 88
  for (const top of [-0.3, -0.1, 0.1]) {
    const { ready, timer, starts } = trial(size)
    ready()
    for (let ms = 0; ms < 2600 && !starts.length; ms += 33) {
      const options = lift({ up: 0.4 })(ms)
      const { data, anchor } = scene(size, ms, { tone: [38, 42, 44], ...options })
      const from = Math.round(anchor.y + (options.y + top) * size)
      if (ms > 200)
        for (let y = from; y < from + 0.15 * size; y++)
          for (let x = Math.round(anchor.x - size); x < anchor.x + size; x++)
            data.set([38, 42, 44], 4 * (y * width + x))
      const event = timer.read(data, width, height, 583 + ms, null, landmarks({ ...options, size }))
      if (event.phase === 'start') starts.push(event.atMs)
    }
    near(starts, 783, `finger at ${top}`)
  }
})
