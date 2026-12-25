import { formatFacelets } from '../ui/dom.js'
import { FACES, project } from '../cube.js'
import { normals, stickers } from '../geometry.js'
import { orbitView, projectLive } from './projection.js'
import { ViewFilter } from './view-filter.js'
import { fitLayer, layerFaces, layerProgress, planLayer, viewMove } from './layer.js'

const canvas = document.querySelector('#cube')
const ctx = canvas.getContext('2d')
const orientation = document.querySelector('#orientation')
const defaults = [
  [243, 246, 247],
  [249, 73, 63],
  [32, 202, 127],
  [253, 213, 51],
  [255, 130, 41],
  [57, 129, 242],
]
const unknown = [67, 74, 84]
const tint = (rgb, amount) => 'rgb(' + rgb.map((c) => Math.round(Math.min(255, c * amount))).join(',') + ')'

let model = null
let yaw = 45,
  pitch = 30
let pointer = null
const filter = new ViewFilter()
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
let animation = null,
  inspection = null,
  twist = null

function drawFace({ index, normal, right, down, point, cap, u0 = 0, v0 = 0, u1 = 3, v1 = 3 }, colors) {
  const [x, y, depth] = normal
  const shade = 0.945 + 0.04 * depth - 0.05 * (x + y)
  ctx.save()
  if (!point) {
    ctx.transform(right[0], right[1], down[0], down[1], 1.5 * x, 1.5 * y)
    ctx.translate(-1.5, -1.5)
  }
  function tile(u, v, size, radius, fill, height = size) {
    ctx.beginPath()
    if (point) {
      // Perspective faces are quadrilaterals. Project the corners and bevels
      // individually so that neighboring sticker edges stay aligned.
      const a = u + size,
        b = v + height
      ctx.moveTo(...point(u + radius, v))
      ctx.lineTo(...point(a - radius, v))
      ctx.quadraticCurveTo(...point(a, v), ...point(a, v + radius))
      ctx.lineTo(...point(a, b - radius))
      ctx.quadraticCurveTo(...point(a, b), ...point(a - radius, b))
      ctx.lineTo(...point(u + radius, b))
      ctx.quadraticCurveTo(...point(u, b), ...point(u, b - radius))
      ctx.lineTo(...point(u, v + radius))
      ctx.quadraticCurveTo(...point(u, v), ...point(u + radius, v))
      ctx.closePath()
    } else ctx.roundRect(u, v, size, height, radius)
    ctx.fillStyle = fill
    ctx.fill()
  }
  tile(u0 - 0.04, v0 - 0.04, u1 - u0 + 0.08, 0.115, '#080b0f', v1 - v0 + 0.08)
  for (let i = 0; i < 9; i++) {
    const u = i % 3,
      v = Math.floor(i / 3)
    if (u < u0 || u >= u1 || v < v0 || v >= v1) continue
    if (cap) {
      tile(u + 0.018, v + 0.018, 0.964, 0.112, '#171b20')
      continue
    }
    const color = colors[index * 9 + i]
    tile(u + 0.01, v + 0.01, 0.98, 0.112, '#25292f')
    tile(u + 0.025, v + 0.025, 0.96, 0.106, '#07090d')
    tile(u + 0.055, v + 0.065, 0.89, 0.105, tint(color, 0.61 * shade))
    const paint = point
      ? ctx.createLinearGradient(...point(u, v), ...point(u + 0.16, v + 0.94))
      : ctx.createLinearGradient(u, v, u + 0.16, v + 0.94)
    paint.addColorStop(0, tint(color, shade * 1.08))
    paint.addColorStop(1, tint(color, shade * 0.93))
    tile(u + 0.055, v + 0.046, 0.89, 0.109, paint)
    ctx.strokeStyle = 'rgba(255,255,255,.2)'
    ctx.lineWidth = 0.016
    ctx.stroke()
  }
  ctx.restore()
}

function staticView() {
  const rad = Math.PI / 180
  const cy = Math.cos(yaw * rad),
    sy = Math.sin(yaw * rad)
  const cp = Math.cos(pitch * rad),
    sp = Math.sin(pitch * rad)
  // Orthographic projection. A face is visible exactly when its outward
  // normal points toward the viewer. Only the inspection camera rotates.
  const basis = { r: [cy, 0, -sy], d: [sp * sy, -cp, sp * cy], z: [cp * sy, sp, cp * cy] }
  const rotate = ([x, y, z]) => [basis.r, basis.d, basis.z].map(([a, b, c]) => a * x + b * y + c * z)
  const faces = normals
    .map((n, index) => {
      const { right, down } = stickers[index * 9 + 4]
      return { index, normal: rotate(n), right: rotate(right), down: rotate(down) }
    })
    .filter((face) => face.normal[2] > 1e-6)
  faces.sort((a, b) => a.normal[2] - b.normal[2])
  return { faces, basis, cx: 210, cy: 156, scale: 59.5, floor: 295 }
}

function render(now = performance.now()) {
  if (!model) return
  const view = inspection ?? filter.current
  const layout = view && projectLive(view)
  let scene = layout || staticView()
  const progress = twist ? layerProgress(twist, now) : 1
  if (progress >= 1 || reduced.matches) twist = null
  if (twist) {
    const move = layout ? twist.move : viewMove(twist.move, model.pose)
    scene = fitLayer(scene, layerFaces(layout ? view : scene.basis, move, progress, twist.arcSign))
  }
  const { faces, cx, cy, scale, floor } = scene
  const source = twist?.before ?? model
  const colors = layout ? source.canonical : source.view
  ctx.resetTransform()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.scale(canvas.width / 420, canvas.height / 340)
  ctx.save()
  ctx.translate(cx, floor + 8)
  const blur = scale / 59.5
  ctx.scale(blur, blur * 0.23)
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 154)
  shadow.addColorStop(0, 'rgba(0,0,0,.62)')
  shadow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = shadow
  ctx.fillRect(-160, -160, 320, 320)
  ctx.restore()
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)
  faces.forEach((face) => drawFace(face, colors))
  if (!twist && canvas.dataset.turning) canvas.dataset.turning = ''
  const inspecting = String(!!inspection || yaw !== 45 || pitch !== 30)
  const following = String(!!layout && !!filter.target && !inspection)
  if (canvas.dataset.inspecting !== inspecting) canvas.dataset.inspecting = inspecting
  if (canvas.dataset.following !== following) canvas.dataset.following = following
}

function orbit(horizontal, vertical) {
  if (!horizontal && !vertical) return
  if (filter.current) inspection = orbitView(inspection ?? filter.current, horizontal, vertical)
  else {
    yaw = (yaw - horizontal + 360) % 360
    pitch = Math.max(-90, Math.min(90, pitch + vertical))
  }
  render()
}

function home() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id)
  pointer = null
  inspection = null
  yaw = 45
  pitch = 30
}

const instructions = 'Drag or use arrow keys to inspect. Double-click or press Home to reset.'
canvas.tabIndex = 0
canvas.title = instructions
canvas.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home')
canvas.addEventListener('pointerdown', (e) => {
  if (pointer || e.button !== 0) return
  canvas.focus({ preventScroll: true })
  canvas.setPointerCapture(e.pointerId)
  pointer = { id: e.pointerId, x: e.clientX, y: e.clientY }
})
canvas.addEventListener('pointermove', (e) => {
  if (pointer?.id !== e.pointerId) return
  const sensitivity = 210 / Math.max(1, Math.min(canvas.clientHeight, canvas.clientWidth))
  orbit((e.clientX - pointer.x) * sensitivity, (e.clientY - pointer.y) * sensitivity)
  pointer.x = e.clientX
  pointer.y = e.clientY
})
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (e) => {
    if (e.pointerId === pointer?.id) pointer = null
  })
}
export function resetView() {
  home()
  render()
}
canvas.addEventListener('dblclick', resetView)
canvas.addEventListener('keydown', (e) => {
  const steps = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, -15], ArrowDown: [0, 15] }
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (e.key === 'Home' || e.key === 'Escape') resetView()
  else if (steps[e.key]) orbit(...steps[e.key])
  else return
  e.preventDefault()
})

// Share a single display loop between the camera filter and short turns.
// No interpolation, replay steps or additional frames enter recognition.
function animate(displayTime) {
  animation = null
  const now = performance.now()
  const moving = filter.step(now, displayTime)
  if (twist || (moving && !inspection)) render(now)
  if (moving || twist) animation = requestAnimationFrame(animate)
}

export function holdLiveView() {
  if (animation !== null) cancelAnimationFrame(animation)
  animation = null
  filter.hold()
  if (twist) {
    twist = null
    render()
  }
  if (canvas.dataset.following !== 'false') canvas.dataset.following = 'false'
}

export function setLiveView(camera, sampleTime) {
  if (!camera) {
    if (!filter.current && !twist) return
    holdLiveView()
    filter.current = null
    home()
    render()
    return
  }
  if (!filter.current) home()
  const previous = filter.current
  if (!filter.observe(camera, performance.now(), sampleTime)) return false
  if (!inspection && (filter.current !== previous || canvas.dataset.following !== 'true')) render()
  if (animation === null) animation = requestAnimationFrame(animate)
  return filter.target
}

// The legend and accessible text report the discrete camera pose. A live
// projection always uses the original facelets, even after a pose event.
export function drawCube(state, pose = FACES, customColors = null, move = null, arcSign = 1) {
  const view = project(state, pose)
  const colors = defaults.map((rgb, i) => customColors?.[i] ?? rgb)
  const paint = (symbol) => colors[FACES.indexOf(symbol)] ?? unknown
  const key = pose + JSON.stringify(colors)
  if (!filter.current && pose !== model?.pose) home()
  if (key !== model?.key) {
    orientation.replaceChildren()
    for (const [i, name] of [
      [0, 'Up'],
      [2, 'Front'],
      [1, 'Right'],
    ]) {
      const group = document.createElement('div')
      const swatch = document.createElement('canvas')
      swatch.width = swatch.height = 15
      const c = swatch.getContext('2d')
      c.fillStyle = tint(colors[FACES.indexOf(pose[i])], 1)
      c.fillRect(0, 0, 15, 15)
      const letter = document.createElement('b')
      letter.textContent = pose[i]
      group.append(swatch, name, letter)
      orientation.append(group)
    }
  }
  // The model advances immediately. A newer event always replaces any
  // display interpolation, starting at the last confirmed endpoint.
  const canTurn = filter.current || model?.pose === pose
  twist = canTurn ? planLayer(model?.state, state, move, performance.now(), reduced.matches) : null
  if (twist) {
    twist.before = model
    twist.arcSign = arcSign
  }
  model = { state, pose, key, canonical: [...state].map(paint), view: [...view].map(paint) }
  canvas.dataset.turning = twist?.move ?? ''
  canvas.setAttribute(
    'aria-label',
    'Cube in view order U R F D L B, ' + formatFacelets(view) + '. ' + instructions,
  )
  if (twist) {
    if (animation === null) animation = requestAnimationFrame(animate)
  } else render()
}
