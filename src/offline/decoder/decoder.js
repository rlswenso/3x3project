// Whole-recording decoder. It learns this cube's colors and seams while the
// scanned cube is still resting, then follows every legal explanation.
import { nearbyCamera } from './resting.js'
import { Appearance, quantize } from './appearance.js'
import { SeamModel, grooves } from './seams.js'
import { observeCube, obscured, restSample } from './recovery.js'
import { Search } from './search.js'
import { PROBES, probes, visibleStickers } from './project.js'
import { stickers } from '../../geometry.js'
import { apart } from './camera.js'
import { closestPose, pixel } from '../../tracking/pose.js'

const RETRY_MS = 80
const place = new Map(stickers.map((s, i) => [s, i]))

const around = ({ x, y, s }, reach = 5) => [x - s * reach, y - s * reach, x + s * reach, y + s * reach]

export class Decoder {
  constructor({ initialState, colors, options }) {
    this.initialState = initialState
    this.colors = colors
    this.options = options
    this.settings = { adapt: true, lag: 40, every: 15, fade: 0.97, ...options }
    this.past = []
    this.revised = 0
    this.appearance = new Appearance(colors)
    this.seams = new SeamModel()
    this.places = []
    this.views = 0
  }

  /** Learn from one picture of the resting cube whose camera is verified. */
  learn(frame, camera) {
    this.camera = camera
    const known = this.places.find((p) => {
      const { angle, shift } = apart(camera, p.camera)
      return angle < 12 && shift < 1
    })
    this.views++
    if (known) Object.assign(known, { camera, count: known.count + 1, last: this.views })
    else this.places.push({ camera, count: 1, last: this.views })
    this.map = grooves(frame, around(camera), camera.s * 0.3, this.map)
    this.seams.observe(this.map, camera)
    this.appearance.observe(frame, { x: camera.x, y: camera.y, radius: camera.s * 2.7 })
  }

  begin(atMs) {
    if (!this.camera) throw new Error('The resting cube was never located')
    // The cube can be moved before the lift or after set-down. Start where it
    // rested closest to the solve and offer the other places as alternatives.
    // A place matched only a few times is a stray, not a resting cube.
    const most = Math.max(...this.places.map((p) => p.count))
    this.places = this.places.filter((p) => p.count >= most / 3).sort((a, b) => b.last - a.last)
    this.camera = this.places[0].camera
    this.elsewhere = this.places.slice(1, 6).map((p) => p.camera)
    this.appearance.build()
    this.seams.build()
    this.search = new Search(this.initialState, this.camera, atMs, this.options)
  }

  /** What was learned about this cube, for a later search of the same clip. */
  get learned() {
    const { background, count, seen, weights } = this.appearance
    const { on, off } = this.seams
    return { appearance: { background, count, seen, weights }, seams: { on, off } }
  }

  /** Resume in the middle of a solve instead of at a resting cube. */
  resume({ appearance, seams }, camera, atMs) {
    Object.assign(this.appearance, appearance)
    Object.assign(this.seams, seams)
    this.places = [{ camera, count: 1, last: 1 }]
    this.camera = camera
    this.begin(atMs)
  }

  // Revisit a picture once later pictures agree on what it showed. Learning
  // from the current leader directly would let one mistake teach the next.
  revise() {
    const { search, past } = this
    const { lag, every, fade } = this.settings
    const old = past.length > lag ? past.shift() : null
    if (!old) return
    const path = search.path(search.frames.at(-1).leaders[0].node)
    const { atMs, leader, camera } = search.along(path, old.index).next().value ?? {}
    if (atMs === search.frames[old.index].atMs && !leader.slot) {
      const state = search.states[leader.id].cells
      const clear = []
      for (const sticker of visibleStickers(camera)) {
        const i = place.get(sticker)
        let own = 0
        for (const v of probes[i]) {
          const [x, y] = pixel(camera, v)
          const at = (Math.floor(y) - old.y) * old.w + Math.floor(x) - old.x
          if (x < old.x || x >= old.x + old.w || at < 0 || at >= old.cells.length) continue
          own += this.appearance.credit(old.cells[at], state[i])
        }
        if (own > 0.7 * PROBES) clear.push(sticker)
      }
      this.appearance.surround(old, camera)
      if (clear.length > 5) this.seams.observe(old.map, camera, clear, old)
    }
    if (++this.revised % every) return
    this.appearance.fade(fade)
    this.appearance.build()
    this.seams.build()
  }

  remember(box) {
    const { cells, map } = this
    const { w, h } = this.camera
    const x = Math.max(0, Math.floor(box[0]))
    const y = Math.max(0, Math.floor(box[1]))
    const x1 = Math.min(w, Math.ceil(box[2]))
    const y1 = Math.min(h, Math.ceil(box[3]))
    const old = { x, y, w: x1 - x, index: this.search.frames.length - 1 }
    if (x1 - x < 8 || y1 - y < 8) return
    old.cells = new Uint16Array(old.w * (y1 - y))
    old.map = new Uint8Array(old.cells.length)
    for (let r = y; r < y1; r++) {
      old.cells.set(cells.subarray(r * w + x, r * w + x1), (r - y) * old.w)
      old.map.set(map.subarray(r * w + x, r * w + x1), (r - y) * old.w)
    }
    this.past.push(old)
  }

  step(frame, atMs) {
    let others = this.search.frames.length < 5 ? this.elsewhere : []
    // Read the pixels around every place that is still a candidate.
    const boxes = [this.search.cameras[0].camera, ...others].map((c) => around(c))
    const box = [0, 1, 2, 3].map((i) => Math[i < 2 ? 'min' : 'max'](...boxes.map((b) => b[i])))
    this.map = grooves(frame, box, this.camera.s * 0.3, this.map)
    const previous = this.search.frames.at(-1)
    if (previous) {
      const last = previous.cameras[previous.leaders[0].camera].camera
      if (obscured(last, this.map, this.search.heldUntil != null)) {
        // Bound the cost during long covers. Keep the last beam and the
        // real time gap until fresh grids and grooves support a new view.
        let found
        if (this.search.heldUntil != null && atMs >= this.retryAt) {
          this.retryAt = atMs + RETRY_MS
          found = nearbyCamera(frame, box, this.colors)
        }
        if (!found || obscured(found, this.map, true)) {
          this.search.heldUntil = atMs
          return
        }
        others = [found, ...others]
      }
    }
    this.retryAt = -Infinity
    this.cells = quantize(frame, box, this.cells)
    const view = {
      cells: this.cells,
      table: this.appearance.table,
      grooves: this.map,
      seams: this.seams.table,
    }
    this.search.step(view, atMs, others)
    const current = this.search.frames.at(-1)
    const leader = current.leaders[0]
    const camera = current.cameras[leader.camera].camera
    const state = this.search.states[leader.id]
    const observed = []
    const { seen, checkpoint } = observeCube(camera, state, view, box, observed)
    current.seen = seen
    current.checkpoint = leader.slot ? null : checkpoint
    // Pruning can replace or remove the frame's leader later. Keep the
    // pose from the very observation that distinguished this checkpoint.
    if (current.checkpoint) {
      current.restPose = closestPose(camera)
      current.sample = restSample(state, observed, this.search)
    }
    if (!this.settings.adapt) return
    this.remember(box)
    this.revise()
  }
}
