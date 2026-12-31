import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { solveClip } from '../tests/fixtures/solve-clip.js'
import { defaults } from '../src/offline/decoder/search.js'
import { cases, settings, weakCases } from './cases.mjs'
import { score } from './score.mjs'
import { decode } from './search.mjs'

export function measure(
  id,
  variant,
  options,
  detailed = false,
  { spec = cases[id] ?? weakCases[id], observe } = {},
) {
  const { maxFrames = 450, minutes = 10 } = spec
  const started = performance.now()
  function check() {
    if (performance.now() - started > minutes * 60 * 1000)
      throw Error('Exceeded ' + minutes + ' minutes for one variant')
  }
  const clip = solveClip(spec)
  const { width, height, initialState, colors, endMs, times } = clip
  if (times.length > maxFrames) throw Error('Clip exceeds frame budget')
  console.error(spec.kind, spec.seed, variant, 'rendering', times.length, 'frames')
  const hash = createHash('sha256').update(
    JSON.stringify({ width, height, initialState, colors, endMs, times }),
  )
  const frames = times.map((pts, index) => {
    check()
    const data = clip.render(index)
    hash.update(data)
    return { pts, index, data, width, height }
  })
  const digest = hash.digest('hex')
  const renderMs = Math.round(performance.now() - started)
  console.error('rendered', renderMs, 'ms')
  const { log, directions, suggested, estimates } = decode(
    { frames, initialState, colors, endMs },
    options,
    check,
    detailed,
  )
  const wallMs = Math.round(performance.now() - started)
  const peakKiB = process.resourceUsage().maxRSS
  observe?.({ log, clip, estimates })
  return {
    id,
    options,
    digest,
    renderMs,
    wallMs,
    peakKiB,
    directions,
    suggested,
    log,
    score: score(log, clip),
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [id, variant] = process.argv.slice(2)
  const known = /^\d+$/.test(id) ? cases[id] : Object.hasOwn(weakCases, id)
  if (!known || !['on', 'off'].includes(variant))
    throw Error('Expected case 0..23 or ' + Object.keys(weakCases).join(', ') + ' and on|off')
  const options = { ...defaults, ...settings, glide: variant === 'on' }
  console.log(JSON.stringify(measure(id, variant, options)))
}
