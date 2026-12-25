import { controls, updateMetrics } from './ui/controls.js'
import { manualEntry } from './ui/manual.js'
import { initTiles, progress } from './ui/tiles.js'
import { $, text } from './ui/dom.js'
import { logEvents } from './ui/log.js'
import { FACES, POSES, SOLVED } from './cube.js'
import { DEFAULT, classifier, names } from './vision/colors.js'
import { detect } from './vision/detect.js'
import { ScanFlow } from './tracking/flow.js'
import { Scanner } from './scan/scanner.js'
import { FreeTracker } from './tracking/tracker.js'
import { Camera, STALL_MS } from './camera.js'
import { Trial, replay } from './trial.js'
import { drawTime, drawDetections } from './ui/display.js'
import { surfaces } from './tracking/surfaces.js'
import { closestPose } from './tracking/pose.js'
import { Preview, measuredView } from './tracking/preview.js'
import { showCenters, clearCenters } from './ui/centers.js'
import { drawCube, holdLiveView, setLiveView, resetView } from './view/model.js'

import { solvePanel } from './ui/solve.js'
import { stepSolve } from './ui/review.js'

const legacy = location.hash === '#live'
const video = $('camera')
const surface = document.createElement('canvas')
const pixels = surface.getContext('2d', { willReadFrequently: true })
const camera = new Camera(video, { onFrame, onStatus, onLoss, verifySingleSkip: legacy })
const flow = new ScanFlow()
let scanner = new Scanner(),
  initial = null,
  pending = null,
  colors = null,
  practice = new Preview(),
  view = null,
  previewFrame = null,
  glare = false,
  seenAt = null
let trial = null,
  finalStats = null,
  review = null
let message = '',
  ready = false,
  lastFrame = null,
  lastModel,
  lastStatus,
  detected = 0,
  visibleCenters = ''
let scanning = true,
  inspecting = false
initTiles(rescan)
const panel = solvePanel(camera, () => initial, render, rescan, legacy)

function resetLock(reason) {
  previewFrame = null
  scanner.model.reset()
  flow.reset()
  practice.reset(reason)
  ready = false
  lastFrame = null
}

function rescan(face) {
  clearCenters()
  view = seenAt = null
  if (!trial) setLiveView(null)
  if (face) scanner.rescan(face)
  else scanner = new Scanner()
  practice = new Preview()
  scanning = true
  inspecting = false
  pending = null
  if (!trial) {
    initial = null
    colors = null
  }
  resetLock()
  render()
}

function onStatus(status, detail) {
  panel.cameraChanged(status)
  if (status !== 'live') {
    clearCenters()
    resetLock()
    detected = 0
    glare = false
    view = null
    seenAt = null
    if (!trial?.running) setLiveView(null)
    else holdLiveView()
    pixels.clearRect(0, 0, surface.width, surface.height)
    $('overlay').getContext('2d').clearRect(0, 0, $('overlay').width, $('overlay').height)
    if (status === 'closed' && trial?.running) trial.lose('Camera closed')
  }
  message = detail
  render()
}
function onLoss(reason, cause) {
  if (reason === 'Tab hidden' || reason === 'Camera muted') panel.current?.expire(performance.now(), true)
  // Camera statistics still count compositor misses. Scanner evidence
  // expires on its own timestamps. Recording never depends on this callback.
  if (!legacy && (reason.startsWith('Missed ') || panel.current)) return
  // Keep the triggering decision with its gap even if another skipped
  // frame later replaces the rolling diagnostic. Timings stay in the UI.
  if (cause) reason += ' · ' + cause
  resetLock(reason)
  holdLiveView()
  view = seenAt = null
  if (trial?.running) trial.lose(reason)
  render()
}

function onFrame(video, now, meta) {
  const solve = panel.current
  if (solve && (!solve.needsFrames || !solve.preview(now, meta))) return
  // Once accepted, leave the model still for inspection. A fresh desk
  // match establishes the pose at preparation time.
  if (!legacy && initial && !solve) return
  const width = legacy
    ? Math.min(video.videoWidth, 640)
    : Math.round(video.videoWidth * Math.min(1, 640 / Math.max(1, video.videoWidth, video.videoHeight)))
  const height = Math.round((width * video.videoHeight) / video.videoWidth)
  if (!width || !height) return onLoss('No camera picture')
  if (surface.width !== width || surface.height !== height) {
    surface.width = width
    surface.height = height
    resetLock()
  }
  pixels.drawImage(video, 0, 0, width, height)
  const data = pixels.getImageData(0, 0, width, height).data
  pixels.clearRect(0, 0, width, height)
  if (solve) {
    const stamp = meta.presentationTime
    const at = Number.isFinite(stamp) && stamp > 0 && stamp <= now ? stamp : now
    return solve.frame(data, width, height, at)
  }
  const faces = detect(data, width, height)
  const frame = { data, width, height, faces }
  if (meta.checkContinuity) {
    const previous = trial?.running && !trial.gap ? trial.tracker : practice.tracker
    meta.checkContinuity(previous?.canBridge(frame), previous?.bridgeReason)
  }
  lastFrame = now
  const prevMove = practice.history
  const n = trial?.record.events.length
  const wasScanning = scanning
  detected = faces.length
  glare = faces.some((face) => face.glare?.some(Boolean))
  if (scanning && !$('colorDialog').open) {
    const result = scanner.read(faces, now, data)
    // Keep a rejected cross-seam candidate out of the pose and center UI.
    // Unidentified colors remain available for manual calibration.
    if (!result && scanner.model.rejected) {
      frame.faces = faces.filter((face) => !scanner.model.excluded.has(face.points))
      frame.faces.blobs = faces.blobs
      detected = frame.faces.length
    }
    visibleCenters = frame.faces
      .map((face) => (face.observed[4] ? (names[scanner.identify(face.rgb[4])] ?? '?') : '?'))
      .join(' / ')
    if (result) {
      progress(scanner)
      const target = {
        ...result,
        pose: FACES,
        source: 'scan',
        scanMs: scanner.scanMs,
        validationMs: scanner.validationMs,
      }
      if (!trial) {
        initial = target
        colors = result.colors
        inspecting = true
      } else pending = target
      scanning = false
      if (!legacy) {
        clearCenters()
        setLiveView(null)
        flow.reset()
        return render()
      }
    }
  }
  const target = trial ? pending : initial
  const active = trial?.gap ? null : trial
  const tracker = active?.tracker ?? practice.tracker
  const prior = tracker?.camera
  const state = scanning ? partialState() : (target ?? active)?.state
  const classify = scanning
    ? (rgb) => scanner.identify(rgb)
    : (tracker?.classify ?? classifier(target?.colors ?? colors))
  if (state && !practice.blocked && !tracker?.motion && (legacy || !scanning || !scanner.model.view))
    frame.surface ??= surfaces(frame, classify, state, view?.sparse ? null : view)
  if (target) {
    // Check the visible stickers and pose independently of turn recognition.
    // Only the optional live experiment may advance the working state.
    practice.observe(frame, target, now, !trial && !inspecting)
    ready = practice.ready
  } else if (trial?.running && !trial.gap) {
    trial.observe(frame, now)
  }
  if (wasScanning && !scanning) flow.reset()
  if (trial?.gap || practice.blocked) {
    meta.pose('none')
    holdLiveView()
  } else {
    const current = active ? active.tracker.camera : practice.fit?.camera
    const fresh = scanning
      ? !$('colorDialog').open && scanner.model.view
      : current !== prior && tracker?.missing == null
        ? current
        : null
    const measured = measuredView(frame, classify, state, view, fresh, flow, now)
    if (!scanning && measured) detected = Math.max(detected, measured.count)
    const stamp = meta.presentationTime
    const sourceTime = Number.isFinite(stamp) && stamp >= 0 && stamp <= now ? stamp : now
    const accepted = measured && setLiveView(measured, sourceTime)
    const hasAngle = accepted && !accepted.sparse && !accepted.translationOnly
    meta.pose(!hasAngle ? 'none' : measured.count >= 2 ? 'paired' : 'partial')
    if (accepted) {
      view = accepted
      if (hasAngle && !trial && !scanning && !practice.tracker?.motion)
        previewFrame = closestPose(measured, previewFrame)
      seenAt = now
    } else if (view && now - seenAt > 210) {
      view = null
      holdLiveView()
    }
  }
  drawDetections(frame)
  if (scanning) showCenters(frame, scanner)
  else if (!$('centers').hidden) clearCenters()
  const move =
    prevMove !== practice.history
      ? practice.history.at(-1)
      : n !== trial?.record.events.length
        ? trial.record.events.at(-1).move
        : null
  const status = statusKey()
  if (status !== lastScreen || move) render(move)
}

// Keep text/layout work out of the display-rate pose loop. A facelet
// change, advice change or new event invalidates the relevant controls.
let lastScreen
function statusKey() {
  const tracker = trial?.tracker ?? practice.tracker
  return JSON.stringify([
    scanning,
    inspecting,
    ready,
    detected,
    glare,
    !!view,
    !!view?.provisional,
    previewFrame,
    trial?.record.events.length,
    !!tracker?.motion,
    tracker?.missing != null,
    practice.blocked,
    practice.losses,
    practice.fit?.pose,
    practice.sequence,
    scanning && [scanner.faces, scanner.partial, scanner.feedback, scanner.message, visibleCenters],
  ])
}

// Keep the most recently captured faces visible as the partial model fills.
function partialState() {
  return [...FACES].map((k) => scanner.faces[k] ?? scanner.partial[k] ?? '?'.repeat(9)).join('')
}
function previewPose() {
  const keys = Object.keys(scanner.faces)
  const score = (p) =>
    [...p.slice(0, 3)].reduce((n, f) => n + (keys.includes(f) ? 10 + keys.indexOf(f) : 0), 0)
  return POSES.reduce((best, p) => (score(p) > score(best) ? p : best), FACES)
}

function modelLabel(preview) {
  if (review) return 'Replay'
  if (trial) return trial.record.events.at(-1).type === 'recovery' ? 'Checkpoint' : 'Confirmed state'
  if (preview) return 'Scanning'
  if (!initial) return 'Example'
  return initial.source === 'scan' ? 'Scanned cube' : 'Manual state'
}

function viewLabel(estimating) {
  if (!legacy && initial) return 'Drag to inspect'
  if (camera.status !== 'live') return 'Drag to inspect'
  if (practice.blocked) return 'Frozen'
  if (!view) return 'Waiting for view'
  return view.provisional || estimating ? 'Pose estimate' : 'Following cube'
}

function showModel(move) {
  const point = review?.point ?? trial ?? initial
  const count = Object.keys(scanner.faces).length
  const preview = scanning && (camera.status === 'live' || count > 0)
  const state = point?.state ?? (preview ? partialState() : SOLVED)
  // Keep the untimed legend in sync with the visible model. The estimate
  // has no path into the confirmed frame recorded by a trial.
  const estimating =
    legacy && !trial && initial && view && !ready && !practice.blocked && !practice.tracker?.motion
  const pose =
    estimating && previewFrame ? previewFrame : (point?.pose ?? (preview ? previewPose() : FACES))
  text(
    $('origin'),
    point?.gap ? 'Gap · Last confirmed' : modelLabel(preview) + ' · ' + viewLabel(estimating),
  )
  const key = state + pose + JSON.stringify(colors)
  if (key !== lastModel)
    drawCube(state, pose, colors, move, (trial?.tracker ?? practice.tracker)?.lastArcSign)
  lastModel = key
}
function render(move = null) {
  if (panel.current) {
    lastModel = null
    return panel.draw()
  }
  lastScreen = statusKey()
  controls({
    camera,
    trial,
    scanner,
    practice,
    initial,
    pending,
    review,
    scanning,
    inspecting,
    ready,
    detected,
    visibleCenters,
    glare,
    message,
  })
  panel.standby()
  if (!legacy && initial) {
    $('overlay').hidden = $('tools').hidden = true
    if (initial.source === 'manual') $('scanBar').hidden = $('scanCount').hidden = true
  }
  showModel(move)
  logEvents(trial, review?.cursor)
  if (finalStats || camera.status !== 'live') updateMetrics(camera, initial, finalStats, scanner)
  drawTime(trial?.elapsed() ?? 0)
}

$('openCam').onclick = () => {
  if (!trial) camera.resetStats()
  camera.open()
}
$('closeCam').onclick = () => camera.close()
$('rescan').onclick = () => rescan()
function editState() {
  manualEntry(pending ?? trial ?? initial, !!trial, (state, pose) => {
    const entry = { state, pose, source: 'manual', colors: colors ?? DEFAULT }
    if (trial) pending = entry
    else {
      initial = entry
      colors = entry.colors
    }
    scanning = false
    inspecting = !legacy
    if (!legacy) setLiveView(null)
    practice = new Preview()
    resetLock()
    render()
  })
}
$('edit').onclick = editState
$('follow').onclick = resetView
$('help').onclick = () => $('helpDialog').showModal()
for (const btn of document.querySelectorAll('.dismiss')) btn.onclick = () => btn.closest('dialog').close()

function fresh() {
  return (
    ready && lastFrame !== null && performance.now() - lastFrame <= STALL_MS && camera.status === 'live'
  )
}
$('tryTracking').onclick = () => {
  if (!inspecting) return
  if (!fresh()) return onLoss('Waiting for a fresh frame')
  inspecting = false
  // The experiment needs its own fresh dwell and stationary baseline.
  resetLock()
  render()
}
$('checkpoint').onclick = () => {
  if (!pending || !ready) return editState()
  if (!fresh()) return onLoss('Waiting for a fresh frame')
  const { state, pose, source } = pending
  colors = pending.colors
  trial.recover(
    state,
    pose,
    performance.now(),
    new FreeTracker(state, pose, colors, practice.fit.camera),
    source,
  )
  pending = null
  view = practice.fit.camera
  resetView()
  setLiveView(view)
  practice = new Preview()
  ready = false
  render()
}
$('drop').onclick = () => camera.simulateDrop(500)
$('run').onclick = () => {
  if (!trial) {
    if (inspecting) return
    if (!initial || !fresh()) return onLoss('Waiting for a fresh frame')
    camera.resetStats()
    const { state, pose, source } = initial
    trial = new Trial(
      state,
      pose,
      performance.now(),
      new FreeTracker(state, pose, colors, practice.fit.camera),
      source,
    )
    trial.tracker.inheritQuiet(practice.tracker, performance.now())
    resetView()
    practice = new Preview()
    ready = false
  } else if (trial.running) {
    const now = performance.now()
    if (lastFrame === null || now - lastFrame > STALL_MS) trial.lose('No fresh frame at finish', now)
    trial.finish(now)
    finalStats = camera.stats()
    pending = null
    scanning = false
    // A finished record no longer changes. Keep its summary when stepping
    // and share the selected state between the controls and model.
    const end = replay(trial.record)
    review = { cursor: trial.record.events.length - 1, jumpBack: false, point: end, end }
    camera.close()
  } else {
    trial = null
    finalStats = null
    review = null
    return rescan()
  }
  render()
}
function step(delta) {
  if (panel.current) return stepSolve(delta)
  const { record } = trial
  const jumpBack = delta < 0 && record.events[review.cursor].type === 'recovery'
  const cursor = review.cursor + delta
  const point = cursor === record.events.length - 1 ? review.end : replay(record, cursor)
  review = { cursor, jumpBack, point, end: review.end }
  render()
}
$('prev').onclick = () => step(-1)
$('next').onclick = () => step(1)
$('save').onclick = () => {
  const link = document.createElement('a')
  link.download = 'trial.json'
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(trial.record, null, 2)], { type: 'application/json' }),
  )
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
function clock(now) {
  panel.current?.expire(now)
  if (panel.current?.phase === 'running') drawTime(Math.max(0, performance.now() - panel.current.start))
  if (trial?.running) drawTime(trial.elapsed())
  if (camera.status === 'live' && (!lastStatus || now - lastStatus > 500)) {
    updateMetrics(camera, initial, finalStats, scanner)
    panel.refreshMetrics()
    lastStatus = now
  }
  requestAnimationFrame(clock)
}
render()
requestAnimationFrame(clock)
