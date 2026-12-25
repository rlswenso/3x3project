// The only values kept for optional color correction are the detected
// center colors. No frame, video crop or sticker image survives the callback.
import { names } from '../vision/colors.js'
import { $ } from './dom.js'

const labels = $('centers')
const dialog = $('colorDialog')
const error = $('colorError')
const choices = $('choices')
let selected = null

for (const [index, name] of names.entries()) {
  const button = document.createElement('button')
  const swatch = document.createElement('span')
  swatch.dataset.color = name
  button.append(swatch, name)
  button.onclick = () => {
    if (!selected) return
    const issue = selected.scanner.learn(selected.rgb, index)
    if (issue) {
      error.hidden = false
      error.textContent = issue
    } else dialog.close()
  }
  choices.append(button)
}
dialog.onclose = () => (selected = null)

const targets = Array.from({ length: 3 }, () => {
  const button = document.createElement('button')
  button.hidden = true
  labels.append(button)
  button.onclick = () => {
    if (!button.sample || performance.now() - button.sample.at > 200) return
    selected = button.sample
    error.hidden = true
    dialog.showModal()
  }
  return button
})

export function clearCenters() {
  labels.hidden = true
  for (const button of targets) button.sample = null
  if (dialog.open) dialog.close()
}
export function showCenters({ faces, width, height }, scanner) {
  labels.hidden = false
  const w = labels.clientWidth,
    h = labels.clientHeight
  const scale = Math.min(w / width, h / height)
  for (const [i, button] of targets.entries()) {
    const face = faces[i]
    button.hidden = !face?.observed[4] || !!face.glare?.[4]
    if (button.hidden) {
      button.sample = null
      continue
    }
    const rgb = face.rgb[4]
    const name = names[scanner.identify(rgb)] ?? '?'
    const [x, y] = face.points[4]
    button.style.left = w / 2 + (x - width / 2) * scale + 'px'
    button.style.top = h / 2 + (y - height / 2) * scale + 'px'
    if (button.dataset.color !== name) {
      button.title = name === '?' ? 'Identify center color' : 'Correct center color · ' + name
      button.setAttribute('aria-label', button.title)
      button.dataset.color = name
    }
    button.sample = { rgb, scanner, at: performance.now() }
  }
}
