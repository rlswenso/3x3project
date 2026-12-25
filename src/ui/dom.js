const $ = (id) => document.getElementById(id)
const text = (el, value) => {
  if (el.textContent !== value) el.textContent = value
}
const poseLabel = (p) => 'Up ' + p[0] + ' · Front ' + p[2] + ' · Right ' + p[1]
const formatFacelets = (state) => state.match(/.{9}/g).join(' ')
export { $, text, poseLabel, formatFacelets }
