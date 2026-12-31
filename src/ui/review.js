import { $, text } from './dom.js'
import { describe, logEvents } from './log.js'
import { drawCube } from '../view/model.js'
import { drawTimeline, timeText } from './display.js'
import { replay } from '../trial.js'
import { correct, notation, turnSummary } from '../offline/record.js'
import { manualEntry } from './manual.js'
import { clearSuggestions, prepareSuggestions } from './suggestions.js'

const clip = $('clip')
let url, active, previous, timer, landed, draft
const offset = () => active?.media?.firstPtsMs ?? 0
const playhead = () => Math.max(0, Math.round(clip.currentTime * 1000 - offset()))
function seek(atMs) {
  clip.pause()
  clip.currentTime = Math.max(0, atMs + offset()) / 1000
  // Chrome stops at the end of the video when asked for a finish just past
  // it. Remember where the player went, not where it was sent.
  landed = clip.currentTime
}

function stopPlayback() {
  if (timer) cancelAnimationFrame(timer)
  timer = null
  clip.pause()
  text($('playLog'), 'Play')
}

export function releaseVideo() {
  stopPlayback()
  clearSuggestions()
  draft = null
  landed = null
  if (url) {
    clip.removeAttribute('src')
    clip.load()
    URL.revokeObjectURL(url)
  }
  url = active = previous = null
  $('videoFile').value = ''
  $('clipAt').textContent = ''
  $('playRate').value = '1'
}

export function showClip(s) {
  active = s
  if (!url && s.blob) {
    url = URL.createObjectURL(s.blob)
    clip.src = url
    clip.onloadedmetadata = () => {
      if (!active) return
      // A live WebM may have no duration field. Ask Chrome to locate
      // the last buffered sample before enabling normal seeking.
      if (!Number.isFinite(clip.duration)) clip.currentTime = 1e9
    }
    clip.ondurationchange = () => {
      if (active && Number.isFinite(clip.duration))
        seek(active.log ? active.startMs + active.log.events[active.cursor].atMs : 0)
    }
    clip.onerror = () => {
      if (active && url)
        text($('notice'), 'Chrome cannot preview this video. Decoder results are shown separately.')
    }
  }
  if (s.phase === 'trim' && !s.trimInitialized) {
    s.trimInitialized = true
    $('from').value = (s.startMs / 1000).toFixed(3)
    // Not clamped to the video: a manual finish may lie just past its end, and
    // clamping here would shorten the time when only the lift is corrected.
    $('to').value = (s.endMs / 1000).toFixed(3)
  }
}

function moveTo(index, fromPlayback = false) {
  const s = active
  if (!s?.log) return
  const log = s.log
  const event = log.events[index]
  if (!event) return
  const point = replay(log, index)
  const turn = index === s.cursor + 1 ? event.move : null
  s.cursor = index
  if (!fromPlayback) {
    stopPlayback()
    if (url) seek(s.startMs + event.atMs)
  }
  drawCube(point.state, point.pose, s.initial.colors, turn)
  text($('origin'), point.gap ? 'Gap · Last confirmed' : point.jump ? 'Checkpoint jump' : 'Replay')
  drawTimeline(log, index)
  text($('eventLabel'), timeText(event.atMs) + ' · ' + describe(event)[0])
  logEvents({ record: log, running: false }, index)
}

function sync() {
  if (!active || !url) return
  const at = Math.round(playhead() - (active.startMs ?? 0))
  text(
    $('clipAt'),
    active.phase === 'review' ? at + ' ms from lift' : (playhead() / 1000).toFixed(3) + ' s',
  )
  if (active.phase === 'review' && active.log) {
    const i = Math.max(
      0,
      active.log.events.findLastIndex((e) => e.atMs <= at),
    )
    if (i !== active.cursor) moveTo(i, true)
  }
}
function tick() {
  if (!clip.paused && active && url) {
    sync()
    requestAnimationFrame(tick)
  }
}
clip.onplay = () => {
  landed = null
  text($('playLog'), 'Pause')
  requestAnimationFrame(tick)
}
clip.onpause = () => text($('playLog'), 'Play')
clip.onseeked = () => {
  // Still where the page put it: the event is already selected. Rapid steps
  // can report this place more than once, so keep it until the player moves.
  if (landed != null && Math.abs(clip.currentTime - landed) < 0.002) return
  landed = null
  sync()
}
$('playLog').onclick = async () => {
  if (timer || !clip.paused) return stopPlayback()
  const s = active
  if (s.cursor === s.log.events.length - 1) moveTo(0)
  if (url) {
    try {
      await clip.play()
    } catch {
      text($('notice'), 'Unable to play this video. Step through the events to review.')
    }
    return
  }
  const start = performance.now() - s.log.events[s.cursor].atMs
  text($('playLog'), 'Pause')
  function advance(now) {
    const i = s.log.events.findLastIndex((e) => e.atMs <= now - start)
    if (i > s.cursor) moveTo(i, true)
    if (i === s.log.events.length - 1) return stopPlayback()
    timer = requestAnimationFrame(advance)
  }
  timer = requestAnimationFrame(advance)
}
clip.ontimeupdate = () => {
  if (!clip.paused || active?.phase === 'trim') sync()
  else if (active && url) text($('clipAt'), Math.round(playhead() - active.startMs) + ' ms from lift')
}
clip.onended = () => {
  if (active?.log) moveTo(active.log.events.length - 1, true)
}
$('playRate').onchange = () => {
  clip.playbackRate = Number($('playRate').value)
}
$('backFrame').onclick = () => {
  seek(playhead() - 33)
  sync()
}
$('forwardFrame').onclick = () => {
  seek(playhead() + 33)
  sync()
}
$('markFrom').onclick = () => {
  $('from').value = (playhead() / 1000).toFixed(3)
}
$('markTo').onclick = () => {
  $('to').value = (playhead() / 1000).toFixed(3)
}
$('retime').onclick = () => {
  stopPlayback()
  active.trimInitialized = false
  active.update('trim', 'Mark lift and set-down. Applying changes replaces the time and reruns analysis.')
}
$('backToReview').onclick = () => {
  stopPlayback()
  active.update('review')
  moveTo(active.cursor)
}
$('analyze').onclick = () => {
  if (active.log && !confirm('Replace the previous time and events, including manual edits?')) return
  try {
    clip.pause()
    active.trim($('from').valueAsNumber * 1000, $('to').valueAsNumber * 1000)
  } catch (error) {
    text($('notice'), error.message)
  }
}
$('editMoves').onclick = () => {
  stopPlayback()
  $('actions').value = draft?.() ?? notation(active.log)
  text($('editIssue'), '')
  $('editDialog').showModal()
}
$('moveForm').onsubmit = (event) => {
  event.preventDefault()
  try {
    const revised = correct(active.log, $('actions').value)
    $('editDialog').close()
    active.edited = true
    active.review(revised)
  } catch (error) {
    text($('editIssue'), error.message)
  }
}
$('events').onclick = (event) => {
  if (active?.log) moveTo([...$('events').children].indexOf(event.target.closest('li')))
}
$('resumeAt').onclick = () => {
  const s = active
  clip.pause()
  const ptsMs = playhead()
  const at = Math.round(ptsMs - s.startMs)
  const current = s.log.events.findLastIndex((e) => e.atMs <= at)
  if (current < 0 || at >= s.elapsed || !replay(s.log, current).gap) {
    text($('notice'), 'Pause inside a gap with two adjacent faces visible, then enter a verified state.')
    return
  }
  if (
    s.edited &&
    !confirm('Checking a checkpoint reruns analysis and replaces your manual edits. Continue?')
  )
    return
  manualEntry(replay(s.log, current), true, (state, pose) => {
    if (active === s)
      s.analyze([...(s.checkpoints ?? []).filter((p) => p.ptsMs < ptsMs), { ptsMs, state, pose }])
  })
  text($('applyState'), 'Check against video')
}
$('retry').onclick = () => {
  if (!confirm('Replace the current reconstruction and any manual edits with a new analysis?')) return
  clip.pause()
  active.analyze(active.checkpoints)
}
$('saveVideo').onclick = () => {
  if (!active?.blob || active.imported || !url) return
  const link = document.createElement('a')
  const extension = active.blob.type.startsWith('video/mp4') ? '.mp4' : '.webm'
  link.download = 'solve-' + new Date().toISOString().replace(/[:.]/g, '-') + extension
  link.href = url
  link.click()
  text($('notice'), 'Video download requested. Remove video leaves downloaded copies intact.')
}
$('saveSolve').onclick = () => {
  const link = document.createElement('a')
  link.download = 'solve-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(active.log, null, 2)], { type: 'application/json' }),
  )
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  text(
    $('notice'),
    url ? 'Check the downloaded log before removing the temporary video.' : 'Log download requested.',
  )
}
export function stepSolve(delta) {
  moveTo(active.cursor + delta)
}
export function showReview(s) {
  if (previous === s.log) return
  previous = s.log
  draft = prepareSuggestions(
    s,
    (at) => {
      stopPlayback()
      seek(s.startMs + at)
      sync()
    },
    () => {
      stopPlayback()
      return Math.round(playhead() - s.startMs)
    },
  )
  $('events').replaceChildren()
  text($('notation'), turnSummary(s.log))
  moveTo(s.cursor)
}
