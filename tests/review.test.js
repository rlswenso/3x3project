// The real review screen on a simulated page and video player. The player
// follows a trace of Chrome 159 (see finish-browser.mjs): it clamps a seek at
// once, and reports several seeks in a row with a single seeked event.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FACES, SOLVED } from '../src/cube.js'
import { readLog } from '../src/offline/record.js'

const drawing = new Proxy({}, { get: () => () => ({ addColorStop() {} }) })
class Element {
  children = []
  dataset = {}
  textContent = ''
  value = ''
  getContext() {
    return drawing
  }
  append(...nodes) {
    this.children.push(...nodes)
  }
  replaceChildren(...nodes) {
    this.children = nodes
  }
  querySelector() {
    return null
  }
  getBoundingClientRect() {
    return { top: 0 }
  }
  addEventListener() {}
  setAttribute() {}
  removeAttribute() {}
}
class Player extends Element {
  paused = true
  duration = NaN
  events = []
  at = 0
  load() {}
  pause() {
    this.paused = true
  }
  open({ end, duration = end }) {
    this.end = end
    this.duration = duration
    this.at = Math.min(this.at, end)
    this.onloadedmetadata()
    if (Number.isFinite(this.duration)) this.ondurationchange()
    this.settle()
  }
  get currentTime() {
    return this.at
  }
  set currentTime(value) {
    this.at = this.end ? Math.min(value, this.end) : value
    // Chrome finds the length of a recording on a seek far past its end.
    if (value === 1e9 && this.found) {
      this.duration = this.end
      this.ondurationchange()
    }
    this.pending = true
  }
  settle() {
    if (!this.pending) return
    this.pending = false
    this.ontimeupdate()
    this.onseeked()
    this.ontimeupdate()
  }
}

const elements = new Map([['clip', new Player()]])
const element = (id) => elements.get(id) ?? elements.set(id, new Element()).get(id)
globalThis.document = {
  getElementById: element,
  querySelector: (key) => element(key.slice(1)),
  createElement: () => new Element(),
}
globalThis.window = { matchMedia: () => ({ matches: true }), addEventListener() {} }
globalThis.requestAnimationFrame = () => 1
globalThis.cancelAnimationFrame = () => {}
const { releaseVideo, showClip, showReview, stepSolve } = await import('../src/ui/review.js')
const clip = element('clip')

// Lift at 100 ms, turns 300 and 600 ms later, last picture ends at 925 ms and
// the finish was pressed at 933 ms.
const FINISH = 3
function open({ firstPtsMs = 0, duration, found = false, secondAt = 600 } = {}) {
  const log = readLog({
    initialState: SOLVED,
    elapsedMs: 833,
    events: [
      { type: 'pose', pose: FACES, atMs: 0 },
      { type: 'move', move: 'R', atMs: 300 },
      { type: 'move', move: 'U', atMs: secondAt },
      { type: 'finish', atMs: 833, verified: false },
    ],
  })
  const s = {
    phase: 'review',
    blob: new Blob(['video']),
    media: { firstPtsMs, durationMs: 925 },
    initial: {},
    startMs: 100,
    log,
    cursor: FINISH,
  }
  showClip(s)
  showReview(s)
  clip.found = found
  clip.open({ end: (firstPtsMs + 925) / 1000, duration })
  return s
}
function step(delta) {
  stepSolve(delta)
  clip.settle()
}
// The person drags the player's own control.
function drag(ms) {
  clip.currentTime = ms / 1000
  clip.settle()
}
afterEach(() => {
  releaseVideo()
  Object.assign(clip, { end: undefined, duration: NaN, pending: false, at: 0 })
})

for (const firstPtsMs of [0, 1234])
  for (const [name, options] of [
    ['a finite duration', {}],
    ['an infinite duration until its end is found', { duration: Infinity, found: true }],
    ['an infinite duration throughout', { duration: Infinity }],
  ])
    test(`a finish past the last picture stays selected: ${name}, first picture at ${firstPtsMs} ms`, () => {
      const s = open({ ...options, firstPtsMs })
      // Chrome found the length of every traced clip. Without it the page has no moment to
      // seek to the finish on opening, so only stepping is checked.
      if (Number.isFinite(clip.duration)) assert.equal(s.cursor, FINISH, 'on opening')
      while (s.cursor > 0) step(-1)
      for (const index of [1, 2, FINISH]) {
        step(1)
        assert.equal(s.cursor, index)
      }
      step(-1)
      assert.equal(s.cursor, 2)
      step(1)
      assert.equal(s.cursor, FINISH, 'after stepping back and forward')
    })

for (const firstPtsMs of [0, 1234])
  test(`a seek by the person still moves the selection, first picture at ${firstPtsMs} ms`, () => {
    const s = open({ firstPtsMs })
    // After the page's own seek has settled, and before.
    drag(firstPtsMs + 450)
    assert.equal(s.cursor, 1)
    stepSolve(1)
    stepSolve(1)
    drag(firstPtsMs + 150)
    assert.equal(s.cursor, 0)
    // Back to where the page once put the player: this time the person did it.
    step(1)
    drag(firstPtsMs + 750)
    drag(firstPtsMs + 400)
    assert.equal(s.cursor, 1)
    // The page seeks last.
    clip.currentTime = (firstPtsMs + 150) / 1000
    stepSolve(1)
    stepSolve(1)
    clip.settle()
    assert.equal(s.cursor, FINISH)
  })

test('rapid steps end on the last event asked for', () => {
  const s = open()
  for (const delta of [-1, -1, 1, 1]) stepSolve(delta)
  clip.settle()
  assert.equal(s.cursor, FINISH)
  // The report of an earlier seek can arrive after a later step.
  clip.onseeked()
  assert.equal(s.cursor, FINISH)
  for (const delta of [-1, -1, 1]) stepSolve(delta)
  clip.settle()
  assert.equal(s.cursor, 2)
})

test('frame buttons move the selection from the place the page chose', () => {
  const s = open()
  step(-1)
  element('backFrame').onclick()
  clip.settle()
  assert.equal(s.cursor, 1)
  element('forwardFrame').onclick()
  clip.settle()
  assert.equal(s.cursor, 2)
})

test('a place reached by playing is judged again when the person returns to it', () => {
  const s = open()
  step(-1)
  step(-1)
  assert.equal(s.cursor, 1)
  clip.paused = false
  clip.onplay()
  clip.at = 0.75
  clip.ontimeupdate()
  assert.equal(s.cursor, 2)
  clip.pause()
  drag(400)
  assert.equal(s.cursor, 1)
})
