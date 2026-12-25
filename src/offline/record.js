import { POSES, regrip, validate } from '../cube.js'
import { replay } from '../trial.js'

const move = /^[URFDLB](?:2|')?$/
const rotation = /^[xyz](?:2|')?$/
const validTime = (ms) => Number.isSafeInteger(ms) && ms >= 0

// Rebuild the event list from known fields so a loaded JSON file cannot
// smuggle arbitrary data (including media) into a later export.
export function readLog({ initialState, elapsedMs, events }) {
  if (typeof initialState !== 'string' || validate(initialState)) throw Error('Invalid starting state.')
  if (!validTime(elapsedMs) || !Array.isArray(events) || events.length < 2 || events.length > 5000)
    throw Error('Invalid duration or event count.')
  const list = []
  let gap = false,
    pose
  for (const [index, event] of events.entries()) {
    const { type, atMs, source } = event
    const first = index === 0,
      last = index === events.length - 1
    const invalid = () => {
      throw Error('Invalid event ' + (index + 1) + '.')
    }
    if (!validTime(atMs) || atMs > elapsedMs || atMs < (list.at(-1)?.atMs ?? 0)) invalid()
    if (first && (type !== 'pose' || atMs !== 0)) invalid()
    if (last && type !== 'finish') invalid()
    const e = { type, atMs }
    if (
      source &&
      ['manual', 'scan', 'automatic', 'camera', 'unknown', 'import', 'offline'].includes(source)
    )
      e.source = source
    switch (type) {
      case 'pose':
        if (gap || !POSES.includes(event.pose)) invalid()
        if (first) {
          if (event.rotation != null) invalid()
          if (['manual', 'automatic', 'import'].includes(event.timing)) e.timing = event.timing
        } else if (
          event.rotation !== 'view' &&
          (!rotation.test(event.rotation) || regrip(pose, event.rotation) !== event.pose)
        )
          invalid()
        e.rotation = event.rotation ?? null
        pose = e.pose = event.pose
        break
      case 'move':
        if (gap || typeof event.move !== 'string' || !move.test(event.move)) invalid()
        e.move = event.move
        break
      case 'gap':
        if (gap || event.lastConfirmedIndex !== index - 1 || typeof event.reason !== 'string') invalid()
        e.reason = event.reason.slice(0, 300)
        e.lastConfirmedIndex = index - 1
        gap = true
        break
      case 'recovery':
        if (!gap || !POSES.includes(event.pose) || typeof event.state !== 'string' || validate(event.state))
          invalid()
        e.state = event.state
        pose = e.pose = event.pose
        gap = false
        break
      case 'finish':
        if (!last || atMs !== elapsedMs || typeof event.verified !== 'boolean') invalid()
        e.verified = event.verified
        break
      default:
        invalid()
    }
    list.push(e)
  }
  return { initialState, elapsedMs, events: list }
}

export function draftLog(initial, elapsedMs, source, reason) {
  return {
    initialState: initial.state,
    elapsedMs,
    events: [
      { type: 'pose', pose: initial.pose, rotation: null, source: initial.source, atMs: 0 },
      { type: 'gap', atMs: 0, lastConfirmedIndex: 0, reason },
      { type: 'finish', source, atMs: elapsedMs, verified: false },
    ],
  }
}

function token(e) {
  if (e.type === 'gap') return '?'
  if (e.type === 'recovery') return e.pose + ' ' + e.state
  if (e.type === 'pose') return e.rotation === 'view' ? e.pose : e.rotation
  return e.move
}

export function notation(log) {
  return log.events
    .slice(1, -1)
    .map((e) => e.atMs + ' ' + token(e))
    .join('\n')
}

// Only the identical prefix can still claim the original camera evidence.
// Changes earlier in the route can invalidate all later state comparisons.
export function correct(log, text) {
  const events = [log.events[0]]
  let pose = events[0].pose,
    revised = false
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue
    const line = raw.trim().replace(/[’′]/g, "'").replace(/\s+/g, ' ')
    const [time, name, state, extra] = line.split(' ')
    const atMs = Number(time)
    const index = events.length
    const fail = () => {
      throw Error('Check line ' + index + ' and its time in milliseconds.')
    }
    if (
      !/^\d+$/.test(time) ||
      !validTime(atMs) ||
      atMs < events.at(-1).atMs ||
      atMs > log.elapsedMs ||
      extra
    )
      fail()
    const original = log.events[index]
    if (
      !revised &&
      original &&
      original.type !== 'finish' &&
      original.atMs === atMs &&
      line === time + ' ' + token(original)
    ) {
      events.push(original)
      pose = original.pose ?? pose
      continue
    }
    revised = true
    const event = { source: 'manual', atMs }
    if (state) {
      if (!POSES.includes(name) || validate(state)) fail()
      events.push({ ...event, type: 'recovery', pose: name, state })
      pose = name
    } else if (move.test(name)) events.push({ ...event, type: 'move', move: name })
    else if (rotation.test(name) || POSES.includes(name)) {
      pose = POSES.includes(name) ? name : regrip(pose, name)
      events.push({ ...event, type: 'pose', pose, rotation: name === pose ? 'view' : name })
    } else if (name === '?')
      events.push({
        ...event,
        type: 'gap',
        reason: 'Unresolved during review',
        lastConfirmedIndex: index - 1,
      })
    else fail()
  }
  events.push({ ...log.events.at(-1), verified: false })
  return readLog({ ...log, events })
}

export function turnSummary(log) {
  const moves = log.events.filter((e) => e.type === 'move')
  const manual = moves.filter((e) => e.source === 'manual').length
  const rate =
    replay(log).complete && log.elapsedMs > 0
      ? ((moves.length * 1000) / log.elapsedMs).toFixed(2) + ' HTM/s'
      : 'Rate unavailable'
  return [moves.map((e) => e.move).join(' '), manual ? manual + ' manual' : '', rate]
    .filter(Boolean)
    .join(' · ')
}
