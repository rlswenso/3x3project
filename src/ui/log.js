import { $, text, poseLabel } from './dom.js'
import { timeText } from './display.js'

export function describe(e) {
  switch (e.type) {
    case 'pose':
      return [
        e.rotation
          ? e.rotation === 'view'
            ? 'View change'
            : 'Regrip ' + e.rotation
          : e.source === 'scan'
            ? 'Scanned start'
            : e.source === 'unknown'
              ? 'Unverified start'
              : 'Manual start',
        (e.rotation && e.source === 'manual' ? 'Manual · ' : '') + poseLabel(e.pose),
      ]
    case 'move':
      return ['Move ' + e.move, e.source === 'manual' ? 'Manual layer turn' : 'Camera layer turn']
    case 'gap':
      return ['Gap opened', e.reason + ' · Held at event ' + (e.lastConfirmedIndex + 1)]
    case 'recovery':
      return [
        'Jump to state',
        (e.source === 'scan'
          ? 'Rescanned checkpoint · '
          : e.source === 'offline'
            ? 'Read both ways from here · '
            : 'Manual checkpoint · ') +
          poseLabel(e.pose) +
          ' · Missing moves unknown',
      ]
    case 'finish':
      return [
        'Finish',
        (e.source === 'automatic' ? 'Automatic set-down' : 'Manual stop') +
          (e.verified ? ' · Read the same both ways' : ' · Final state unverified'),
      ]
  }
}
export function logEvents(trial, cursor) {
  const entries = trial?.record.events ?? [],
    list = $('events')
  list.hidden = !entries.length
  if (!trial) {
    list.replaceChildren()
    return
  }
  const done = !trial.running
  const pos = done ? cursor : entries.length - 1
  $('prev').disabled = pos === 0
  $('next').disabled = pos === entries.length - 1
  text($('position'), pos + 1 + ' / ' + entries.length)
  entries.slice(list.children.length).forEach((e) => {
    const row = document.createElement('li')
    row.className = e.type
    const [title, detail] = describe(e)
    for (const [tag, value] of [
      ['time', timeText(e.atMs)],
      ['b', title],
      ['span', detail],
    ]) {
      const node = document.createElement(tag)
      node.textContent = value
      row.append(node)
    }
    list.append(row)
  })
  list.querySelector('[aria-current]')?.removeAttribute('aria-current')
  const selected = list.children[pos]
  selected.setAttribute('aria-current', 'step')
  const y = selected.getBoundingClientRect().top - list.getBoundingClientRect().top
  if (y < 0 || y + selected.offsetHeight > list.clientHeight)
    list.scrollTop += y - (list.clientHeight - selected.offsetHeight) / 2
}
