import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, POSES, SOLVED, turn, project } from '../src/cube.js'
import { DEFAULT, classifier, checkPalette } from '../src/vision/colors.js'
import { guide } from './fixed/geometry.js'
import { Scanner, classifyCenter } from '../src/scan/scanner.js'

const mixed = "R F' D L U R2 F B' D".split(' ').reduce(turn, SOLVED)
const rotate = (array) => [2, 5, 8, 1, 4, 7, 0, 3, 6].map((i) => array[i])
function tile(state, i, n = 0, colors = DEFAULT) {
  let rgb = [...state.slice(i * 9, i * 9 + 9)].map((ch) => [...colors[FACES.indexOf(ch)]])
  const start = (i % 3) * 9
  let points = guide.slice(start, start + 9).map(({ center: [x, y] }) => [x * 260 + 15, y * 260 + 50])
  while (n-- > 0) {
    rgb = rotate(rgb)
    points = rotate(points)
  }
  return { rgb, points }
}

function visible(state, pose) {
  const view = project(state, pose)
  return [2, 0, 1].map((i) => tile(view, i, (i + 1) % 4))
}

function hold(scanner, items, start = 0) {
  let result
  for (const dt of [0, 35, 70, 105]) result = scanner.read(items, start + dt)
  return result
}

test('isolated rotated faces arrive in arbitrary order and resolve by unique reachability', () => {
  const scanner = new Scanner()
  const order = [5, 3, 0, 1, 4, 2]
  for (const [i, face] of order.entries()) {
    const result = hold(scanner, [tile(mixed, face, i % 4)], i * 200)
    assert.equal(Object.keys(scanner.faces).length, i + 1)
    assert.equal(result?.state, i === 5 ? mixed : undefined)
  }
  assert.equal([...FACES].map((face) => scanner.faces[face]).join(''), mixed)
  assert.deepEqual(scanner.read([], 3000), { state: mixed, colors: DEFAULT })
})

test('a symmetric face has one distinct arrangement, and conflicting valid states stay pending', () => {
  for (const state of [SOLVED, turn(SOLVED, 'R')]) {
    const scanner = new Scanner()
    for (let i = 0; i < 6; i++) hold(scanner, [tile(state, i, i % 4)], i * 240)
    if (state === SOLVED) assert.equal(scanner.result.state, state)
    else {
      assert.equal(scanner.result, null)
      assert.match(scanner.message, /orientation/)
      hold(scanner, visible(state, FACES), 2000)
      const done = hold(scanner, visible(state, 'DBLUFR'), 2200)
      assert.equal(done.state, state)
    }
  }
})

test('shared boundaries orient three simultaneous readings in all 24 views', () => {
  for (const pose of POSES) {
    const scanner = new Scanner()
    assert.equal(hold(scanner, visible(mixed, pose)), null)
    for (const face of pose.slice(0, 3)) {
      const i = FACES.indexOf(face)
      assert.equal(scanner.faces[face], mixed.slice(9 * i, 9 * i + 9), pose + ' ' + face)
    }
    const other = POSES.find((p) => [...p.slice(0, 3)].every((c) => pose.slice(3).includes(c)))
    assert.equal(hold(scanner, visible(mixed, other), 300).state, mixed)
  }
})

test('a scan requires consecutive, fresh matching samples and distinct centers', () => {
  const scanner = new Scanner()
  const f = tile(mixed, 2)
  for (const now of [0, 1, 10, 1000, 1030]) assert.equal(scanner.read([f], now), null)
  scanner.read([], 1080)
  scanner.read([f], 1100)
  scanner.read([tile(SOLVED, 2)], 1150)
  scanner.read([f], 1200)
  assert.deepEqual(scanner.faces, {})
  hold(scanner, [f, f], 1300)
  const dim = tile(SOLVED, 2)
  dim.rgb[4] = [30, 20, 18]
  hold(scanner, [dim, { rgb: [] }], 1500)
  assert.deepEqual(scanner.faces, {})
  hold(scanner, [f], 1800)
  assert.equal(scanner.faces.F, mixed.slice(18, 27))
})

test('calibrated colors average repeated center readings despite exposure variation', () => {
  const colors = [
    [207, 198, 190],
    [191, 30, 25],
    [20, 145, 55],
    [211, 203, 30],
    [219, 110, 23],
    [27, 79, 187],
  ]
  const scanner = new Scanner()
  for (let i = 0; i < 6; i++) {
    for (const [j, delta] of [-4, 2, 4, -2].entries()) {
      const { rgb, points } = tile(mixed, i, j, colors)
      scanner.read([{ rgb: rgb.map((color) => color.map((c) => c + delta)), points }], i * 300 + j * 35)
    }
  }
  assert.deepEqual(scanner.result, { state: mixed, colors })
})

test('ambiguous stickers stay unknown and clear readings repair them', () => {
  const scanner = new Scanner()
  for (let i = 0; i < 6; i++) {
    const item = tile(SOLVED, i)
    if (i === 5) item.rgb[0] = [224, 66, 24]
    hold(scanner, [item], i * 300)
  }
  assert.equal(scanner.result, null)
  assert.equal(scanner.faces.B, '?BBBBBBBB')
  assert.match(scanner.message, /sticker 1/)
  assert.equal(hold(scanner, [tile(SOLVED, 5)], 1900).state, SOLVED)
})

test('a specific rescan keeps the other five readings and invalidates the prior result', () => {
  const scanner = new Scanner()
  hold(scanner, visible(mixed, FACES))
  hold(scanner, visible(mixed, 'DBLUFR'), 200)
  assert.equal(scanner.result.state, mixed)
  scanner.rescan('U')
  assert.equal(scanner.result, null)
  assert.equal(scanner.faces.U, undefined)
  assert.equal(Object.keys(scanner.faces).length, 5)
  const bad = tile(mixed, 0)
  bad.rgb[0] = DEFAULT[0]
  assert.equal(hold(scanner, [bad], 500), null)
  assert.match(scanner.message, /nine/)
  scanner.rescan('U')
  assert.equal(hold(scanner, [tile(mixed, 0, 1)], 800).state, mixed)
  assert.throws(() => scanner.rescan('X'), RangeError)
})

test('a flipped edge cannot pass even with consistent shared edges and counts', () => {
  const wrong = [...SOLVED]
  ;[wrong[5], wrong[10]] = [wrong[10], wrong[5]]
  const scanner = new Scanner()
  hold(scanner, visible(wrong.join(''), FACES))
  assert.equal(hold(scanner, visible(wrong.join(''), 'DBLUFR'), 300), null)
  assert.match(scanner.message, /orientation/)
})

test('partial detections never vote for a missing center or covered stickers', () => {
  const scanner = new Scanner()
  const sample = tile(mixed, 2)
  function masked(ids) {
    const observed = sample.rgb.map((_, i) => !ids.includes(i))
    const rgb = sample.rgb.map((c, i) => (observed[i] ? c : [240, 146, 90]))
    return { ...sample, rgb, partial: true, observed }
  }
  hold(scanner, [masked([4])])
  hold(scanner, [masked([0, 1, 2])], 140)
  assert.equal(scanner.streaks.F, undefined)
  hold(scanner, [masked([0, 3])], 300)
  assert.equal(scanner.faces.F, undefined)
  scanner.read([sample], 440)
  assert.equal(scanner.faces.F, undefined)
  scanner.read([sample], 475)
  assert.equal(scanner.faces.F, mixed.slice(18, 27))
})

test('detector and scanner recover the state from opposite synthetic corner views', async () => {
  const { renderFrame } = await import('./fixtures/render-fixture.js')
  const { detect } = await import('../src/vision/detect.js')
  for (const state of [SOLVED, mixed, turn(SOLVED, 'R')]) {
    const scanner = new Scanner()
    for (const [i, pose] of [FACES, 'DBLUFR'].entries()) {
      const rgba = renderFrame(project(state, pose))
      const items = detect(rgba, 180, 180)
      hold(scanner, items, i * 300)
    }
    assert.equal(scanner.result?.state, state)
  }
})

test('distinct center names with overlapping measured colors cannot arm the scanner', () => {
  const colors = [...DEFAULT]
  colors[1] = [255, 44, 0]
  colors[4] = [255, 70, 0]
  const scanner = new Scanner()
  for (let i = 0; i < 6; i++) hold(scanner, [tile(SOLVED, i, 0, colors)], i * 300)
  assert.equal(scanner.result, null)
  assert.match(scanner.message, /L and R look too similar/)
})

test('center naming and calibrated color checks reject ambiguous color pairs', () => {
  const predict = classifier(DEFAULT)
  for (const [i, rgb] of DEFAULT.entries()) {
    for (const gain of [0.56, 0.85, 1]) {
      const dim = rgb.map((v) => Math.round(v * gain))
      assert.equal(classifyCenter(dim), i)
      assert.equal(predict(dim), i)
    }
  }
  for (const [rgb, feedback] of [
    [[255, 250, 201], /white or yellow/i],
    [[245, 67, 17], /red or orange/i],
    [[35, 201, 201], /blue or green/i],
  ]) {
    assert.equal(classifyCenter(rgb), -1)
    assert.equal(predict(rgb), -1)
    const item = tile(mixed, 1)
    item.rgb[4] = rgb
    const scanner = new Scanner()
    hold(scanner, [item])
    assert.deepEqual(scanner.faces, {})
    assert.match(scanner.feedback, feedback)
  }
})

test('glare across a sticker cannot supply a vote or replace a clean reading', () => {
  const scanner = new Scanner()
  const face = tile(mixed, 2)
  const item = tile(mixed, 2)
  item.glare = item.rgb.map((_, i) => i === 0)
  item.rgb[0] = [255, 255, 255]
  hold(scanner, [item])
  assert.equal(scanner.faces.F, undefined)
  assert.equal(scanner.partial.F[0], '?')
  assert.match(scanner.feedback, /glare/i)
  scanner.read([face], 140)
  assert.equal(scanner.faces.F, undefined)
  scanner.read([face], 175)
  assert.equal(scanner.faces.F, mixed.slice(18, 27))
})

test('revisiting a misread face repairs an invalid check without a rescan click', () => {
  const scanner = new Scanner()
  for (let i = 0; i < 6; i++) {
    const item = tile(mixed, i)
    if (i === 3) item.rgb[0] = DEFAULT[3]
    hold(scanner, [item], i * 300)
  }
  assert.equal(scanner.result, null)
  assert.equal(hold(scanner, [tile(mixed, 3, 1)], 2300)?.state, mixed)
})

test('a missing detection, a single bad patch and changing adjacent views do not erase a stable face', () => {
  const scanner = new Scanner()
  const bad = tile(mixed, 2)
  bad.rgb[0] = [255, 255, 255]
  scanner.read([tile(mixed, 2)], 0)
  scanner.read(visible(mixed, FACES), 35)
  scanner.read([], 70)
  scanner.read([bad], 105)
  scanner.read(visible(mixed, FACES), 140)
  assert.equal(scanner.faces.F, mixed.slice(18, 27))
})

test('a moving fingertip can reveal a symmetric face gradually, with no inferred stickers', () => {
  const scanner = new Scanner()
  for (let i = 0; i < 5; i++) {
    const item = tile(SOLVED, 1)
    const corner = [0, 2, 6, 8, 0][i]
    item.observed = item.rgb.map((_, k) => k !== corner)
    item.partial = true
    item.rgb[corner] = [180, 90, 76]
    scanner.read([item], i * 34)
  }
  assert.equal(scanner.faces.R, 'RRRRRRRRR')
})

test('a local reference distinguishes ambiguous red from orange without supplying stickers', () => {
  const scanner = new Scanner()
  const colors = DEFAULT.map((c) => [...c])
  colors[1] = [226, 69, 24]
  colors[4] = [240, 145, 16]
  assert.equal(scanner.identify(colors[1]), -1)
  hold(scanner, [tile(mixed, 1, 0, colors)])
  assert.equal(scanner.faces.R, undefined)
  assert.match(scanner.learn([255, 255, 255], 3), /cannot separate/)
  assert.match(scanner.learn(colors[1], 5), /cannot separate/)
  assert.equal(scanner.learn(colors[1], 1), null)
  assert.equal(scanner.identify(colors[1]), 1)
  assert.equal(scanner.identify(colors[4]), 4)
  assert.match(scanner.learn(colors[1], 4), /Too close/)
  assert.equal(scanner.faces.R, undefined)
  for (let i = 0; i < 6; i++) hold(scanner, [tile(mixed, i, 0, colors)], 300 + i * 200)
  assert.equal(scanner.result.state, mixed)
  assert.equal(new Scanner().identify(colors[1]), -1)
})

test('two separated visits assemble complementary stickers after a quarter turn', () => {
  const s = new Scanner()
  function part(hidden, n) {
    const { rgb } = tile(mixed, 2)
    let measured = rgb.map((_, i) => !hidden.includes(i))
    let values = rgb.map((c, i) => (measured[i] ? c : [255, 255, 255]))
    for (let i = 0; i < n; i++) {
      measured = rotate(measured)
      values = rotate(values)
    }
    return { rgb: values, partial: true, observed: measured }
  }
  hold(s, [part([0, 7], 0)])
  assert.equal(s.faces.F, undefined)
  hold(s, [tile(mixed, 0)], 500)
  assert.equal(s.partial.F.split('?').length, 3)
  const revisit = part([1, 6], 1)
  s.read([revisit], 1300)
  assert.equal(s.faces.F, undefined)
  hold(s, [revisit], 1400)
  assert.equal(s.faces.F, rotate([...mixed.slice(18, 27)]).join(''))
  s.rescan('F')
  hold(s, [revisit], 2400)
  assert.equal(s.faces.F, undefined)
})

test('a symmetrical pattern cannot orient two unrelated visits', () => {
  const s = new Scanner()
  for (const [i, corner] of [0, 2, 8, 6].entries()) {
    const face = tile(SOLVED, 1)
    face.observed = face.rgb.map((_, k) => k !== corner)
    face.partial = true
    hold(s, [face], i * 900)
  }
  assert.equal(s.faces.R, undefined)
})

test('close reds and oranges separate when both hue and relative exposure support it', () => {
  const palette = [
    [195, 191, 184],
    [126, 35, 41],
    [18, 132, 63],
    [178, 177, 65],
    [228, 85, 53],
    [12, 78, 134],
  ]
  const s = new Scanner()
  // With only the bright orange face in sight both center colors would
  // formerly have the same static name. Revisit that reading automatically.
  for (const [i, face] of [4, 1, 2, 0, 3, 5].entries()) hold(s, [tile(SOLVED, face, 0, palette)], i * 300)
  assert.deepEqual(s.result, { state: SOLVED, colors: palette })
  const read = classifier(palette)
  assert.equal(read([142, 60, 53]), 1)
  assert.equal(read([237, 107, 88]), 4)
  assert.equal(read([128, 160, 121]), -1)
  assert.equal(read([121, 140, 166]), -1)
})

test('strongly separated warm hues survive a bright red sticker and a shaded orange one', () => {
  const palette = DEFAULT.slice()
  palette[1] = [151, 31, 36]
  palette[4] = [254, 98, 46]
  const read = classifier(palette)
  assert.equal(read([254, 84, 83]), 1)
  assert.equal(read([135, 52, 25]), 4)
  assert.equal(read([198, 58, 39]), -1)
})

test('cool white tint and a cyan green learn from repeated readings', () => {
  const colors = [
    [172, 193, 214],
    [150, 26, 40],
    [8, 140, 137],
    [178, 188, 52],
    [220, 95, 30],
    [17, 107, 162],
  ]
  const s = new Scanner()
  for (let i = 0; i < 6; i++) {
    for (let frame = 0; frame < 10; frame++) s.read([tile(mixed, i, 1, colors)], i * 500 + frame * 33)
  }
  assert.equal(s.result?.state, mixed)
  assert.equal(classifier(colors)([181, 201, 212]), 0)
  assert.equal(classifier(colors)([176, 194, 52]), 3)
})

test('a uniquely located bad sticker is flagged for a fresh read without a silent fix', () => {
  const s = new Scanner()
  const near = visible(SOLVED, FACES)
  near[0].rgb[1] = DEFAULT[5]
  hold(s, near)
  hold(s, visible(SOLVED, 'DBLUFR'), 500)
  assert.equal(s.result, null)
  assert.equal(s.suspect.key, 'F')
  assert.equal(s.faces.F[s.suspect.index], 'B')
  assert.match(s.feedback, /green/)
  assert.equal(hold(s, visible(SOLVED, FACES), 1000)?.state, SOLVED)
  assert.equal(s.suspect, null)
})

test('the scanned state and palette are independent of retries, votes and manual edits', () => {
  const scan = new Scanner()
  scan.read([], 0)
  hold(scan, visible(mixed, FACES), 100)
  const first = hold(scan, visible(mixed, 'DBLUFR'), 400)
  assert.equal(scan.stats.noGrid, 1)
  assert.equal(scan.scanMs, 505 + scan.validationMs)
  assert.throws(() => {
    first.state = SOLVED
  }, TypeError)
  assert.throws(() => {
    first.colors[0][1] = 0
  }, TypeError)
  assert.throws(() => {
    first.colors.pop()
  }, TypeError)
  scan.captures.U.rgb[4][1] = 0
  scan.rescan('U')
  assert.equal(scan.stats.retries, 1)
  assert.equal(scan.validationMs, undefined)
  assert.equal(scan.learn(DEFAULT[0], 0), null)
  assert.equal(scan.stats.corrections, 1)
  assert.equal(scan.stats.retries, 1)
  assert.equal(scan.result, null)
  assert.deepEqual(first, { state: mixed, colors: DEFAULT })
})

test('a faster camera can satisfy the same 90 ms minimum dwell', () => {
  for (const hz of [30, 60, 120]) {
    const scan = new Scanner()
    for (let i = 0; (i * 1000) / hz <= 150; i++) {
      const now = (i * 1000) / hz
      scan.read([tile(mixed, 2)], now)
      if (now < 90) assert.equal(scan.faces.F, undefined)
    }
    assert.equal(scan.faces.F, mixed.slice(18, 27), hz + ' Hz')
  }
})

test('strong warm white needs corroboration and stays distinct from washed-out yellow', () => {
  const warm = [211, 192, 143]
  const palette = [warm, ...DEFAULT.slice(1)]
  const solitary = new Scanner()
  const face = tile(SOLVED, 0)
  face.rgb.fill(DEFAULT[2])
  face.rgb[4] = warm
  hold(solitary, [face])
  hold(solitary, [face], 200)
  assert.equal(solitary.light.white, null)
  assert.equal(solitary.identify(warm), -1)
  assert.ok(solitary.stats.ambiguous > 0)
  const scan = new Scanner()
  for (const i of [0, 1, 2, 3, 4, 5]) {
    for (let t = 0; t < 8; t++) scan.read([tile(mixed, i, 0, palette)], i * 300 + t * 33)
  }
  assert.equal(scan.result?.state, mixed)
  const read = classifier(scan.result.colors)
  assert.equal(read([212, 191, 145]), 0)
  for (const ambiguous of [
    [210, 206, 145],
    [222, 220, 169],
    [143, 192, 211],
  ]) {
    assert.equal(scan.identify(ambiguous), -1)
    assert.equal(read(ambiguous), -1)
  }
})

test('warm whites cannot bootstrap one another or override a plausible yellow reflection', () => {
  const warm = [230, 217, 183]
  const supporting = [230, 224, 201]
  for (const [candidate, second] of [
    [warm, warm], // Only one distinct patch was confidently white under this tint.
    [[230, 222, 188], supporting], // Near the measured white-yellow blend.
    [[249, 236, 199], supporting], // Too close to clipping.
  ]) {
    const palette = [...DEFAULT]
    palette[0] = [230, 230, 218]
    palette[3] = [240, 192, 12]
    const scanner = new Scanner()
    for (const [visit, face] of [4, 2, 0, 1, 5, 3].entries()) {
      const entry = tile(mixed, face, 0, palette)
      if (face === 4) entry.rgb[6] = candidate
      if (face === 2) {
        entry.rgb[1] = supporting
        entry.rgb[7] = second
      }
      hold(scanner, [entry], 300 * visit)
    }
    assert.equal(Object.keys(scanner.faces).length, 6)
    assert.equal(scanner.result, null)
    assert.equal(scanner.faces.L, 'LDDBLD?FR')
    assert.equal(scanner.faces.F[7], second === warm ? '?' : 'U')
  }
})

test('a redundant white center revisit cannot erase unrelated readings during a blue-side repair', () => {
  const warm = [[230, 217, 183], ...DEFAULT.slice(1)]
  const cool = [[230, 230, 218], ...DEFAULT.slice(1)]
  const scanner = new Scanner()
  for (let face = 0; face < 6; face++) {
    const entry = tile(mixed, face, 0, warm)
    if (face === 5) entry.rgb[0] = DEFAULT[1]
    hold(scanner, [entry], face * 300)
  }
  assert.equal(scanner.result, null)
  assert.match(scanner.message, /Recheck red/)
  hold(scanner, [tile(mixed, 0, 0, cool)], 1800)
  assert.deepEqual(scanner.captures.U.rgb[4], warm[0])
  assert.equal(scanner.faces.F, mixed.slice(18, 27))
  assert.equal(hold(scanner, [tile(mixed, 5, 0, warm)], 2100).state, mixed)

  // Explicit retries take precedence. A further view can then clarify
  // missing stickers under the same warm light as the other five sides.
  scanner.rescan('U')
  hold(scanner, [tile(mixed, 0, 0, cool)], 2400)
  assert.deepEqual(scanner.captures.U.rgb[4], cool[0])
  assert.equal(scanner.result, null)
  assert.equal(hold(scanner, [tile(mixed, 0, 0, warm)], 2800)?.state, mixed)
})

test('warm calibration uses green contrast for close red and orange before a yellow revisit', () => {
  const palettes = [
    [
      [211, 178, 151],
      [160, 30, 16],
      [12, 116, 65],
      [198, 157, 52],
      [201, 72, 31],
      [17, 77, 127],
    ],
    [
      [175, 168, 170],
      [151, 35, 17],
      [18, 118, 74],
      [179, 159, 45],
      [197, 69, 33],
      [8, 73, 148],
    ],
  ]
  for (const colors of palettes) {
    const scanner = new Scanner()
    for (const [visit, face] of [2, 5, 1, 0, 4, 3].entries()) {
      for (let t = 0; t < 8; t++) {
        const exposed = colors.map((rgb) => rgb.map((c) => Math.round(c * (0.96 + 0.01 * t))))
        scanner.read([tile(mixed, face, visit % 4, exposed)], visit * 300 + t * 33)
      }
    }
    assert.equal(scanner.result?.state, mixed)
    const read = classifier(scanner.result.colors)
    for (const gain of [0.75, 1, 1.15]) {
      for (const i of [1, 4]) assert.equal(read(colors[i].map((c) => Math.round(c * gain))), i)
    }
  }
})

test('one color cue alone cannot resolve neighboring red and orange readings', () => {
  const colors = [...DEFAULT]
  colors[1] = [151, 35, 17]
  colors[4] = [197, 69, 33]
  const read = classifier(colors)
  assert.equal(read([174, 52, 25]), -1) // Midway between the centers.
  assert.equal(read([197, 46, 7]), -1) // Orange hue but red green-channel ratio.
  for (const candidate of [
    [148, 52, 25], // No exposure support.
    [216, 61, 22], // Weak green contrast.
    [211, 49, 24], // Exposure difference alone.
  ]) {
    colors[4] = candidate
    assert.match(checkPalette(colors), /too similar/)
  }
})

test('a measured yellow stays yellow across the warm hue boundary', () => {
  const palette = [
    [211, 181, 143],
    [165, 32, 20],
    [31, 121, 74],
    [207, 154, 36],
    [200, 66, 15],
    [10, 63, 119],
  ]
  const read = classifier(palette)
  for (const rgb of [
    [209, 156, 35],
    [219, 162, 39],
    [205, 150, 36],
    [219, 161, 39],
  ])
    assert.equal(read(rgb), 3)
  assert.equal(read([159, 53, 12]), 4)
  assert.equal(read([217, 175, 87]), -1) // Similar hue, weaker saturation.
  assert.equal(read([212, 148, 37]), -1) // Similar saturation, different hue.
  const competing = [...palette]
  competing[4] = [210, 115, 20] // Orange at 30°, too near this yellow.
  assert.notEqual(classifier(competing)([219, 162, 39]), 3)
  assert.equal(classifier(DEFAULT)([219, 162, 39]), 4)
  assert.equal(new Scanner().identify([219, 162, 39]), 4)

  // The sticker arrives before the center. Reinterpret it only after
  // collecting the complete palette. A washed-out sample stays pending.
  for (const [sticker, expected] of [
    [[219, 162, 39], mixed],
    [[217, 175, 87], undefined],
  ]) {
    const scanner = new Scanner()
    for (const [visit, face] of [0, 1, 2, 4, 3, 5].entries()) {
      const view = tile(mixed, face, 0, palette)
      if (face === 0) view.rgb[8] = sticker
      for (let t = 0; t < 8; t++) scanner.read([view], visit * 300 + t * 33)
    }
    assert.equal(scanner.result?.state, expected)
    if (!expected) assert.equal(scanner.faces.U[8], '?')
  }
})
