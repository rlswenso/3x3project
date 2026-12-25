import { FACES, POSES, SOLVED, validate } from '../cube.js'
import { $, formatFacelets, text } from './dom.js'

const entryState = () => $('state').value.toUpperCase().replace(/\s/g, '')
const entryPose = () => POSES.find((p) => p[0] === $('up').value && p[2] === $('front').value)
function validateEntry() {
  $('verified').checked = false
  text($('right'), entryPose()[1])
  const issue = validate(entryState())
  text($('validation'), issue ?? '')
  $('applyState').disabled = !!issue
}
function options(select, items, chosen) {
  select.replaceChildren(...items.map((f) => new Option(f, f, false, f === chosen)))
}
function updateFaces(front = $('front').value) {
  const faces = POSES.filter((p) => p[0] === $('up').value).map((p) => p[2])
  options($('front'), faces, faces.includes(front) ? front : faces[0])
  validateEntry()
}
$('up').onchange = () => updateFaces()
$('front').onchange = $('state').oninput = validateEntry
$('solved').onclick = () => {
  $('state').value = formatFacelets(SOLVED)
  validateEntry()
}
export function manualEntry(preset, checkpoint, apply) {
  preset ??= { state: SOLVED, pose: FACES }
  $('state').value = formatFacelets(preset.state)
  options($('up'), [...FACES], preset.pose[0])
  updateFaces(preset.pose[2])
  text($('stateHeading'), checkpoint ? 'Manual checkpoint' : 'Manual starting state')
  text($('applyState'), checkpoint ? 'Check against camera' : 'Confirm starting state')
  $('stateDialog').showModal()
  $('entry').onsubmit = (e) => {
    e.preventDefault()
    const state = entryState(),
      pose = entryPose()
    if (validate(state) || !pose || !$('verified').checked) return
    $('stateDialog').close()
    apply(state, pose)
  }
}
