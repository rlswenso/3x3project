// The real review screen on a simulated page and video player. The player
// follows a trace of Chrome 159 (see finish-browser.mjs): once it
// knows the length it clamps a seek at once, and it reports several seeks in a
// row with a single seeked event. It leaves out `ended`, which Chrome sends when
// a seek starts and stops at the end: that selects the finish by itself and
// would hide a wrong selection.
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
  at = 0
  load() {}
  pause() {
    this.paused = true
  }
  open({ end, duration = end }) {
    this.end = end
    this.duration = duration
    this.clamp()
    this.ondurationchange()
    this.onloadedmetadata()
    this.settle()
  }
  clamp() {
    if (this.at > this.duration) this.at = this.duration
  }
  get seeking() {
    return !!this.pending
  }
  get currentTime() {
    return this.unread && !this.end ? 0 : this.at
  }
  set currentTime(value) {
    this.at = value
    this.clamp()
    this.pending = true
  }
  settle() {
    if (!this.pending) return
    if (this.at > this.end) {
      this.at = this.end
      if (this.found) {
        this.duration = this.end
        this.ondurationchange()
      }
    }
    this.pending = false
    this.ontimeupdate()
    this.onseeked()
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
function open({ firstPtsMs = 0, duration, found = false, unread = false } = {}) {
  const log = readLog({
    initialState: SOLVED,
    elapsedMs: 833,
    events: [
      { type: 'pose', pose: FACES, atMs: 0 },
      { type: 'move', move: 'R', atMs: 300 },
      { type: 'move', move: 'U', atMs: 600 },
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
  Object.assign(clip, { found, unread })
  showClip(s)
  showReview(s)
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

// Known limit, the same before this fix: a player that never finds the length
// of a recording does not clamp at once, and stepping to the finish ends on the
// last turn. Chrome found the length of every traced clip.
for (const firstPtsMs of [0, 1234])
  for (const [name, options] of [
    ['a finite duration', {}],
    ['no place given before the video loads', { unread: true }],
    ['an infinite duration until its end is found', { duration: Infinity, found: true }],
  ])
    test(`a finish past the last picture stays selected: ${name}, first picture at ${firstPtsMs} ms`, () => {
      const s = open({ ...options, firstPtsMs })
      assert.equal(s.cursor, FINISH, 'on opening')
      while (s.cursor > 0) step(-1)
      for (const [index, videoMs] of [
        [1, 400],
        [2, 700],
        [FINISH, 925],
        [2, 700],
        [FINISH, 925],
      ]) {
        step(index - s.cursor)
        assert.equal(s.cursor, index)
        assert.equal(clip.currentTime, (firstPtsMs + videoMs) / 1000)
      }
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
    // Just before the place where the page put the player: 40 ms while its seek
    // is under way, then 1 ms once it has settled.
    stepSolve(2)
    drag(firstPtsMs + 660)
    assert.equal(s.cursor, 1)
    step(2)
    drag(firstPtsMs + 924)
    assert.equal(s.cursor, 2)
    // The page seeks last.
    clip.currentTime = (firstPtsMs + 150) / 1000
    stepSolve(1)
    clip.settle()
    assert.equal(s.cursor, FINISH)
  })

test('rapid steps end on the last event asked for', () => {
  const s = open()
  for (const delta of [-1, -1, 1, 1]) stepSolve(delta)
  clip.settle()
  assert.equal(s.cursor, FINISH)
  for (const delta of [-1, -1, 1]) stepSolve(delta)
  clip.settle()
  assert.equal(s.cursor, 2)
})

// Seen in Chrome when a step comes between the end of a seek and its report.
test('the late report of an earlier seek does not undo a later step', () => {
  const s = open()
  for (const place of [0.925, 0.7]) {
    stepSolve(-1)
    stepSolve(1)
    clip.at = place
    clip.onseeked()
    assert.equal(s.cursor, FINISH)
    clip.at = 0.925
    clip.settle()
    assert.equal(s.cursor, FINISH)
  }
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
