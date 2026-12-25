import test from 'node:test'
import assert from 'node:assert/strict'
import { FACES, SOLVED, POSES, turn, validate, regrip, project } from '../src/cube.js'

const unique = Array.from({ length: 54 }, (_, i) => String.fromCharCode(65 + i)).join('')
const faceOf = (state, face) => state.slice(FACES.indexOf(face) * 9, FACES.indexOf(face) * 9 + 9)
const clockwise = (block) => [6, 3, 0, 7, 4, 1, 8, 5, 2].map((i) => block[i]).join('')

test('all six clockwise outer turns match the standard face and strip directions', () => {
  const expected = {
    U: 'UUUUUUUUU BBBRRRRRR RRRFFFFFF DDDDDDDDD FFFLLLLLL LLLBBBBBB',
    R: 'UUFUUFUUF RRRRRRRRR FFDFFDFFD DDBDDBDDB LLLLLLLLL UBBUBBUBB',
    F: 'UUUUUULLL URRURRURR FFFFFFFFF RRRDDDDDD LLDLLDLLD BBBBBBBBB',
    D: 'UUUUUUUUU RRRRRRFFF FFFFFFLLL DDDDDDDDD LLLLLLBBB BBBBBBRRR',
    L: 'BUUBUUBUU RRRRRRRRR UFFUFFUFF FDDFDDFDD LLLLLLLLL BBDBBDBBD',
    B: 'RRRUUUUUU RRDRRDRRD FFFFFFFFF DDDDDDLLL ULLULLULL BBBBBBBBB',
  }
  for (const face of FACES) {
    assert.equal(turn(SOLVED, face), expected[face].replaceAll(' ', ''))
    const once = turn(unique, face)
    assert.equal(faceOf(once, face), clockwise(faceOf(unique, face)))
    assert.equal(turn(once, face), turn(unique, face + '2'))
    assert.equal(turn(once, face + "'"), unique)
    assert.equal(turn(turn(once, face), face + '2'), unique)
  }
})

test('regrips rotate centers and in-plane sticker order as viewed from outside', () => {
  assert.equal(regrip(FACES, 'x'), 'FRDBLU')
  assert.equal(regrip(FACES, 'y'), 'UBRDFL')
  assert.equal(regrip(FACES, 'z'), 'LUFRDB')
  assert.equal(project(unique), unique)
  const x = project(unique, regrip(FACES, 'x'))
  assert.equal(faceOf(x, 'U'), faceOf(unique, 'F'))
  assert.equal(faceOf(x, 'B'), [...faceOf(unique, 'U')].reverse().join(''))
  assert.equal(faceOf(x, 'R'), clockwise(faceOf(unique, 'R')))
  assert.equal(new Set(POSES).size, 24)
  for (const pose of POSES) {
    assert.equal(project(SOLVED, pose), [...pose].map((c) => c.repeat(9)).join(''))
    for (const axis of 'xyz') {
      const changed = regrip(pose, axis)
      assert.equal(regrip(changed, axis + "'"), pose)
      assert.equal(regrip(changed, axis), regrip(pose, axis + '2'))
      assert.equal(project(project(unique, pose), regrip(FACES, axis)), project(unique, changed))
    }
  }
})

test('canonical turns project to the corresponding view layer at every orientation', () => {
  for (const pose of POSES) {
    for (const [index, face] of [...FACES].entries()) {
      for (const suffix of ['', "'", '2']) {
        assert.equal(
          project(turn(unique, pose[index] + suffix), pose),
          turn(project(unique, pose), face + suffix),
        )
      }
    }
  }
})

test('all states in a varied legal walk validate', () => {
  let state = SOLVED
  let seed = 42
  assert.equal(validate(state), null)
  for (let i = 0; i < 500; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const move = FACES[seed % 6] + ['', "'", '2'][Math.floor(seed / 6) % 3]
    state = turn(state, move)
    assert.equal(validate(state), null)
  }
})

// Sticker numbers here are one-based in face order, independent of the
// engine's coordinate model. Each cycle moves the first sticker to the end.
function cycled(...cycles) {
  const state = [...SOLVED]
  for (const cycle of cycles) {
    const ids = cycle.map(([face, n]) => 9 * FACES.indexOf(face) + Number(n) - 1)
    const colors = ids.map((i) => state[i])
    ids.forEach((id, i) => {
      state[id] = colors[(i + 1) % ids.length]
    })
  }
  return state.join('')
}

test('malformed, duplicate, mirrored and unreachable pieces fail validation', () => {
  assert.match(validate(''), /54/)
  assert.match(validate(SOLVED.replace('U', '?')), /54/)
  assert.match(validate(cycled(['U5', 'D5'])), /center/)
  assert.match(validate(SOLVED.replace('U', 'F')), /nine/)
  assert.match(validate(cycled(['U6', 'D8'])), /Repeated edge/)
  assert.match(validate(cycled(['F2', 'D2'])), /Invalid edge/)
  assert.match(validate(cycled(['U9', 'D3'])), /Invalid corner/)
  assert.match(validate(cycled(['R1', 'F3'])), /Invalid corner/)
  assert.match(validate(cycled(['U6', 'R2'])), /edge orientation/)
  assert.match(validate(cycled(['U9', 'R1', 'F3'])), /corner orientation/)
  assert.match(validate(cycled(['R2', 'F2'])), /parity/)
  assert.equal(validate(cycled(['U6', 'R2'], ['F2', 'U8'])), null)
  assert.equal(validate(cycled(['U9', 'R1', 'F3'], ['U7', 'L3', 'F1'])), null)
})

test('unsupported moves and reflected poses cannot silently change state', () => {
  assert.throws(() => turn(SOLVED, 'M'), RangeError)
  assert.throws(() => turn(SOLVED, 'Rw'), RangeError)
  assert.throws(() => regrip(FACES, 'R'), RangeError)
  assert.throws(() => project(SOLVED, 'ULFDRB'), RangeError)
  assert.throws(() => project(''), RangeError)
})
