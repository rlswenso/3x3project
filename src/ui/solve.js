import { $, text } from './dom.js'
import { drawTime } from './display.js'
import { releaseVideo, showClip, showReview } from './review.js'
import { Solve } from '../offline/session.js'
import { diagnostics, readAttempt } from '../offline/diagnostics.js'
import { inspect } from '../offline/media.js'
import { HandFrames } from '../offline/hands.js'
import { readLog } from '../offline/record.js'
import { drawCube, setLiveView } from '../view/model.js'

const label = {
  prepare: 'Prepare',
  record: 'Prepare',
  ready: 'Ready',
  running: 'Timing',
  stopping: 'Finishing',
  opening: 'Opening',
  trim: 'Select interval',
  held: 'Recorded',
  analysis: 'Analyzing',
  failed: 'Interrupted',
  review: 'Review',
}

function devices(camera) {
  const select = $('device')
  async function refresh() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const inputs = all.filter((d) => d.kind === 'videoinput' && d.deviceId)
      if (camera.status !== 'live') return
      const track = camera.video.srcObject?.getVideoTracks()[0]
      const current = track?.getSettings()?.deviceId ?? camera.session?.deviceId
      select.replaceChildren(
        ...inputs.map(
          (d, i) => new Option(d.label || 'Camera ' + (i + 1), d.deviceId, false, current === d.deviceId),
        ),
      )
      $('deviceTools').hidden = !inputs.length || !!document.querySelector('main[data-solve]')
    } catch {
      // Enumeration is optional. The default camera is still usable.
      $('deviceTools').hidden = true
    }
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', refresh)
  return { refresh, select }
}

// Reading or writing storage throws when the user blocks cookies in Chrome.
// The switch then lasts as long as the page.
function gatherStored() {
  try {
    return sessionStorage.getItem('gather') === 'on'
  } catch {
    return false
  }
}
function storeGather(on) {
  try {
    sessionStorage.setItem('gather', on ? 'on' : 'off')
  } catch {
    // The checkbox itself still holds the choice.
  }
}

const videoType = (blob) => (blob.type.startsWith('video/mp4') ? '.mp4' : '.webm')
const timeStamp = () => new Date().toISOString().replace(/[:.]/g, '-')
function download(blob, name, extension, stamp = timeStamp()) {
  const link = document.createElement('a')
  link.download = name + '-' + stamp + extension
  link.href = URL.createObjectURL(blob)
  link.click()
  // A video may be saved while the page is busy; give the browser time to take it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

function reviewHint(s) {
  if (s.hint) return s.hint
  const gap = s.log.events.find((e) => e.type === 'gap')
  if (gap) {
    const count = s.blob && !s.edited && s.stats?.suggestions?.reduce((n, step) => n + step.moves.length, 0)
    const hint = count
      ? count + (count === 1 ? ' unverified turn' : ' unverified turns') + ' below the video.'
      : 'Unknown moves stay marked.'
    if (!s.edited && s.stats?.decoder?.stopped)
      return 'Search reached its time limit. Review from ' + gap.atMs + ' ms. ' + hint
    return 'Review from ' + gap.atMs + ' ms · ' + gap.reason + '. ' + hint
  }
  if (s.log.events.at(-1).verified)
    return 'Read the same forward and backward. Check the moves against the video.'
  return 'Check the moves against the video. Final state unverified.'
}

function timingMetrics(s) {
  const el = $('timingMetrics')
  el.hidden = !s.handStats
  if (el.hidden) return
  const { decisionAge, observationInterval, missedPresentations, captureToCallback } = s.metrics.snapshot()
  const rows = [
    s.handFrames
      ? s.handStats.delegate + ' hand detection'
      : s.handStats.interruptedDuringSolve
        ? 'Hand detection interrupted'
        : 'Color fallback',
    decisionAge.n + ' timing checks',
    missedPresentations + ' missed preview presentations',
    s.handStats.replaced + ' pending hand frames replaced',
    s.handStats.expired + s.handStats.late + s.metrics.staleChecks + ' too old',
    s.timer.stats.readyLosses + (s.beforeFallback?.readyLosses ?? 0) + ' Ready losses',
  ]
  if (decisionAge.n)
    rows.push(
      'Check age p95 ' + decisionAge.p95Ms + ' ms',
      'Largest check interval ' + Math.round(observationInterval.maxMs) + ' ms',
    )
  if (captureToCallback.n) rows.push('Capture to preview callback p95 ' + captureToCallback.p95Ms + ' ms')
  text(el, rows.join(' · '))
}

// Beside "Save video" whenever the review actions are shown. Before a recording
// exists, and while an imported video is analyzed, they are not: Diagnostics
// keeps the button then. Moving an element drops its focus, so move it only
// when needed and give the focus back, without scrolling the page.
function placeDiagnostics() {
  const button = $('saveDiagnostics')
  const before = $($('reviewActions').hidden ? 'timingMetrics' : 'saveVideo')
  if (before.nextElementSibling === button) return
  const focused = document.activeElement === button
  before.after(button)
  if (focused) button.focus({ preventScroll: true })
}

function metrics(s) {
  timingMetrics(s)
  placeDiagnostics()
  $('saveDiagnostics').hidden = !(s.handStats || s.media) || !s.savable
  const m = s.media
  $('mediaMetrics').hidden = !m
  if (!m) return
  const rows = [
    m.codec + ' · ' + m.width + '×' + m.height,
    (m.durationMs / 1000).toFixed(3) + ' s of video',
  ]
  if (m.decodedFromMs > 0) rows.push('Video stats from ' + (m.decodedFromMs / 1000).toFixed(3) + ' s')
  if (m.frames && s.stats)
    rows.push(
      m.frames + ' decoded',
      m.fps.toFixed(1) + ' fps',
      'Largest interval ' + m.maxGapMs.toFixed(1) + ' ms',
      m.duplicatePts + ' repeated timestamps',
      s.stats.analyzed + ' analyzed',
      (s.wallMs / 1000).toFixed(2) + ' s processing',
    )
  if (s.refinement) rows.push('Higher resolution · ' + s.refinement)
  const { decoder } = s.stats ?? {}
  if (decoder)
    rows.push(
      decoder.confirmed + ' turns read both forward and backward',
      decoder.searches + ' searches',
      ...(decoder.solved ? [] : ['Final state not solved']),
      ...(decoder.stopped ? ['Stopped at the time limit'] : []),
    )
  const { voided, unpaired, pairs } = decoder?.join?.lost ?? {}
  const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
  if (voided?.total) rows.push(count(voided.total, 'turn') + ' voided by a later loss of the cube')
  if (unpaired?.total)
    rows.push(count(unpaired.total, 'turn') + ' not counted for a known loss of the cube')
  if (pairs?.total) rows.push(count(pairs.total, 'canceling pair') + ' of turns dropped')
  for (const run of decoder?.runs ?? []) {
    if (run.status !== 'timeout' && run.status !== 'no resting view') continue
    const label = (run.span ? 'Span' : 'Pass ' + run.stage) + ' ' + run.direction
    const detail =
      run.status === 'timeout'
        ? 'last report ' + Math.floor(run.covered * 100) + '% · ' + run.frames + ' frames'
        : 'no resting view'
    rows.push(label + ' · ' + detail)
  }
  if (s.stats?.gapFrames) rows.push(s.stats.gapFrames + ' later frames checked for possible turns')
  if (s.stats?.search) rows.push(s.stats.search.pairedFrames + ' with two readable grids')
  if (s.elapsed != null) rows.push('Lift ' + s.method, 'Finish ' + s.source)
  text($('mediaMetrics'), rows.join(' · '))
}

// What New solve would lose. Nothing is asked when this is null.
function discardQuestion(s, saved) {
  if (!s.recording && !s.blob && !s.log) return null
  if (s.phase === 'analysis') return 'Stop the analysis and discard this attempt? Save it first if needed.'
  if (s.hold) {
    if (!s.blob)
      return s.log ? 'Discard this attempt? Save the log first if needed.' : 'Discard this recording?'
    if (!saved) return 'Discard this recording? Save it first if needed.'
    return s.savable ? null : 'Discard this recording? The saved files may not open together again.'
  }
  return 'Discard this attempt and any temporary video? Save the log first if needed.'
}

export function solvePanel(camera, getInitial, render, reset, legacy) {
  // The last pair saved by data gathering. The page cannot see whether a download
  // arrived, so the pair stays until the next recording has started, or until the
  // user releases or discards that video.
  let current, warm, last
  let selection = 0
  // Analyze now and Next solve appear where Finish manually was. They take no
  // click for a moment, so that a fast second click there does nothing.
  let settling
  const main = document.querySelector('main')
  const { refresh, select } = devices(camera)
  const show = (id, visible) => {
    $(id).hidden = !visible
  }
  // The only place that shows what is kept, so the page cannot offer a pair that
  // is gone or hide that one is still there.
  function showKept() {
    show('saveAgain', last && last.blob !== current?.blob)
    text($('privacy'), current?.blob || last ? 'Temporary video · Local only' : 'Local only · No audio')
  }
  function forgetSaved() {
    if (last?.blob === current.blob) last = null
  }
  select.onchange = () => {
    if (current || !select.value) return
    const id = select.value
    camera.close()
    reset()
    camera.resetStats()
    camera.open(id)
  }
  function dispose() {
    warm?.close()
    warm = null
    current?.close()
    current = null
    settling = clearTimeout(settling)
    releaseVideo()
    delete main.dataset.solve
    $('events').replaceChildren()
    text($('privacy'), 'Local only · No audio')
    $('gather').disabled = false
    for (const id of [
      'newSolve',
      'record',
      'startTimer',
      'markTimer',
      'finishTimer',
      'cancelAnalysis',
      'saveRecording',
      'analyzeNow',
      'reviewActions',
      'playLog',
      'clip',
      'trim',
      'clipTools',
      'possible',
      'notation',
      'mediaMetrics',
      'timingMetrics',
      'saveDiagnostics',
      'analysisNote',
    ])
      show(id, false)
  }
  function start(initial, live = false) {
    selection++
    if (!live) warm?.close()
    current = new Solve(initial, render, live ? camera.video.srcObject : null, warm)
    warm = null
    current.hold = live && $('gather').checked
    main.dataset.solve = ''
    setLiveView(null)
    drawCube(initial.state, initial.pose, initial.colors)
    text($('origin'), 'Starting state · Fixed view')
    return current
  }
  // Temporary, for collecting recordings. Kept for this tab only.
  show('gatherSwitch', !legacy)
  $('gather').checked = gatherStored()
  $('gather').onchange = () => {
    const { checked } = $('gather')
    storeGather(checked)
    // A solve that already ended keeps the way it ended.
    if (current?.needsFrames) current.hold = checked
  }
  $('prepare').onclick = () => {
    if (!getInitial() || camera.status !== 'live') return
    start(getInitial(), true)
    render()
  }
  $('importVideo').onclick = () => $('videoFile').click()
  $('videoFile').onchange = () => {
    const file = $('videoFile').files[0]
    $('videoFile').value = ''
    if (file && getInitial()) start(getInitial()).load(file)
  }
  // A slow file read must not replace a newer selection or camera session.
  $('edit').addEventListener('click', () => selection++)
  $('openLog').onclick = () => {
    selection++
    $('logFile').click()
  }
  $('logFile').onchange = async () => {
    const ticket = ++selection
    const active = () =>
      ticket === selection && !current && !getInitial() && !legacy && camera.status === 'closed'
    const files = [...$('logFile').files]
    $('logFile').value = ''
    if (!files.length || !active()) return
    const json = files.filter((f) => /\.json$/i.test(f.name) || f.type === 'application/json')
    if (files.length > 2 || json.length !== 1)
      return text(
        $('camMessage'),
        'Choose one solve log or select diagnostics and the original video together.',
      )
    const [file] = json
    if (file.size > 2 * 1024 * 1024) return text($('camMessage'), 'Choose a JSON file under 2 MiB.')
    let message = 'Could not read this JSON file.'
    try {
      const data = JSON.parse(await file.text())
      if (!active()) return
      if (files.length === 1) {
        message = 'Choose a valid solve log. For diagnostics, select the original video too.'
        const log = readLog(data)
        return start({ state: log.initialState, pose: log.events[0].pose }).review(
          log,
          'Opened saved log · Final state unverified.',
        )
      }
      const video = files.find((f) => f !== file)
      message = 'Could not read this video. Choose an original WebM, MP4 or MOV file.'
      const media = await inspect(video)
      if (!active()) return
      message = null
      const attempt = readAttempt(data, media)
      const s = start(attempt.initial)
      s.imported = true
      s.blob = video
      s.media = media
      s.method = attempt.method
      s.source = attempt.source
      s.trim(attempt.startMs, attempt.endMs)
    } catch (error) {
      if (active()) text($('camMessage'), message ?? error.message)
    }
  }
  $('record').onclick = () => current.record()
  $('startTimer').onclick = () => current.begin(performance.now(), 'manual')
  $('markTimer').onclick = () => current.markLater()
  $('finishTimer').onclick = () => current.finish(performance.now(), 'manual')
  const report = () =>
    new Blob([JSON.stringify(diagnostics(current), null, 2)], { type: 'application/json' })
  $('saveDiagnostics').onclick = () => current && download(report(), 'diagnostics', '.json')
  // The recording itself, not the review player, so that saving works while
  // the analysis runs and does not load the video a second time.
  const saveBlob = (blob, stamp) => download(blob, 'solve', videoType(blob), stamp)
  // Both files of one solve carry the same time, and open together later. Chrome
  // may let only the first download of a click through, so a repeated save asks
  // for the video first: after two clicks both files have arrived.
  function savePair(again) {
    const saveReport = () => download(last.report, 'diagnostics', '.json', last.stamp)
    if (!again) saveReport()
    saveBlob(last.blob, last.stamp)
    if (again) saveReport()
  }
  $('saveRecording').onclick = () => {
    const { blob } = current
    const again = last?.blob === blob
    last = { report: report(), blob, stamp: again ? last.stamp : timeStamp() }
    savePair(again)
    const { stamp } = last
    current.update(
      'held',
      `Downloads requested: diagnostics-${stamp}.json and solve-${stamp}${videoType(blob)}. ` +
        'Check that both arrived. If not, allow multiple downloads in Chrome and save again. ' +
        'This recording stays available until you discard it or the next one starts.' +
        (current.savable ? '' : ' This pair may not reopen.'),
    )
  }
  $('saveAgain').onclick = () => last && savePair(true)
  $('analyzeNow').onclick = () => current.analyze()
  $('saveVideo').onclick = () => {
    if (!current?.blob || current.imported) return
    saveBlob(current.blob)
    text($('notice'), 'Video download requested. Remove video leaves downloaded copies intact.')
  }
  $('cancelAnalysis').onclick = () => current.cancelAnalysis()
  $('remove').onclick = () => {
    if (!confirm('Release this video and keep the replay? Original files are untouched.')) return
    releaseVideo()
    forgetSaved()
    current.blob = null
    current.update('review', 'Video released. The log remains available until New solve.')
  }
  $('newSolve').onclick = () => {
    const analyzing = current.phase === 'analysis'
    // Once an analysis was started, its result may be newer than the saved pair.
    const question = discardQuestion(current, last?.blob === current.blob)
    if (question) {
      if (!confirm(question)) return
      forgetSaved()
    }
    const reuse = !analyzing && current.start == null && !current.log && current.epoch == null
    dispose()
    if (!reuse) reset()
    else render()
    if (camera.status === 'live') {
      refresh()
      if (!legacy) warm = HandFrames.warm()
    }
  }
  window.addEventListener('pagehide', () => {
    selection++
    last = null
    warm?.close()
    if (current) {
      dispose()
      reset()
    } else showKept()
  })

  function standby() {
    const initial = getInitial()
    show('prepare', !legacy && initial && camera.status === 'live')
    show('importVideo', !legacy && initial)
    show('openLog', !legacy && !initial && camera.status === 'closed')
    if (legacy) return
    showKept()
    show('tryTracking', false)
    show('run', false)
    if (initial) {
      text($('trackStatus'), initial.source === 'scan' ? 'Scan passed' : 'Manual state')
      text(
        $('notice'),
        'Inspect all six faces. Restart if a layer moved. Prepare a solve or open a local video.',
      )
    }
  }
  // A candidate start runs dimmed until the lift is confirmed, or back to zero.
  const pending = () => current.phase === 'ready' && current.since != null
  function drawClock() {
    drawTime(current.clock(performance.now()), pending())
    $('timer').classList.toggle('pending', pending())
  }
  function draw() {
    const s = current
    const live = camera.status === 'live',
      running = s.phase === 'running'
    const review = s.phase === 'review',
      trim = s.phase === 'trim',
      held = s.phase === 'held'
    const before = s.needsFrames && !running
    const preview = (review || trim) && !!s.blob
    const recorded = !!s.blob && !s.imported
    main.dataset.solve = s.phase
    if (s.needsFrames && s.epoch != null) last = null
    // While a solve is being finished, its ending is already decided.
    $('gather').disabled = ['stopping', 'opening', 'trim'].includes(s.phase)
    for (const id of [
      'prepare',
      'importVideo',
      'tryTracking',
      'openArea',
      'openLog',
      'overlay',
      'scanBar',
      'scanCount',
      'rescan',
      'tools',
      'deviceTools',
      'edit',
      'warmup',
      'losses',
      'run',
      'checkpoint',
      'save',
      'drop',
      'centers',
    ])
      show(id, false)
    show('closeCam', live)
    show('camera', live)
    text($('camStatus'), live ? 'Live' : 'Offline')
    show('clip', preview)
    show('clipTools', preview)
    show('trim', trim)
    show('analysisNote', !preview && !live)
    text($('analysisNote'), review ? 'Video unavailable · Replay from log' : s.hint)
    show('timer', s.needsFrames || s.elapsed != null)
    show('timeStatus', s.recording)
    text($('timeStatus'), '● Recording')
    $('timeStatus').className = 'stop'
    text($('trackStatus'), pending() ? 'Starting…' : label[s.phase])
    $('trackStatus').className = s.phase === 'ready' ? 'good' : s.phase === 'failed' ? 'warn' : ''
    show('record', before && !s.recording)
    $('record').disabled = !s.matched
    show('startTimer', before && s.epoch != null)
    $('startTimer').disabled = !s.matched
    show('markTimer', before && s.epoch != null)
    show('finishTimer', running)
    show('cancelAnalysis', s.phase === 'analysis')
    show('newSolve', !['running', 'stopping'].includes(s.phase))
    text($('newSolve'), review || s.log || s.phase === 'analysis' ? 'New solve' : 'Cancel')
    show('saveRecording', held)
    $('saveRecording').disabled = !s.kept
    show('analyzeNow', held)
    if (held) text($('newSolve'), 'Next solve')
    if (!held) settling = clearTimeout(settling)
    else if (settling === undefined)
      settling = setTimeout(() => {
        settling = null
        render()
      }, 400)
    $('analyzeNow').disabled = $('newSolve').disabled = !!settling
    text($('analyze'), s.hold ? 'Use these times' : 'Analyze')
    show('notice', true)
    const hint = review ? reviewHint(s) : s.hint
    const warning = s.warning || ''
    text($('notice'), warning && warning !== hint ? warning + ' ' + hint : hint)
    $('notice').className = s.warning || (s.hint && review) ? 'warn' : ''
    show('orientation', !running)
    show('timeline', review)
    show('events', review)
    show('review', review)
    show('playLog', review)
    show('reviewActions', review || (recorded && !held))
    show('saveSolve', review)
    show('editMoves', review)
    show('notation', review)
    show('retry', review && s.blob)
    show('backToReview', trim && s.log)
    show('retime', review && s.blob && s.media)
    show('remove', review && s.blob)
    show('saveVideo', recorded)
    show('possible', review && s.blob && !s.edited && s.stats?.suggestions?.length)
    show('resumeAt', review && s.blob && s.log.events.some((e) => e.type === 'gap'))
    if (preview || review) showClip(s)
    if (review) showReview(s)
    if (running) $('clip').pause()
    metrics(s)
    drawClock()
    showKept()
  }
  return {
    get current() {
      return current
    },
    draw,
    drawClock,
    standby,
    refreshMetrics() {
      if (current?.needsFrames && $('details').open) timingMetrics(current)
    },
    cameraChanged(status) {
      selection++
      if (status === 'live') {
        refresh()
        if (!legacy && !current) warm = HandFrames.warm()
      } else {
        warm?.close()
        warm = null
        show('deviceTools', false)
        if (current?.needsFrames) current.interrupted()
      }
    },
  }
}
