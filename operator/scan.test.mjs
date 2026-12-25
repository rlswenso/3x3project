import assert from 'node:assert/strict'
import test from 'node:test'
import { reference, differences } from './scan.mjs'
import { SOLVED, turn } from '../src/cube.js'

test('literal observer strips agree with the 3D model throughout a mixed scramble', () => {
  let state = SOLVED
  const moves = []
  for (const move of "R F' D L U R2 F B' D U2 L' B2 R' D' U' F2 L2 D2 B".split(' ')) {
    state = turn(state, move)
    moves.push(move)
    assert.equal(reference(moves.join(' ')), state, move)
  }
  assert.throws(() => reference('R x U'))
})

test('scan comparison flags legal but different states, partial reports and wrong positions', () => {
  const expected = reference("R U R' U'")
  assert.deepEqual(differences(expected, expected.match(/.{9}/g).join(' ')), [])
  assert.ok(differences(expected, reference('R U')).length)
  assert.deepEqual(differences(SOLVED, 'B' + SOLVED.slice(1)), ['U1 expected U, read B'])
  assert.throws(() => differences(expected, expected.slice(1)))
})
