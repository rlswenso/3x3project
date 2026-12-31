// Suggestions never edit the replay directly. Only the user's explicit
// marks enter the move editor, followed by a still-open gap.
import { $, text } from './dom.js'
import { timeText } from './display.js'
import { notation } from '../offline/record.js'
import { FACES } from '../cube.js'
import { names } from '../vision/colors.js'
import { viewMove } from '../view/layer.js'

export function clearSuggestions() {
  $('ranges').replaceChildren()
  text($('deskNotation'), '')
  $('deskNotation').hidden = true
  $('markMove').onclick = $('undoMove').onclick = null
  $('possible').open = false
}

export function prepareSuggestions(s, jump, pauseAt) {
  clearSuggestions()
  const ranges = $('ranges')
  const steps = s.stats?.suggestions
  if (s.edited || !s.blob || !steps?.length) return
  const all = steps.flatMap((step) => step.moves)
  const marks = []
  // Marks extend the log at its end, so they only apply to a gap still open there.
  const last = s.log.events.at(-2)
  const gap = last.type === 'gap' ? last : null
  const moves = steps.flatMap((step) => (gap && step.to >= gap.atMs ? step.moves : []))
  text(
    $('possibleTitle'),
    all.length + (all.length === 1 ? ' possible turn' : ' possible turns') + ' · Unverified',
  )
  const pose = s.stats.deskView
  if (pose && pose !== FACES) {
    const color = (face) => names[FACES.indexOf(face)].toLowerCase()
    const relative = all.map((move) => viewMove(move, pose)).join(' ')
    text(
      $('deskNotation'),
      `If you kept ${color(pose[0])} up and ${color(pose[2])} facing you · ${relative}`,
    )
    $('deskNotation').hidden = false
  }
  for (const { from, to, moves } of steps) {
    const button = document.createElement('button')
    text(button, timeText(from) + '–' + timeText(to) + ' · ' + moves.join(' '))
    button.onclick = () => jump(from)
    ranges.append(button)
  }
  function refresh() {
    const next = moves[marks.length]
    $('markMove').hidden = !next
    text($('markMove'), next ? 'Mark ' + next + ' here' : '')
    $('undoMove').disabled = !marks.length
    $('undoMove').hidden = !moves.length
    text($('draftStatus'), marks.length ? marks.length + ' marked · Open Review moves to apply' : '')
  }
  $('markMove').onclick = () => {
    const atMs = pauseAt()
    if (atMs < gap.atMs || atMs >= s.elapsed || atMs <= (marks.at(-1)?.atMs ?? -1)) {
      text($('draftStatus'), 'Pause inside the gap after the previous mark.')
      return
    }
    marks.push({ atMs, move: moves[marks.length] })
    refresh()
  }
  $('undoMove').onclick = () => {
    marks.pop()
    refresh()
  }
  refresh()
  return () => {
    const lines = notation(s.log).split('\n')
    if (marks.length) {
      lines.pop()
      for (const mark of marks) lines.push(mark.atMs + ' ' + mark.move)
      lines.push(marks.at(-1).atMs + ' ?')
    }
    return lines.join('\n')
  }
}
