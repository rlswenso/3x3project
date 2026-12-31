// Where the real page offers "Save diagnostics", on the elements of index.html.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { FACES, SOLVED } from '../src/cube.js'
import { draftLog } from '../src/offline/record.js'

const drawing = new Proxy({}, { get: () => () => ({ addColorStop() {} }) })
class Element {
  children = []
  dataset = {}
  textContent = ''
  hidden = false
  getContext() {
    return drawing
  }
  append(...nodes) {
    for (const node of nodes) if (node instanceof Element) node.parent = this
    this.children.push(...nodes)
  }
  replaceChildren(...nodes) {
    this.children = []
    this.append(...nodes)
  }
  after(node) {
    moves++
    node.parent.children = node.parent.children.filter((child) => child !== node)
    node.parent = this.parent
    this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node)
  }
  get nextElementSibling() {
    return this.parent.children[this.parent.children.indexOf(this) + 1] ?? null
  }
  querySelector() {
    return null
  }
  getBoundingClientRect() {
    return { top: 0 }
  }
  pause() {}
  addEventListener() {}
  setAttribute() {}
}

let moves = 0
const ids = new Map()
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8')
let at = new Element()
let main
for (const [, close, tag, attributes] of html.matchAll(/<(\/?)([a-z]\w*)([^>]*)>/g)) {
  if (close) {
    at = at.parent
    continue
  }
  const node = new Element()
  node.hidden = /\shidden(\s|$)/.test(attributes)
  node.id = attributes.match(/\sid="(\w+)"/)?.[1]
  if (node.id) ids.set(node.id, node)
  if (tag === 'main') main = node
  at.append(node)
  if (!/^(meta|link|input)$/.test(tag)) at = node
}
globalThis.document = {
  getElementById: (id) => ids.get(id) ?? null,
  querySelector: (key) => (key === 'main' ? main : ids.get(key.slice(1))),
  createElement: () => new Element(),
}
globalThis.window = { matchMedia: () => ({ matches: true }), addEventListener() {} }
const { solvePanel } = await import('../src/ui/solve.js')

const button = ids.get('saveDiagnostics')
function place() {
  if (button.hidden) return 'not offered'
  for (let el = button.parent; el; el = el.parent) if (el.hidden) return 'out of reach'
  if (ids.get('saveVideo').nextElementSibling === button) return 'after Save video'
  return ids.get('timingMetrics').nextElementSibling === button ? 'in Diagnostics' : 'elsewhere'
}

const camera = { status: 'live', video: { srcObject: null } }
const initial = { state: SOLVED, pose: FACES, source: 'scan' }
const draw = () => panel.draw()
const panel = solvePanel(camera, () => initial, draw)
const live = { handStats: { delegate: 'CPU', replaced: 0, expired: 0, late: 0 } }
const blob = new Blob(['video'], { type: 'video/webm' })
const media = { codec: 'vp8', width: 640, height: 360, durationMs: 2000, firstPtsMs: 0 }
const timed = { startMs: 400, endMs: 1900, elapsed: 1500, source: 'automatic' }
const own = { ...live, ...timed, blob, media }
const opened = { ...timed, blob, media, imported: true }
const log = () => ({ log: draftLog(initial, 1500, 'automatic', 'Unclear'), cursor: 0 })

test('the page itself puts "Save diagnostics" directly after "Save video" in the review row', () => {
  assert.equal(ids.get('saveVideo').nextElementSibling.id, 'saveDiagnostics')
  assert.equal(button.parent.id, 'reviewActions')
})

test('"Save diagnostics" follows "Save video" and stays in Diagnostics while there is no review row', () => {
  for (const [name, phase, fields, expected] of [
    ['preparing', 'prepare', live, 'in Diagnostics'],
    ['recording the lead-in', 'record', live, 'in Diagnostics'],
    ['Ready', 'ready', live, 'in Diagnostics'],
    ['timing', 'running', live, 'in Diagnostics'],
    ['finalizing', 'stopping', { ...live, ...timed }, 'not offered'],
    ['analysis, details not read yet', 'analysis', { ...own, media: null }, 'not offered'],
    ['analysis', 'analysis', own, 'after Save video'],
    ['review', 'review', { ...own, ...log() }, 'after Save video'],
    ['adjusting the time', 'trim', { ...own, ...log() }, 'after Save video'],
    ['review after Remove video', 'review', { ...own, ...log(), blob: null }, 'after Save video'],
    ['review of an unreadable video', 'review', { ...own, ...log(), media: null }, 'not offered'],
    ['review without a recording', 'review', { ...live, ...timed, ...log() }, 'after Save video'],
    ['a missed lift, not marked yet', 'trim', { ...live, blob, media }, 'not offered'],
    ['interrupted before lift', 'failed', live, 'in Diagnostics'],
    ['imported video, not marked yet', 'trim', { blob, media, imported: true }, 'not offered'],
    ['imported video, analysis', 'analysis', opened, 'in Diagnostics'],
    ['imported video, review', 'review', { ...opened, ...log() }, 'after Save video'],
    ['imported video, adjusting the time', 'trim', { ...opened, ...log() }, 'in Diagnostics'],
    ['a saved log', 'review', log(), 'not offered'],
  ]) {
    ids.get('prepare').onclick()
    Object.assign(panel.current, fields)
    panel.current.update(phase)
    assert.equal(place(), expected, name)
    // Progress redraws the page many times. Moving the button again would drop its focus.
    const before = moves
    draw()
    assert.equal(moves, before, name)
  }
})
