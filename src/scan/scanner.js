import { ScanModel } from './model.js'
import { ScanDiagnostics } from './diagnostics.js'
import { Lighting, isWarm } from '../vision/lighting.js'
import { FACES, validate } from '../cube.js'
import { names as labels, checkPalette, classifier, distance, feature, neutral } from '../vision/colors.js'

import { orientations, suspectSticker, neighbors, seams, sharedEdge, assemble } from './assembly.js'
import { align, accumulate, combineVisits, dwellMs } from './readings.js'
import { confirmWhites, obscuresWhites } from './white.js'

const faces = [...FACES]
const names = Object.fromEntries(faces.map((key, i) => [key, labels[i].toLowerCase()]))

// Center names establish the conventional color frame. Leave a dead band
// between red/orange and orange/yellow rather than silently swapping centers.
function center(sample) {
  const { hi, sat, hue } = sample
  if (hi < 55) return '?'
  if (neutral(sample)) return 'U'
  if (sat < 0.35) return '?'
  if (hue > 332 || hue < 12) return 'R'
  if (hue > 15 && hue < 42) return 'L'
  if (hue > 45 && hue < 78) return 'D'
  if (hue > 83 && hue < 176) return 'F'
  if (hue > 184 && hue < 266) return 'B'
  return '?'
}

export function classifyCenter(rgb) {
  if (!rgb || rgb.length !== 3 || !rgb.every(Number.isFinite)) return -1
  return FACES.indexOf(center(feature(rgb)))
}

function hint(rgb) {
  const { hi, hue, sat } = feature(rgb)
  if (hi < 55) return 'The center is too dark. Use even, indirect light.'
  if (sat < 0.35) return 'White or yellow? Tilt away from glare to separate them.'
  if (hue >= 40 && hue <= 46) return 'Orange or yellow? Turn this face away from direct light.'
  if (hue >= 5 && hue <= 22) return 'Red or orange? Move out of colored light and show the center again.'
  if (hue >= 165 && hue <= 195) return 'Blue or green? Show this face more directly in neutral light.'
  return 'Center color unclear. Try a different angle.'
}

function observeFaces(detections, scanner) {
  const seen = []
  for (const { rgb, points, observed, partial, glare, turn, neighbors } of detections) {
    if (rgb?.length !== 9 || rgb.some((c) => !c || c.length !== 3 || !c.every(Number.isFinite))) continue
    // The detector fits a grid even under a finger. Predicted locations are
    // useful for finding a seam but the pixels there are not sticker evidence.
    if (partial && !observed) continue
    if (glare?.some(Boolean))
      scanner.feedback = 'Glare on a sticker. Tilt the cube slightly away from the light.'
    if (observed && !observed[4]) {
      scanner.feedback ||= 'Keep the center clear of your fingers.'
      continue
    }
    const key = FACES[scanner.identify(rgb[4])]
    if (!key) {
      scanner.feedback ||= hint(rgb[4])
      continue
    }

    const measured = rgb.map((c, i) => {
      if ((observed && !observed[i]) || glare?.[i]) return null
      const sample = feature(c)
      if (sample.hi >= 45 && (sample.sat > 0.35 || neutral(sample, scanner.light.white))) return c
      scanner.stats.ambiguous++
      return null
    })
    const count = measured.filter(Boolean).length
    if (count < 9 && !scanner.captures[key])
      scanner.feedback ||=
        'Uncover the ' +
        names[key] +
        ' side. ' +
        (9 - count) +
        (count === 8 ? ' sticker needs' : ' stickers need') +
        ' a clearer view.'
    if (!measured[4] || count < 6) continue
    if (
      count === 6 &&
      [
        [0, 1, 2],
        [3, 4, 5],
        [6, 7, 8],
        [0, 3, 6],
        [1, 4, 7],
        [2, 5, 8],
      ].some((ids) => ids.every((i) => !measured[i]))
    )
      continue
    seen.push({
      key,
      rgb: measured,
      points,
      seams: neighbors ? [] : seams(points),
      links: neighbors ?? [],
      turns: new Set(neighbors ? [turn] : []),
    })
  }
  const unique = seen.filter((a) => !seen.some((b) => a !== b && a.key === b.key))
  function orient(a, b, side) {
    const target = neighbors[a.key].indexOf(b.key)
    a.turns.add((target - side + 4) % 4)
    a.links.push(b.key)
  }
  for (const [i, a] of unique.entries()) {
    for (const b of unique.slice(i + 1)) {
      if (!neighbors[a.key].includes(b.key)) continue
      const edge = sharedEdge(a, b)
      if (!edge) continue
      orient(a, b, edge.left)
      orient(b, a, edge.right)
    }
  }
  const oriented = unique.filter((item) => item.turns.size <= 1)
  scanner.stats.orientation += unique.length - oriented.length
  return oriented
}

export class Scanner {
  constructor() {
    this.model = new ScanModel()
    this.stats = new ScanDiagnostics()
    this.references = new Map()
    this.light = new Lighting()
    this.faces = {}
    this.partial = {}
    this.feedback = ''
    this.repair = ''
    this.suspect = null
    this.captures = {}
    this.visits = {}
    this.streaks = {}
    this.result = null
    this.startedAt = null
    this.message = 'Show a face clearly, then rotate the whole cube. Keep the layers fixed.'
  }

  // Optional, scan-local references correct a camera-dependent hue offset
  // when identifying the centers. They cannot supply a missing facelet.
  identify(rgb) {
    const sample = feature(rgb)
    for (const [i, ref] of this.references) {
      if (distance(sample, ref) < 6) return i
    }
    if (sample.sat < 0.35) return neutral(sample, this.light.white) ? 0 : -1
    if (
      sample.hue >= 40 &&
      sample.hue <= 46 &&
      sample.sat > 0.5 &&
      this.light.white?.rg > 0.045 &&
      sample.hue - this.light.orange > 13
    )
      return 3
    if (this.light.pair && isWarm(sample)) return [1, 4][this.light.pair(sample)] ?? -1
    const cool = this.light.coolIndex(sample)
    return cool >= 0 ? cool : FACES.indexOf(center(sample))
  }

  learn(rgb, index) {
    const sample = feature(rgb)
    const { hi, hue, sat } = sample
    const credible = [
      neutral(sample),
      hue >= 306 || hue <= 25,
      hue >= 72 && hue <= 196,
      hue >= 32 && hue <= 86,
      hue >= 5 && hue <= 55,
      hue >= 160 && hue <= 292,
    ]
    if (!credible[index] || hi < 55 || (index !== 0 && sat < 0.35) || Math.min(...rgb) >= 249)
      return 'The camera cannot separate that color here. Tilt away from reflections and try again.'
    for (const [i, ref] of this.references) {
      if (i !== index && distance(sample, ref) < 13)
        return (
          'Too close to the ' + names[FACES[i]] + ' reference. Try a different angle or restart the scan.'
        )
    }
    const previous = this.identify(rgb)
    this.references.set(index, sample)
    this.stats.corrections++
    if (previous >= 0 && previous !== index) this.rescan(FACES[previous], false)
    this.rescan(FACES[index], false)
    this.message = 'Using your ' + names[FACES[index]] + ' reference. Show that face again.'
    return null
  }

  rescan(key, countRetry = true) {
    if (!faces.includes(key)) throw new RangeError('Unknown face')
    if (countRetry) this.stats.retries++
    this.result = null
    this.scanMs = this.validationMs = undefined
    this.model.reset()
    delete this.captures[key]
    delete this.visits[key]
    this.partial = {}
    this.feedback = ''
    this.streaks = {}
    for (const data of Object.values(this.captures)) data.links = data.links.filter((k) => k !== key)
    this.resolve()
  }

  calibrate(detections) {
    const samples = []
    for (const face of detections) {
      if (face.rgb?.length !== 9 || (face.partial && !face.observed)) continue
      for (const [i, rgb] of face.rgb.entries()) {
        if (rgb?.length === 3 && face.observed?.[i] !== false && !face.glare?.[i])
          samples.push(feature(rgb))
      }
    }
    if (!this.light.observe(samples)) return
    // A late view can separate two centers initially given the same
    // name. Relabel the earlier raw reading and discard stale adjacency.
    for (const key of ['R', 'L']) {
      const data = this.captures[key]
      if (!data) continue
      const identified = FACES[this.identify(data.rgb[4])]
      if (!identified || identified === key || this.captures[identified]) continue
      delete this.captures[key]
      this.captures[identified] = { ...data, links: [] }
      for (const c of Object.values(this.captures)) c.links = c.links.filter((id) => id !== key)
      this.streaks = {}
      this.visits = {}
      this.resolve()
    }
  }

  read(detections, now, data) {
    if (this.result) return this.result
    this.startedAt ??= now
    this.partial = {}
    this.feedback = ''
    let changed = false
    for (const key of Object.keys(this.streaks)) {
      if (now - this.streaks[key].last > 200) delete this.streaks[key]
    }
    this.calibrate(detections)
    const readings = this.model.observe(detections, (rgb) => this.identify(rgb), now, data)
    this.stats.observe(detections, this)
    if (!readings.length && detections.length) {
      if (detections.some((f) => f.glare?.some(Boolean)))
        this.feedback = 'Glare on a sticker. Tilt the cube slightly away from the light.'
      else if (this.model.rejected)
        this.feedback = 'Show the adjacent center or tilt this side toward the camera.'
      else if (detections[0].observed?.[4] === false)
        this.feedback = 'Keep the center clear of your fingers.'
      else if (detections[0].rgb?.[4]?.length === 3) this.feedback = hint(detections[0].rgb[4])
    }
    for (const [key, saved] of Object.entries(this.visits))
      this.partial[key] = saved.map((c) => (c ? (FACES[this.identify(c)] ?? '?') : '?')).join('')
    for (const reading of observeFaces(readings, this)) {
      const key = reading.key
      const old = this.streaks[key]
      const streak = accumulate(old, reading, now)
      this.streaks[key] = streak
      const { links } = streak
      const stable = streak.count >= 4 && now - streak.first >= dwellMs
      const earlier = this.visits[key]
      const rgb = stable ? combineVisits(earlier, streak.rgb) : streak.rgb
      if (stable || !earlier)
        this.partial[key] = rgb.map((c) => (c ? (FACES[this.identify(c)] ?? '?') : '?')).join('')
      if (!stable) {
        this.stats.waiting++
        continue
      }
      if (rgb.includes(null)) {
        this.stats.partial++
        if (
          !this.captures[key] &&
          rgb[4] &&
          rgb.filter(Boolean).length >= 5 &&
          (!earlier || rgb.filter(Boolean).length >= earlier.filter(Boolean).length)
        )
          this.visits[key] = rgb
        continue
      }
      delete this.visits[key]
      const prior = this.captures[key]
      if (prior) {
        if (streak.rows[0].at <= prior.at) continue
        const match = align(rgb, prior.rgb)
        // Do not erase an established orientation if the new observation
        // loses sight of the neighboring face. Replace stale readings when
        // a fresh, independently stable view disagrees.
        if (
          match &&
          !match.conflicts &&
          !(links.length && !prior.links.length) &&
          !this.faces[key].includes('?') &&
          (!this.invalid || (key === 'U' && obscuresWhites(this.captures, rgb[4])))
        )
          continue
      }
      this.captures[key] = { rgb, links, at: now }
      changed = true
    }
    if (changed) {
      const start = performance.now()
      this.resolve()
      if (this.result) {
        this.validationMs = performance.now() - start
        this.scanMs = now - this.startedAt + this.validationMs
      }
    }
    if (this.repair) this.feedback = this.repair
    return this.result
  }

  resolve() {
    this.repair = ''
    this.suspect = null
    this.invalid = false
    const missing = faces.filter((key) => !this.captures[key])
    // Reinterpret every side using the same classifier as live tracking
    // once the six actual centers under this lighting have been measured.
    const colors = missing.length ? null : faces.map((key) => this.captures[key].rgb[4])
    const classify = colors && classifier(colors)
    this.faces = {}
    for (const [key, { rgb }] of Object.entries(this.captures)) {
      this.faces[key] = rgb.map((c) => FACES[classify ? classify(c) : this.identify(c)] ?? '?').join('')
    }
    if (missing.length) {
      this.message =
        'Still needed — ' + missing.map((key) => names[key]).join(', ') + '. Keep the layers fixed.'
      return
    }
    this.invalid = true
    const issue = checkPalette(colors)
    if (issue) {
      this.stats.ambiguous++
      this.message = issue
      return
    }
    this.faces = confirmWhites(this.faces, this.captures, colors)
    const unclear = faces.find((key) => this.faces[key].includes('?'))
    if (unclear) {
      this.stats.ambiguous++
      const id = this.faces[unclear].indexOf('?')
      this.suspect = { key: unclear, index: id }
      this.repair = 'Show ' + names[unclear] + ' again. Check sticker ' + (id + 1) + ' in its thumbnail.'
      this.message =
        'Show ' +
        unclear +
        ' again. Check sticker ' +
        (this.faces[unclear].indexOf('?') + 1) +
        ' for glare.'
      return
    }
    const combined = faces.map((key) => this.faces[key]).join('')
    const wrong = faces.filter((color) => combined.split(color).length !== 10)
    if (wrong.length) {
      this.stats.invalid++
      const extra = wrong.find((c) => combined.split(c).length === 11)
      if (extra && wrong.length === 2) {
        this.suspect = suspectSticker(
          this.faces,
          this.captures,
          extra,
          wrong.find((c) => c !== extra),
        )
        if (this.suspect)
          this.repair = 'Show the ' + names[this.suspect.key] + ' side again. Check the marked sticker.'
      }
      this.message =
        'Recheck ' +
        wrong.map((k) => names[k] + ' (' + (combined.split(k).length - 1) + ')').join(' and ') +
        '. Each color needs nine readings.'
      return
    }
    const options = orientations(this.faces, this.captures)
    const matches = assemble(options)
    if (matches.length !== 1) {
      const free = faces.filter((_, i) => options[i].length > 1)
      if (free.length) this.stats.orientation++
      else this.stats.invalid++
      this.message = free.length
        ? 'Show ' + free.join(', ') + ' beside a neighboring face to verify orientation.'
        : validate(combined) || 'Check the facelets and try again.'
      return
    }
    const state = matches[0]
    for (const [i, key] of faces.entries()) this.faces[key] = state.slice(i * 9, i * 9 + 9)
    this.message = 'All six faces passed. Check the model against the physical cube.'
    this.invalid = false
    this.feedback = ''
    // Calibration must survive later practice, retries and palette edits.
    const palette = Object.freeze(colors.map((rgb) => Object.freeze([...rgb])))
    this.result = Object.freeze({ state, colors: palette })
  }
}
