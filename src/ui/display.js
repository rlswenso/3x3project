import { $ } from './dom.js'

export function timeText(ms) {
  const two = (n) => String(Math.floor(n)).padStart(2, '0')
  return (
    two(ms / 60000) + ':' + two((ms / 1000) % 60) + '.' + String(Math.floor(ms % 1000)).padStart(3, '0')
  )
}

const timer = $('timer')
export function drawTime(ms, pending = false) {
  const value = timeText(ms)
  const name = pending ? value + ', start not confirmed yet' : value
  if (name === timer.getAttribute('aria-label')) return
  timer.textContent = value
  timer.setAttribute('aria-label', name)
}

// The entire sensor frame and overlay share the same contain transform.
const overlay = $('overlay')
const marker = overlay.getContext('2d')
export function drawDetections({ width, height, faces }) {
  if (overlay.width !== width || overlay.height !== height) {
    overlay.width = width
    overlay.height = height
  }
  marker.clearRect(0, 0, width, height)
  for (const face of faces) {
    // Leave the camera view clear. Color correction uses transparent
    // pointer targets, and only a rejected highlight needs a marker.
    for (const [i, [x, y]] of face.points.entries()) {
      if (face.glare?.[i]) {
        marker.beginPath()
        marker.moveTo(x - 4, y - 4)
        marker.lineTo(x + 4, y + 4)
        marker.moveTo(x - 4, y + 4)
        marker.lineTo(x + 4, y - 4)
        marker.lineWidth = 4
        marker.strokeStyle = '#241704'
        marker.stroke()
        marker.lineWidth = 2
        marker.strokeStyle = '#ffbe52'
        marker.stroke()
      }
    }
  }
}

// A gap persists on the rail even if both states happen to be identical.
export function drawTimeline({ events, elapsedMs }, cursor) {
  const rail = $('rail')
  const c = rail.getContext('2d')
  const x = (e) => 8 + (1184 * e.atMs) / Math.max(1, elapsedMs)
  const counts = { move: 0, pose: 0, gap: 0 }
  let open = null,
    covered = []
  c.clearRect(0, 0, 1200, 110)
  c.fillStyle = '#73f5bc'
  c.fillRect(8, 45, 1184, 20)
  for (const e of events) {
    if (e.type === 'gap') {
      open = e
      counts.gap++
    }
    if ((e.type === 'recovery' || e.type === 'finish') && open) {
      c.fillStyle = '#ffc477'
      c.fillRect(x(open), 41, Math.max(6, x(e) - x(open)), 28)
      covered.push(timeText(open.atMs) + ' to ' + (e.type === 'finish' ? 'finish' : timeText(e.atMs)))
      open = null
    }
    if (e.type === 'move' || e.rotation) {
      counts[e.type]++
      c.fillStyle = e.rotation ? '#a6bdff' : '#0e1318'
      c.fillRect(x(e) - 2, e.rotation ? 28 : 44, 5, e.rotation ? 54 : 22)
    }
  }
  const current = x(events[cursor])
  c.fillStyle = '#f1f6fb'
  c.fillRect(current - 2, 15, 5, 80)
  c.beginPath()
  c.arc(current, 15, 8, 0, Math.PI * 2)
  c.fill()
  $('total').textContent = timeText(elapsedMs)
  rail.setAttribute(
    'aria-label',
    covered.length ? 'Missing coverage from ' + covered.join(', ') : 'No logged gaps',
  )
  for (const [id, type, label] of [
    ['moves', 'move', counts.gap ? 'logged move' : 'move'],
    ['poses', 'pose', 'regrip'],
    ['gaps', 'gap', 'gap'],
  ])
    $(id).textContent = counts[type] + ' ' + label + (counts[type] === 1 ? '' : 's')
}
