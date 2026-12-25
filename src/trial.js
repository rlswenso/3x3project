import { validate, POSES, turn, regrip } from './cube.js'

function assertCheckpoint(state, pose) {
  const issue = validate(state)
  if (issue || !POSES.includes(pose)) throw new Error(issue || 'Invalid orientation.')
}

// Replay is a reduction of the exported data, independent of the recognizer.
// A recovery jumps directly to the supplied checkpoint in either direction.
export function replay(record, index = record.events.length - 1) {
  let state = record.initialState,
    pose,
    gap = false,
    gaps = 0,
    finished = false,
    verified = false
  for (const event of record.events.slice(0, index + 1)) {
    switch (event.type) {
      case 'pose':
        pose = event.pose
        break
      case 'move':
        state = turn(state, event.move)
        break
      case 'gap':
        gap = true
        gaps++
        break
      case 'recovery':
        state = event.state
        pose = event.pose
        gap = false
        break
      case 'finish':
        finished = true
        verified = event.verified
        break
    }
  }
  const jump = record.events[index]?.type === 'recovery'
  return { state, pose, gap, gaps, jump, finished, verified, complete: finished && gaps === 0 }
}

export class Trial {
  constructor(state, pose, start = performance.now(), tracker = null, source = 'manual') {
    assertCheckpoint(state, pose)
    this.start = start
    this.displayedMs = 0
    this.record = {
      elapsedMs: null,
      initialState: state,
      events: [{ type: 'pose', pose, rotation: null, atMs: 0, source }],
    }
    this.reset(state, pose, tracker)
  }

  reset(state, pose, tracker = this.tracker) {
    this.state = state
    this.pose = pose
    this.gap = false
    this.tracker = tracker ?? { read: () => null }
    this.tracker.rebase?.(state, pose)
  }

  get running() {
    return this.record.elapsedMs === null
  }

  timestamp(now) {
    return Math.max(this.record.events.at(-1).atMs, Math.round(now - this.start))
  }

  elapsed(now = performance.now()) {
    this.displayedMs = Math.max(this.displayedMs, this.timestamp(now))
    return this.record.elapsedMs ?? this.displayedMs
  }

  append(event, now) {
    this.record.events.push({ ...event, atMs: this.timestamp(now) })
  }

  observe(observation, now) {
    if (!this.running || this.gap) return
    const event = this.tracker.read(observation, now)
    if (!event) return
    if (event.type === 'gap') return this.lose(event.reason, event.at)
    if (event.type === 'move') {
      this.reset(turn(this.state, event.move), this.pose)
    } else {
      event.pose ??= regrip(this.pose, event.rotation)
      this.reset(this.state, event.pose)
    }
    this.append(event, now)
  }

  lose(reason, now = performance.now()) {
    if (!this.running || this.gap) return
    this.append(
      { type: 'gap', reason, lastConfirmedIndex: this.record.events.length - 1 },
      this.tracker.motion?.since ?? this.tracker.missing ?? now,
    )
    this.tracker.motion = null
    this.gap = true
  }

  recover(state, pose, now = performance.now(), tracker = this.tracker, source = 'manual') {
    if (!this.running || !this.gap) throw new Error('Recovery needs an open gap.')
    assertCheckpoint(state, pose)
    this.reset(state, pose, tracker)
    this.append({ type: 'recovery', state, pose, source }, now)
  }

  finish(now = performance.now()) {
    if (!this.running) return
    if (this.tracker.motion || this.tracker.missing != null)
      this.lose('Finished during unconfirmed motion', now)
    this.record.elapsedMs = this.elapsed(now)
    this.record.events.push({
      type: 'finish',
      source: 'manual',
      verified: false,
      atMs: this.record.elapsedMs,
    })
  }
}
