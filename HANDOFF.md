# 3×3 project handoff

**Latest checkpoint, 25 December 2026, 12.48 PM trial.** Read [the Cursor handoff](CURSOR_HANDOFF.md) for the automatic 35.046 s attempt. The saved log and diagnostics agree. Ready had zero losses. The first gap started at +47 ms and both searches stopped at +697 ms. There were zero confirmed or suggested turns. This trial supplied screen recordings and two JSON files. The camera WebM from the earlier trial belongs to a different solve.

**Earlier checkpoint, 25 December 2026, first paired camera recording.** See the [paired replay measurements](docs/verification.md#first-paired-camera-original), [review guide](docs/usage.md#reopen-a-recording) and [next trial](docs/reconstruction.md#after-the-first-paired-original). The original 5.980 s marked interval was recorded successfully. Timing replays detect lift and placement, with some Ready interruptions. The original file and diagnostics reopen together. Four turns are proposed, zero confirmed. No script is encoded in the search. Check top/front and the performed sequence independently before interpreting them. Prioritize visibility through pickup and registered side strips. Preserve uncertainty in the replay and keep original recordings out of this folder.

**Earlier checkpoint, 25 December 2026, 11.31 AM cabled iPhone run.** Continue in this workspace. All Git and GitHub actions, including inspection, belong to the user. Keep every clip, frame and inference local. No hosted model was enabled. The [local processing decision](docs/reconstruction.md#decision-after-the-two-cabled-phone-trials) explains why and gives the next experiment. Older live-recognition plans below are historical.

The [screen replay measurements](docs/verification.md#second-cabled-phone-attempt) separate the first attempted pickup from the later manually started 29.381 s interval. The new timer detects that first pickup and return in multiple local replays. GPU startup now uses generated frames while scanning, with CPU fallback and a bounded queue. Check [timing](docs/timing.md) before changing the gates. These are repeated measurements on the same screen capture with simulated startup. No physical endpoint accuracy is established. Six sampling schedules agreed with the displayed scan.

**Blocker for complete move logs.** The latest [analysis](docs/engine.md#later-29381-s-attempt) still confirmed zero moves. It lost the second face during pickup. Only 30 of 891 sampled later images supplied two readable grids. Splitting incompatible sightings exposed seven possible opening turns. Never promote these suggestions to logged moves without evidence. The immediate priority is a matched local **Save video** and **Diagnostics → Save diagnostics** from Review, with an independently known short script, before another natural solve. Compare pickup coverage and timing with the [operator commands](docs/verification.md#second-cabled-phone-attempt). A screen capture cannot resolve whether the actual camera file lost pictures. No user video or generated crop belongs in the project.

**Cabled iPhone follow-up, 25 December 2026.** Read the [attempt summary](docs/verification.md#cabled-phone-follow-up) for the latest scanner, desk timing and pickup results. After a loss the worker now searches later views for [unverified suggestions](docs/engine.md#looking-for-turns-after-a-gap). These require review and never automatically fill the log. The supplied screen replay still yielded no confirmed move before the gap. Collect a camera original using the optional local **Save video** control only at the user's direction.

**Update on 25 December 2026.** The [recording checkpoint](docs/verification.md#recording-checkpoint) is implemented and ready for Chrome hardware trials. See the [current guide](docs/usage.md), [timing evidence](docs/timing.md), [offline engine](docs/engine.md) and [physical test plan](docs/reconstruction.md). The text below preserves the earlier handoff and its then-current live baseline. Physical reliability and timer accuracy are still open.

**Decision on 24 December 2026.** Scan a physical cube, record and time the solve locally, then reconstruct it from the recording. The first development priority is a trustworthy scrambled starting state. The app on disk still implements the earlier live tracking experiment.

## Prompt for a future tab

```text
Read HANDOFF.md and its latest checkpoint links first. I handle all Git and GitHub operations personally. Keep all footage and processing on this Mac. Continue the recording-first Chrome implementation. Preserve the scanner, manual controls, local recording, review, replay and log format. No live move tracking or hosted inference.

If I provide a camera original and diagnostics, run the three local replay commands in docs/verification.md. Compare the actual video timestamps, preview and detector delays, hand evidence and first missing sticker view. Next aim for a fully evidenced pickup and short known script. Confirm layer, direction and amount against independent moves. Test occlusion and invisible reversals. Keep unresolved spans open and suggestions separate. Recheck timing on both camera setups. Separate measurements from screen replays and synthetic tests. Update the docs with results and limitations.
```

## Where to start

Use the workspace root containing `server.js`, `src/`, `tests/` and `operator/`. New instructions from the user take precedence. This handoff gives the agreed direction. [README](README.md), [contributor guide](CONTRIBUTING.md), [usage](docs/usage.md) and [experiment notes](docs/experiment.md) describe the **current live build**. Retain those baseline instructions while that build exists. Archived plans are historical.

- The user handles **all Git and GitHub actions**, including inspection. Leave Git, the index, branches, remotes and GitHub alone. Give guidance if asked. Work directly with the project files and preserve existing edits.
- Primary setup is Chrome on a MacBook Pro with an ordinary 3×3. There are two cubes, two lighting setups, an iPhone 17 and a physical timer for comparison. No smart cube required.
- Keep the [interface](docs/design.md) minimal, unbranded and reminiscent of macOS Terminal. No logo, fixed alignment box or 8-bit theme. Support free movement across the frame, targeted retries and clear feedback. Keep detailed diagnostics collapsed.
- Maintain small, readable modules, ESLint, Prettier, regression tests and an evidence log. Keep the project runnable locally. Defer coaching, accounts, rankings, hosting, phone-only operation and automatic solved-state stopping.

## Run and verify

Use Node 22 or newer. The app needs no build or runtime install. Reuse the local server if it is already running. Otherwise run this from the workspace root and open [localhost:4173](http://localhost:4173) in Chrome.

```sh
node server.js
```

Install development dependencies with `npm ci` only if needed. Run these separately so timing measurements do not compete.

```sh
npm run check
node --test tests/logo.test.js tests/scan-model.test.js tests/scan-video.test.js
npm run lighting
npm run scan:stress
SCAN_SEED=84203 npm run scan:stress
npm run chrome
node operator/score.mjs operator/trials.csv
```

The Chrome harness starts a separate loopback server and uses a generated stream. It cannot measure camera optics or grant real permission. The [verification record](docs/verification.md) covers the older timing, speed and obstruction sweeps. Keep software checks, repeated sampling of one clip and independent physical trials separate.

### Baseline rerun for this handoff

| Check | Result |
|---|---|
| Node 26.3.1 | Lint and formatting passed. 187/187 tests passed. |
| Chrome 159.0.8154.113 | Generated 640×360 stream passed the pose, move, gap, recovery, open-gap finish and separate regrip checks. |
| Generated lighting sweep | 27/27 exact, zero wrong or incomplete. |
| Generated stress, seed 61819 | 22/24 exact, two incomplete, zero wrong accepted. |
| Generated stress, seed 84203 | 21/24 exact, three incomplete, zero wrong accepted. |
| Independent physical results | Blank observer template, 0/41 executed. Physical scanner accuracy, timing, recording quality and offline reconstruction remain pending. |

## First checkpoint — reliable six-face scan

1. Exercise the real path from pixels through [detect](src/vision/detect.js), [patch sampling](src/vision/patches.js), [registration](src/scan/model.js), [repeated readings](src/scan/readings.js), [scanner](src/scan/scanner.js) and [assembly](src/scan/assembly.js). Feed `Scanner.read(faces, nowMs, data)` changing images. Keep reference facelets and expected actions outside production code.
2. Record numeric rejection reasons for missing geometry, rejected center samples, clipping, occlusion, color ambiguity, unstable observations and orientation conflicts. The current center sampler already checks four perimeter strips. Test whether thin blue print plus a few clipped pixels defeats that fallback. The footage alone cannot identify the failed branch.
3. Extend [logo tests](tests/logo.test.js) beyond opaque squares and repeated readings. Vary logo shape, color, position, scale, roll, exposure, motion and lighting. Include a plain white control, colored centers, real reflection patterns, fingers crossing the rim and two faces meeting at a seam. Never assume a logo means white. Reject combinations that merge rows from adjoining planes into a fictitious face.
4. Accept user scrambles. Show all sides continuously with layers fixed. Combine reliable partial readings across views and calibrate from measured centers. Distinguish white/yellow, red/orange and blue/green. Keep uncertain stickers unknown and ask for the specific missing view. The current stable reading needs at least four observations spanning 90 ms. Treat thresholds as testable choices.
5. Require six distinct centers, nine of each color, unique edges and corners, valid twist and flip sums, matching parity and one consistent assembly. Let the solver inspect the result before arming. Freeze an independent copy of the accepted state. Verify the cube still matches it on the desk and establish the starting orientation separately. Regrips are allowed. Resolve any suspected layer change before timing.

**How to judge the change.** Compare all 54 positions to an independent transcription or verified scramble. A reachable state can still be wrong. Report exact, wrong accepted and incomplete counts with denominators, targeted retries, full restarts, manual corrections, total scan time including retries and validation time after the final face. Keep a fresh unseen seed for comparison. Investigate every wrong acceptance. Never trade wrong readings for a higher completion rate.

For physical testing, start around 30–45 cm from the camera with seams visible. Present a solved control and a known mixed state in free motion. Repeat the same states with both cubes and both lighting setups, changing one factor at a time. Compare the scan transcription before any turn. The old `Ready` signal is a separate tracking measurement.

## What the screen recordings established

These are local observations from different builds on 24 December. Times are relative to each clip. Screen captures contain overlays, compression and repeated presentations. No recording or machine-specific temporary path is needed for this handoff.

| Clip, local time | Evidence |
|---|---|
| 7:16 PM | Orange was read as red, a scan stalled at five faces and cool colors reflected toward white. Some cubes spanned roughly 60 pixels in the analysis image. An assisted comparison used manual center samples. |
| 9:31 PM | A scan passed near 17 s. At 26 s the physical cube showed yellow above red while the model showed white above red. The model also held still through visible translation. |
| 10:04 PM | A candidate crossed a physical edge. The white logo interfered with sampling. A trial opened a gap at +161 ms. Later software replay improved those cases, but pickup still lost the turn. |
| 11:14 PM, Chrome | A missed presentation opened a gap at +709 ms before pickup. A revised, controlled replay with one callback withheld recovered the first `L'` and lost the next turn. The move history was never independently scored. |
| 11:29 PM, Chrome | Glare marker on the white logo at 6.65 s. Six faces accepted at 16.89 s. From 21.30–26.80 s the stationary desk view showed 11 Ready windows totaling 3.26 s, longest 0.76 s. At 29.925 s an apparent whole-cube rotation triggered “Possible slice or wide turn”. Preview stayed frozen through the end at 37.73 s. No timed trial started. |

**Key distinction.** The scanner latches its result. [Preview](src/tracking/preview.js) then runs untimed detection and can change the starting state. One speculative veto from [the live tracker](src/tracking/tracker.js) can block that preview indefinitely. The last clip shows a preview failure after acceptance. It does not establish an incorrect final scan or a particular camera fault.

## Target workflow after the scanner checkpoint

| Phase | Intended behavior |
|---|---|
| Scan | Require a fresh full scan per attempt. Allow a clearly labeled manual reference state only for experiments. Show the assembled cube for inspection. |
| Prepare | With the cube down and both hands visibly resting, start temporary local video capture. Indicate recording. Signal Ready after stable dwell and successful recorder startup. |
| Start | Use the observed hand lift from the armed position as timer zero. Disappearing hands do not establish a lift. Keep the lead-in for orientation and pickup. |
| Solve | Show a prominent timer, recording status and optional preview. Run only capture and lightweight timing detection. No live move recognition or animated cube. Keep time through missed observations. |
| Finish | Stop timing and recording on the first qualified cube set-down after pickup. Keep the camera preview open. A set-down does not verify a solve. Preserve elapsed time if recording or reconstruction fails. |
| Analyze | Decode locally using video timestamps, reconstruct the sequence and flag uncertainty. Show progress and allow cancellation. |
| Review and save | Step through the 3D replay. Allow review of ambiguous regions beside the temporary clip. Save the confirmed log and remove the temporary recording. Offer retry or explicit discard on failure. |

The precise set-down rule needs a physical test. Try detecting table contact followed by stable placement and release, and timestamp the initial contact once confirmed. Compare against a bounce, hovering, a mid-solve rest, an occluded release and a dropped cube. Keep a labeled manual finish fallback. Never wait for solved colors or use the last turn as the timer endpoint.

### Code boundaries to preserve or change

- [Session coordinator](src/app.js) currently gates Start on `fresh()`, creates a `FreeTracker`, sends camera loss to a live gap and closes the camera at Finish. Separate scanner, recording, timer and review lifecycles explicitly. Preserve current tests as a baseline and update those that encode intentionally changed behavior.
- [Camera](src/camera.js) requests video only, ideally 1280×720 at 60 fps. Use the original video stream for recording. The analysis canvas is capped at 640 pixels wide. A skipped preview callback need not mean missing recorded frames. Check decoded timestamps and actual cadence.
- Use a monotonic clock. Map video presentation times to the observed lift and set-down on that clock. Exclude pre-start footage from elapsed time. Test recorder startup delay, final chunk delivery, variable frame rates, missing intervals and timestamp offsets. Preserve original timing when importing slow-motion footage.
- Keep temporary video on-device, audio off, diagnostics image-free and recording clearly indicated. Bound storage and handle errors. Never upload footage, add it to the project or collect additional development video without separate consent. Delete only app-owned temporary data. Leave user originals intact. Test denial, disconnect, close, navigation, late grants, cleanup and reopen. Stopping a recording leaves the preview running. Explicit close or navigation releases every owned track.
- [Server](server.js) is a loopback-only static allowlist with a restrictive content security policy. New module directories, workers or a local service may require deliberate changes. Preserve [server isolation tests](tests/server.test.js). Keep observer answers, tests, media and private files inaccessible.

### Offline reconstruction experiment

After the scanner checkpoint, test the decoder on generated clips and user-provided original files with independently known starts before integrating automatic timing. A known starting state is useful input. Expected moves, scripts, execution deviations and scoring belong exclusively to the observer.

1. Begin with no motion, a regrip alone, a visible outer turn, its inverse, a half turn and two consecutive turns. Include a mixed state, blurred frames, a missing interval, partial grips and an unsupported slice or wide turn. Then run longer sequences.
2. Estimate rigid pose independently of layer motion. Reuse [pose estimation](src/tracking/pose.js), [surface fitting](src/tracking/surfaces.js) and [pixel evidence](src/tracking/evidence.js) where measured results support them. Mask occluded stickers. Compare a bounded set of plausible histories using earlier and later observations, including no turn and regrip alternatives. Revisit uncertain windows at full resolution. Benchmark against the existing forward tracker on identical input.
3. Confirm layer, direction and amount only when the evidence distinguishes them. A verified endpoint can prune alternatives. It cannot prove the route. A hidden back turn or covered `R R'` may be unrecoverable. Leave an explicit gap, even if the same state reappears. Label user corrections separately from camera confirmations.

The stack remains open. Start by comparing local browser decoding and workers with a small local helper using native video decoding or Python/OpenCV. Measure Mac CPU, memory, timestamp fidelity, supported input formats, setup burden and wall time per second of video. Investigate hardware acceleration if profiling supports it. Keep the existing native JS and Canvas interface where useful. No processing-time promise has been validated.

### Replay and notation contract

[Cube math](src/cube.js) uses 54 letters in `URFDLB` order, face-on row major with B above U, F above D and U above every other side. The current palette order is white, red, green, yellow, orange, blue. Arbitrary color schemes need separate validation. Outer turns use fixed centers, primes and half turns. A regrip changes one of 24 poses without permuting the puzzle. Keep layer names stable when the camera view changes.

Reuse [replay](src/trial.js) and [the 3D view](src/view/model.js). Save only `{ elapsedMs, initialState, events }`. Use ordered solve-relative integer `atMs` values. Emit an initial pose at zero, confirmed moves and pose changes, gaps linked by `lastConfirmedIndex`, recoveries with full state and pose, and a finish with source and verification at elapsed time. Build the offline log in event order. The current `Trial.finish()` hardcodes a manual unverified stop and `observe()` ignores post-finish input.

Test forward and backward stepping across an explicit checkpoint jump, same-state recovery and finishing with an open gap. In the last case show the full elapsed time and last confirmed state. Never animate a guessed path. Replay completeness and final-state verification are independent.

## Hardware comparisons and decision rules

- Compare the MacBook camera, iPhone 17 via [Continuity Camera](https://support.apple.com/en-us/102546) and original iPhone clips. Test native 1080p60 and 1080p120 slow motion in diffuse light with a stable elevated oblique view. [Apple’s recording modes](https://support.apple.com/en-us/125089) do not establish Chrome delivery. Check actual decoded cadence, repeated frames, exposure blur, sticker size and hand coverage. Match the scripts and vary one condition at a time. Keep synchronized dual cameras optional.
- Reuse [operator scripts](operator/scripts.md) and [scoring guidance](operator/README.md). Mark execution deviations before looking at results. Keep the blank template unchanged. The original target was ≥9/10 exact eight-action sequences at each of roughly 1 turn/s, 2 turns/s and natural speed, zero wrong commitments or false recoveries and correct handling of all six deliberate trials. A gap costs exactness. Score turns and regrips separately, gaps per 100 turns and achieved speed. Do five natural solves and mark unavailable independent histories unverified.
- Adapt the live protocol explicitly. The injected callback stall in D04 needs a real missing-video counterpart. The legacy 150 ms p95 live frame-to-model gate cannot score offline reconstruction. Report capture continuity, timing errors, coverage, exactness and total post-solve processing time separately. Keep the old scorer for its original purpose.
- Run 20 paired starts and stops with the physical timer. Observe the display and app events on a common timeline. Estimate start from advancing readings and stop from final elapsed time. Report signed and absolute errors with frame and display uncertainty. Pad contact and cube set-down are different events. Measure that offset separately. With only elapsed totals, leave endpoint errors unverified.

Prior art for fresh research includes [solve.vision](https://solve.vision/), which reports reconstructions from known scrambles, and the [CubeHands discussion](https://www.reddit.com/r/ChatGPT/comments/1yq5xh2/i_used_63_astra_to_analyze_a_277second_rubiks/), whose author already had the 34 moves. Treat these as context. Neither validates this implementation or authorizes sending any footage elsewhere.
