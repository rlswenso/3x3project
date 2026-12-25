import { FACES } from '../cube.js'
import { $, formatFacelets, text, poseLabel } from './dom.js'
import { describe } from './log.js'
import { drawTimeline, timeText } from './display.js'
import { progress } from './tiles.js'

function signal(id, label, kind = '') {
  const el = $(id)
  text(el, label)
  el.className = kind
}
function notice(value, kind = '') {
  $('notice').hidden = !value
  $('notice').className = kind
  text($('notice'), value)
}
export function updateMetrics(camera, initial, finalStats, scanner) {
  scanMetrics(scanner)
  const s = finalStats ?? camera.stats()
  const show = !!finalStats || camera.status === 'live'
  for (const [key, val] of Object.entries({
    delivered: s.deliveredFps.toFixed(1),
    processed: s.processedFps.toFixed(1),
    skipped: s.skipped,
    latency: s.p95Ms?.toFixed(1),
  }))
    text($(key), show ? (val ?? '—') : '—')
  const poses = $('poseMetrics')
  poses.hidden = !!finalStats || camera.status !== 'live'
  const age = s.poseAgeMs == null ? 'No pose yet' : 'Last pose ' + Math.round(s.poseAgeMs) + ' ms ago'
  text(
    poses,
    poses.hidden
      ? ''
      : `Last second · Processed ${s.recentProcessedFps} fps · Measured pose ${s.poseFps} fps (${s.pairedPoseFps} from 2+ faces) · ${age}`,
  )
  $('diagnostics').hidden = !show
  if (!show) return
  const offline = location.hash !== '#live'
  const details = [
    `${s.delivered} ${offline ? 'preview presentations' : 'delivered'}`,
    `${s.processed} ${offline ? 'preview callbacks handled' : 'processed'}`,
    `${s.within150} ≤150 ms`,
    `${s.stalls} stalls`,
    s.method,
    `latency origin ${s.latencyOrigin}`,
  ]
  const settings = camera.video.srcObject?.getVideoTracks()[0]?.getSettings()
  if (settings?.width && settings.height) {
    const rate = settings.frameRate ? ' at ' + settings.frameRate.toFixed(1) + ' fps' : ''
    const resize = settings.resizeMode ? ' · Browser resize ' + settings.resizeMode : ''
    details.unshift(`Track settings ${settings.width}×${settings.height}${rate}${resize}`)
  }
  if (offline) details.push('Preview skips and recorder timestamps are measured separately')
  else if (s.lastSkipReason) details.push(`${s.bridgedSkips} bridged`, `Last skip · ${s.lastSkipReason}`)
  if (initial?.source === 'scan')
    details.push(
      `Scan ${(initial.scanMs / 1000).toFixed(2)} s`,
      `Validation ${initial.validationMs.toFixed(2)} ms`,
    )
  text($('diagnostics'), details.join('  ·  '))
}

function scanMetrics({ stats: s }) {
  const output = $('scanMetrics')
  output.hidden = !s.frames
  if (output.hidden) return
  text(
    output,
    [
      `Scan · ${s.frames} frames (${s.noGrid} without grid)`,
      `${s.grids} grids (${s.excluded} excluded by geometry or duplicate center)`,
      `Centers · ${s.rejectedCenters} unread, ${s.clippedCenters} with clipping, ${s.glints} glints resolved`,
      `Patches · ${s.glare} glare, ${s.unobserved} obscured or missing`,
      `Readings · ${s.waiting} awaiting stability, ${s.partial} partial`,
      `Checks · ${s.ambiguous} unclear color, ${s.orientation} orientation, ${s.invalid} invalid`,
      `Face retries ${s.retries}, color corrections ${s.corrections}`,
    ].join('  ·  '),
  )
}

// A scan is a checkpoint. It stays available for comparison even after
// an untimed turn has changed the live model.
function scanReport(scanner, recovery, visible) {
  if (scanner.result || !scanner.stats.frames) scanMetrics(scanner)
  const report = $('scanReport')
  report.hidden = !visible || !Object.keys(scanner.captures).length
  if (report.hidden) {
    text($('facelets'), '')
    text($('references'), '')
    return
  }
  const state = scanner.result?.state
  const colors = scanner.result?.colors ?? [...FACES].map((key) => scanner.captures[key]?.rgb[4])
  const type = !state ? 'In progress' : recovery ? 'Recovery scan' : 'Starting scan'
  const correction = scanner.references.size ? 'Manual color correction' : 'Automatic colors'
  text($('source'), type + ' · URFDLB · ' + correction)
  $('facelets').hidden = !state
  text($('facelets'), state ? formatFacelets(state) : '')
  text(
    $('references'),
    'Center RGB  ' + colors.map((rgb, i) => FACES[i] + '(' + (rgb?.join(',') ?? '?') + ')').join('  '),
  )
}

function reviewStatus(record, { cursor, jumpBack, point, end }) {
  signal(
    'trackStatus',
    end.gap ? 'Open gap' : end.complete ? 'Complete' : 'Gaps logged',
    end.complete ? 'good' : 'warn',
  )
  drawTimeline(record, cursor)
  const event = record.events[cursor]
  text($('eventLabel'), timeText(event.atMs) + ' · ' + describe(event)[0])

  let detail
  if (jumpBack) detail = 'Jumped back across the gap. Showing the last confirmed state.'
  else if (point.jump) detail = 'Checkpoint jump. Intervening moves are unknown.'
  else if (point.gap) detail = 'No coverage. The cube stays at its last confirmed state.'
  else if (cursor === record.events.length - 1) detail = 'Manual finish. Final state unverified.'
  else detail = 'Stepping through confirmed states.'
  notice(detail, point.gap || point.jump ? 'warn' : '')
}

function gapStatus(live, { trial, scanning, scanner, pending, ready }) {
  signal('trackStatus', 'Tracking gap', 'warn')
  const reason = trial.record.events.at(-1).reason
  let help
  if (!live) help = 'Reopen the camera to rescan, or finish with the gap open.'
  else if (scanning) help = 'Rescanning · ' + scanner.message
  else if (!pending) help = 'Model frozen. Rescan the cube or finish with the gap open.'
  else if (!ready) help = 'Show two adjacent faces to verify the checkpoint.'
  else {
    const source = pending.source === 'scan' ? 'six faces' : 'manual state'
    help = `Check the new ${source} and pose (${poseLabel(pending.pose)}) before resuming.`
  }
  notice(reason + '. ' + help, 'warn')
}

function runningStatus(tracker) {
  const missing = tracker.missing != null
  signal(
    'trackStatus',
    missing ? 'Partial view' : tracker.motion ? 'Checking turn' : 'Tracking',
    missing ? 'warn' : 'good',
  )
  notice(
    missing ? 'Keep a neighboring strip visible so the camera can distinguish turns.' : '',
    missing ? 'warn' : '',
  )
}

function practiceStatus(
  live,
  { practice, scanner, initial, scanning, inspecting, ready, detected, glare },
) {
  function show(label, hint) {
    signal('trackStatus', label, practice.blocked ? 'warn' : ready ? 'good' : '')
    notice(hint, practice.blocked || glare ? 'warn' : '')
  }
  if (inspecting) {
    signal('trackStatus', 'Scan passed', 'good')
    const pose = ready ? 'Visible stickers match.' : 'Show two adjacent faces.'
    notice(
      'Inspect all six faces and set the cube down. Restart if a layer moved.' + (live ? ' ' + pose : ''),
    )
    return
  }
  if (!live) return show('Standby', '')
  if (scanning) {
    const starting = !detected && !Object.keys(scanner.faces).length
    const instruction = starting
      ? 'Slowly rotate the whole cube anywhere in view. Keep the layers fixed.'
      : scanner.message
    return show('Scanning', scanner.feedback || instruction)
  }
  if (practice.blocked) return show('Preview paused', practice.blocked)
  if (practice.tracker?.motion) return show('Checking turn', 'Following a turn…')
  if (ready) {
    const source = initial.source === 'scan' ? 'Live tracking.' : 'Manual state matched.'
    return show('Ready', source + ' Try a turn, or start a trial.')
  }
  const label = detected >= 2 ? 'Checking pose' : 'Finding pose'
  if (glare) return show(label, 'Tilt the cube to move the reflection off the highlighted stickers.')
  if (detected >= 2)
    return show(label, 'Hold a corner in view. Keep the centers and sticker seams on two sides clear.')
  if (!detected) return show(label, 'Show the cube anywhere in the camera view.')
  show(label, 'Tilt toward a corner so two centers and their sticker seams are visible.')
}

export function controls(screen) {
  const {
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
  } = screen
  const video = camera.video
  const live = camera.status === 'live',
    opening = camera.status === 'opening'
  const running = trial?.running,
    done = trial && !running
  const gap = running && trial.gap
  signal('timeStatus', running ? 'Running' : done ? 'Finished' : 'Idle', running ? 'good' : '')
  signal(
    'camStatus',
    live ? 'Live' : opening ? 'Opening' : camera.status === 'error' ? 'Blocked' : 'Offline',
    live ? 'good' : '',
  )
  $('timer').hidden = $('timeStatus').hidden = !trial
  $('camStatus').title = live ? (video.srcObject?.getVideoTracks()[0]?.label ?? '') : ''
  $('timeline').hidden = !done
  $('openArea').hidden = live || !!done
  $('openCam').hidden = opening || done
  $('closeCam').hidden = !opening && !live
  text($('closeCam'), opening ? 'Cancel' : 'Close camera')
  video.hidden = $('overlay').hidden = !live
  const showScan =
    inspecting ||
    (scanning && (live || Object.keys(scanner.faces).length > 0)) ||
    (gap && pending?.source === 'scan') ||
    (live &&
      !trial &&
      initial?.source === 'scan' &&
      !practice.history.length &&
      !practice.blocked &&
      !practice.tracker?.motion)
  $('scanCount').hidden = $('scanBar').hidden = !showScan
  $('orientation').hidden = scanning || (!initial && !trial)
  if (showScan) progress(scanner)
  scanReport(scanner, !!trial?.gap, scanning || (trial ? pending : initial)?.source === 'scan')
  $('tools').hidden = !live
  $('rescan').hidden = !live || (running && !gap)
  $('glare').hidden = !live || !glare
  text($('rescan'), gap && !scanning ? 'Rescan cube' : 'Restart scan')
  text(
    $('detection'),
    !detected
      ? 'Looking for cube…'
      : scanning
        ? visibleCenters + ' · Click a center to correct its color'
        : detected + (detected === 1 ? ' face' : ' faces') + ' in view',
  )
  text(
    $('camMessage'),
    opening || camera.status === 'error'
      ? message
      : gap
        ? 'Reopen the webcam to check a new state.'
        : initial
          ? 'Reopen the camera to check your starting state.'
          : 'Show all six sides in any order.',
  )
  $('edit').hidden = !!trial || opening
  const entryParent = live ? $('settings') : $('launch')
  if ($('edit').parentElement !== entryParent) entryParent.append($('edit'))
  $('warmup').hidden = !!trial || !practice.sequence.length
  text($('warmup'), 'Untimed  ·  ' + practice.sequence.join('  '))
  const losses = $('losses')
  losses.hidden = !live || !!trial || !practice.losses
  text(
    losses,
    losses.hidden
      ? ''
      : 'Untimed tracking interruptions ' + practice.losses + '  ·  Last reason  ' + practice.lastLoss,
  )
  $('drop').hidden = !running || gap
  $('checkpoint').hidden = !gap
  text($('checkpoint'), pending && ready ? 'Resume trial' : 'Manual checkpoint')
  $('checkpoint').className = pending && ready ? 'primary' : ''
  $('save').hidden = !done
  $('review').hidden = !done
  $('tryTracking').hidden = !live || !inspecting
  $('tryTracking').disabled = !live || !inspecting || !ready
  const canStart = live && !!initial && !inspecting && ready
  $('run').hidden = !trial && (!live || !initial || inspecting)
  $('run').disabled = !trial && !canStart
  $('run').className = running ? 'stop' : done || canStart ? 'primary' : ''
  text($('run'), running ? 'Finish' : done ? 'New trial' : 'Start trial')

  if (review) reviewStatus(trial.record, review)
  else if (gap) gapStatus(live, screen)
  else if (running) runningStatus(trial.tracker)
  else practiceStatus(live, screen)
}
