# How the offline recognizer decides

[Reconstructor](../src/offline/reconstruct.js) analyzes a clip after timing ends. It reuses the pixel detector, camera geometry and sticker probes. The live recognizer runs only as a baseline in the comparison below. **The offline path can produce a partial replay.** Start with an independently checked cube, steady light and a clear view of adjacent faces. Keep the layers fixed until timing begins.

## Inputs, clock and replay

The [worker](../src/offline/worker.js) uses a canvas with a longest side of at most 640 pixels on the first pass. The engine receives RGBA and each picture's presentation time in milliseconds. It retains numeric evidence between pictures. It never needs the intended moves. A complete timer interval and the initial 54 stickers are required. The scan palette and an initial pose hint are optional.

- Match the visible stickers to the starting state using the final 400 ms of lead-in or the first 120 ms of the solve. The nearest pose uses the hint for hysteresis. This verifies only the visible subset. Without a match the initial event has source `unknown`, a display orientation and an immediate gap.
- Skip repeated timestamps, reject backwards time and flag recorded intervals over 120 ms. A missing preview callback alone has no bearing on this decision. A shorter hole can still hide motion. At the end, post-roll can confirm a crossing already seen during the solve. It cannot start a new turn.
- Timestamp moves at measured alignment, rounded to integer milliseconds relative to lift. A later frame can confirm the decision. Only elapsed time, initial state and ordered events belong in the log. The finish is always unverified. Post-solve processing never extends elapsed time.
- An unresolved interval yields a gap from the first doubtful evidence. A subsequent matching view cannot establish what occurred during cover. The engine can accept an independently supplied full manual checkpoint with its timestamp and pose if the visible pixels agree. Review can request a reanalysis at this checkpoint. Without a checkpoint the gap stays open through finish. [Replay](../src/trial.js) preserves the gap even after a same-state recovery.

## Evidence and uncertainty

[Pose estimation](../src/tracking/pose.js) tests the intact cube first. A regrip requires at least 55° of travel from the anchor, a different discrete pose and 60 ms of settling. If a turn starts immediately, a later independently aligned endpoint can confirm the new orientation. It changes orientation alone. During a brief center obstruction outside the initial desk exception, [rigid continuation](../src/offline/center-bridge.js) requires agreement on at least 14 non-center stickers with measured positions across adjacent faces. The observations must rule out all 18 single outer turns. Reacquire direct support within 120 ms before tracking a turn. A hidden strip, a sustained single face or missing confirmation can leave a gap.

At the start, if the regular lead-in has no recent match, two [desk exposure checks](timing.md) at least 24 ms apart in the final 120 ms before lift can verify the starting projection. Both measurements must agree to within 3°, 0.10 sticker widths and 4% in scale. No such check can recover a lost state or identify a turn.

At the first timed observation a partial grid can suppress one center. For at most 120 ms the unchanged projection can bridge that loss using at least 13 measured non-centers, at least five per side, four agreeing votes per sticker and no supported alternative turn or stronger motion explanation. The center must return before motion. During the first 750 ms two complete grids that still align with the original projection within 0.10 sticker widths can resolve disagreements between sparse probes and wider color samples. Each grid needs at least eight agreed colors, both centers are mandatory and every classified sticker must agree. The `stationary` counter records these additional checks. They cannot interrupt an active trajectory or fill a gap.

A hand across an edge can erase the second complete grid while leaving both centers and several rows visible. In that case the engine compares a fresh fit with a small displacement estimated from the previous view and the current sticker centroids. Each frame must still support at least 13 stickers including 10 measured positions, with three or more positions on each of two faces. Visible centers must agree. A color conflict at a measured, unobscured position rejects the fit. A sticker without an independent centroid needs all five projected samples to agree before it can rule out a hidden turn. The surviving observations must exclude every single outer turn, and a better supported moving strip vetoes the fit. This check cannot establish the initial orientation, close a gap or confirm an active turn. The diagnostic counter `gripFrames` counts frames accepted this way.

[Trajectory search](../src/offline/trajectory.js) scores both directions of each of six layers against [projected sticker colors](../src/tracking/evidence.js). It estimates drift from stationary stickers. Slice, wide and whole rotations compete with the outer turns. Each hypothesis retains the cheapest monotone progression ending in each 15° bin through 180°, with local 5° refinements. That bounds the active search to 144 paths per frame before pruning. The score accumulates the fraction of mismatched probes plus 0.15 times that fraction on the moving layer. A strong rival can rule out an otherwise plausible move.

Slow turns can drag the estimated camera orientation before the layer changes colors. When the fit is poor, try excluding each possible turning layer from the stationary stickers. If only the rotating face has a good grid, its center lies on the rotation axis. That center can suggest a translation of at most half a cubie without changing the camera orientation. Both proposals require an improvement in pixel agreement and face the same competing trajectories.

Each quarter arc needs two distinct intermediate angles, including one between 30° and 60°, with an advantage over the alternatives. A measured endpoint needs independently aligned stickers and a distinguishable state. Keep it tentative until three or more aligned views span 165 ms or a distinct new layer trajectory wins against continuation. This lets the second arc of a half turn disambiguate its first quarter. A sufficiently long pause can still split a half turn. These settings are experimental.

The first few degrees of a different layer can disrupt alignment before its direction is clear. For up to 165 ms, retain the preceding measured crossing if its angle remains a viable trajectory. An ambiguous view resets the settling time and vote count. A turn still requires the same evidence to be confirmed.

The search resolves one layer and a possible following onset at a time. It cannot reliably recover simultaneous layers, long overlaps with regrips, unobserved intermediate positions or fast covered pickup. Severe blur can force a gap. The engine never fills gaps by assuming the solve ended successfully.

## When more pixels can help

If a thin strip is ambiguous at 640 pixels, the worker can decode the same local recording once more at up to 1280 pixels on its longest side. There is no upscaling. The [selection rules](../src/offline/refine.js) require a verified start and a single open gap specifically due to insufficient evidence for a unique turn. Explicit coverage loss, suspected unsupported motion, an unresolved finish, or a requested recovery checkpoint preclude this retry. The input must have at least 960 pixels on its longest side. The decoded interval, including all pictures after the gap, must have distinct timestamps and no interval exceeding either 75 ms or 1.75 times the mean interval. Both passes must have matching timing summaries, including the first decoded position on a [partial read](media.md).

The worker compares frame counts, timing bounds and cadence statistics across decodes. The larger pass must reproduce the initial state, all prior events including exact timestamps and orientations, and the same finish. It must have at least as many matched and analyzed frames and supply a new measured turn within two seconds after the gap begins. It must finish with zero gaps and zero recoveries. Any mismatch or retry failure keeps the first log intact. A retry adds a second decode and can process up to four times as many pixels per frame. These checks cannot detect every lost or repeated camera picture.

## Evidence on 25 December 2026

Run these separately from other checks.

```sh
node --test tests/offline-reconstruct.test.js tests/offline-refine.test.js tests/offline-pickup.test.js
PICKUP_SWEEP=1 node --test tests/offline-pickup.test.js
node tests/offline-sweep.mjs
OFFLINE_SEED=399231 node tests/offline-sweep.mjs
FREE_CADENCE=1 OFFLINE_SEED=94519 node tests/offline-sweep.mjs
for seed in 725311 93133 168372
do
  REFINE_SEED=$seed node --test tests/offline-refine.test.js
done
```

All 14 [generated recognizer tests](../tests/offline-reconstruct.test.js), four [resolution tests](../tests/offline-refine.test.js) and three [pickup tests](../tests/offline-pickup.test.js) passed. They include three-axis regrips, a turn immediately following a regrip, blur, a brief covered center, missing video, unsupported turns, recovery, timestamp handling and a hidden back turn.

[The sweep](../tests/offline-sweep.mjs) feeds both recognizers identical uncompressed 640×360 frames. Each trial starts mixed, with variable direction and amount, translation, sensor noise and small timing jitter. The first two seeds use five outer actions per trial, with each action ending exactly on a sampled frame. This favors recognition. The last seed uses eight actions with variable duration and endpoints independent of the sampling clock. There are no hands, regrips, pickup, timing detection or encoding in the sweep.

| Seed | Nominal turns/s | Offline exact / wrong / incomplete | Forward exact / wrong / incomplete |
|---|---:|---:|---:|
| 857271 | 3 | 8 / 0 / 0 | 7 / 0 / 1 |
| 857271 | 5 | 7 / 0 / 1 | 4 / 0 / 4 |
| 857271 | 6 | 8 / 0 / 0 | 8 / 0 / 0 |
| 399231 | 3 | 8 / 0 / 0 | 8 / 0 / 0 |
| 399231 | 5 | 8 / 0 / 0 | 5 / 0 / 3 |
| 399231 | 6 | 8 / 0 / 0 | 7 / 0 / 1 |
| 94519 | 1 | 4 / 0 / 0 | 3 / 0 / 1 |
| 94519 | 2 | 4 / 0 / 0 | 4 / 0 / 0 |
| 94519 | 4.5 | 3 / 0 / 1 | 2 / 0 / 2 |

Exact requires the entire sequence and no gaps. An incorrect or extra commitment counts as wrong even if a gap follows. These are development seeds. At one turn per second on seed 94519, the offline engine initially recovered one of four sequences. The drift and crossing changes above brought this to four. At 4.5 turns per second a missed alignment between layers still caused a gap.

The first two seeds each totalled 37.56 s of generated video. Before the edge grip change, Node 26.3.1 spent about 5.09 s and 5.29 s respectively inside offline analysis, including early exits after loss. The variable-duration trials took about 8.57 s for 60.83 s of generated video. This excludes decoding, frame generation, any second pass and browser work. These timings cannot predict end-to-end processing on camera footage.

### Paired resolution comparison

Each trial used two outer actions and exact sampled endpoints. A renderer produced 1280×720 frames with varied angles, translation, seam widths and a blue mark on the U center. Each low-resolution frame averaged the same picture in 2×2 blocks. At 640×360 the nominal side of a cube ranged from 28 to 76 pixels. Both passes ran for every comparison, including trials the worker would skip.

| Seed | 640 exact | 1280 exact | Retries accepted | Selected exact | Selected wrong | Selected incomplete |
|---|---:|---:|---:|---:|---:|---:|
| 725311 | 24 | 24 | 0 | 24 | 0 | 0 |
| 93133 | 23 | 24 | 1 | 24 | 0 | 0 |
| 168372 | 20 | 23 | 3 | 23 | 0 | 1 |

The policy recovered four additional sequences in 72 trials. Separate controls include a larger image losing a valid smaller-scale track, a conflicting orientation or prefix, a 198 ms interval, full cover, an instantaneous endpoint change, a slice and a wide turn. The policy retained the first log in all of these controls. The comparison omits camera optics, compression, browser scaling and real hands.

### Local screen-capture replay

A supplied screen recording was sampled locally into a 640×360 crop with overlays, compression and repeated pictures. The scanner assembled a state at 10.575 s without an independent transcription. For a manually selected interval from 24.700 to 28.400 s the engine matched 43 successive views through 26.092 s. It opened a gap at 26.125 s (+1,425 ms), with no committed moves or regrips. The largest sample interval was 41.7 ms. The fitted single grid then had only one matching sticker, followed by no detected grid and weak single-sided fits. Later views agreed with parts of the starting state. They could not resolve the missing path.

This is a diagnostic replay of one resampled screen clip. It cannot establish the correct scan, movements, timing endpoints or physical camera performance. No additional footage was recorded. The next physical check needs the original camera stream with a known start, matched pickup and an independent move record.

### Early pickup loss on the reported iPhone attempt

The screen showed a gap about 40 ms after lift and no recorded moves. For a separate local replay of the preview, the scanner produced a mixed state at 11.550 s. The estimated start was 28.590 s, with a 23.337 s timed interval. The crop followed the change of preview layout. One artificial sample at the 28.680 s extraction boundary repeated the previous layout through the new crop and was excluded from both runs. These are observations of a compressed display recording. The original camera frames and independent move history were unavailable.

At 28.625 s, 15 stickers including both centers still agreed in the fitted view. The pixel mismatch exceeded the resting threshold. Only one grid was detected. Several subsequent views had one or two strongly disagreeing projected cells without corresponding sticker centroids. The recognizer started looking for a turn prematurely. The edge grip check kept following the visible body until the evidence deteriorated. At 640×360 no grids were detected from 28.875 through 29.158 s.

| Local replay of the same attempt | Original matched frames | Revised matched frames | Original gap onset | Revised gap onset |
|---|---:|---:|---:|---:|
| 640×360 | 1 | 13 | +35 ms | +252 ms |
| 1280×720 | 2 | 5 | +60 ms | +110 ms |

**Neither size yielded a confirmed move before the gap.** Sampling alternate display frames at 640×360 put the revised gap at +185 or +260 ms depending on the starting frame. More pixels alone did not resolve this pickup. The timing differences are diagnostic, with no independently verified instant of first motion.

The generated pickup sweep uses one mixed start, four positions and four radii of a warm circular obstruction. It overlaps the translating, enlarging cube for 12 frames. A clearly sampled R follows release. Exact recoveries rose from 5/16 to 12/16, with four remaining gaps and zero wrong commitments. Separate controls for an instantaneous endpoint jump, reversal, slice, wide turn, full cover and missing frames all left gaps. These simple shapes omit real finger articulation and the sweep tests one following action.

## Looking for turns after a gap

The previous worker decoded a recording through its end but stopped looking at the pixels after the first gap unless a manual checkpoint was pending. That explains how the phone attempt could show zero moves after a short pickup failure. The [worker](../src/offline/worker.js) now runs a separate [search](../src/offline/suggestions.js) through later images when the starting state has visual support or a manual checkpoint has been accepted. It leaves the gap in the replay. A larger-resolution retry can still replace the whole result under the stricter rules above.

- The search starts with the last confirmed sticker state. The worker checks pictures at least 12 ms apart at the smaller analysis resolution. This usually keeps every picture of a 60 fps recording and gives the alternate pass about 30 pictures per second. Duplicate, out-of-order, nonfinite and pre-gap observation times cannot advance either reader. The search retains color labels and times, with no image archive or hand model during reconstruction.
- Each detected side needs a measured center. Consecutive readings at most 110 ms apart are combined only if four or more shared stickers determine one in-plane rotation with no conflicting shared color. At least seven positions, including the center, must repeat across 24 ms or more. Require at least three colors. Group different sides starting within 60 ms if their appearances overlap.
- Seeing an opposite center interrupts a face track, even when that observation falls between alternate samples. A single picture cannot establish opposite sides at once. Reject both members of such a pair and reject duplicated center labels in that picture.
- Consider no change or up to three outer turns per interval, with a limit of one additional turn per 90 ms rounded up. All repeated positions must match the proposed state under one of four rotations per side. This does not establish the cube orientation. Adjacent moves on the same layer within a group are reduced to a single turn. The engine cannot identify layer reversals within an unseen interval.
- Keep the shortest compatible histories and, when all fit, alternatives one turn longer. Limit the set to 48, stop on a larger tie for first, and stop extending if no transition fits, an observation interval exceeds 1.5 s, or the shortest route has reached 100 turns. The interval runs between group timestamps, starting at the gap. A long stable hold can count toward this limit. This is a bounded search. A longer true route can be pruned. Explanations after the first inconsistent view remain unresolved.
- Require at least two distinct centers after proposed motion. Repeat the search with alternate samples. Show only the prefix shared by **all retained histories** across both samplings, including alternatives one turn longer. Merge adjoining groups when the order agrees but the boundary differs. Ranges are approximate seek locations, may overlap and cannot establish individual move timestamps.

**Review only.** The engine does not automatically add any proposed turn to the log, animation or rate. [The review controls](../src/ui/suggestions.js) let the user pause the clip, mark observed turns and apply a manual correction. The draft leaves a gap for the remaining interval. An invisible turn and its inverse can defeat every later state comparison.

The search uses **fixed centers**. For example, a turn of the scanned F center remains F in the search even if the solver now holds that center on top. To compare with a solver's notation, identify which centers were on top and facing the solver at the time of the action. A camera view cannot establish the solver's holding convention by itself. The search allows each photographed grid four rotations and cannot infer an intervening whole-cube rotation.

### Reproduce a local analysis

Use the matching local video and diagnostics JSON from the same attempt. Run the [Chrome replay tool](../operator/reconstruction.mjs) from the project root with Playwright and Chrome installed.

```sh
node operator/reconstruction.mjs "/path/to/video.webm" "/path/to/diagnostics.json"
```

The [shared launcher](../operator/replay.mjs) supplies the video to a local file input, restricts requests to loopback GETs and closes Chrome afterward. With an original video, the tool invokes the normal reconstruction worker. It requires the starting `state` and video-relative `fromMs` and `toMs`. Use the scan's six `colors` in URFDLB order when available. The optional `finishMethod` is `automatic` or `manual`. Manual move edits and checkpoints are excluded so this tests the recognizer directly.

For a screen recording, add `crops` to a separate local plan. Each entry is `[atMs, x, y, width, height]` with absolute video-relative time and display pixels. Cover the lead-in and any preview layout changes. This uses a test worker that supplies rectangles to the same analysis function. It cannot restore the original sensor detail, camera cadence or solve clock.

The output separates `events` from `unverified` groups. When a gap is searched, inspect `counts.search` in this output or `analysis.search` in app diagnostics.

- Only for automatic set-down, up to 250 ms of release pictures can filter paths **already generated during the timed interval**. Start fresh tracks after contact so a single in-time observation cannot borrow a repeat. Require pre-contact evidence of motion and a recent view within 150 ms of set-down. Each repeated release view must fit the unchanged final state of a surviving path. Contradictions can eliminate every suggestion. No expansion, turn timestamp or clock extension is allowed. A hand moving the cube again after contact can mislead this filter. The diagnostic counts `releaseFrames` and `releaseViews` are included in the later samples and view totals. Manual stops and hand-edited intervals exclude this filter.
- `pairedFrames` counts samples with at least seven classified stickers on each of two distinct, non-opposite sides. `completePairFrames` requires all nine on each. These counts describe grid readings before registration. They do not certify the geometry or colors.
- Each of `full` and `sparse` reports the number of repeated views, how many were compatible, the last matched and attempted times relative to lift, and the stop reason. A group time is the latest first sighting among its members.
- `trimmedGroups` counts decisions where the 48-path limit excluded routes one turn longer. An unobserved history can be lost at any such decision, and a correct route can exceed the search horizon even without trimming.

### Short original recording and sampling sensitivity

A local Chrome diagnostic decoded the active 5.980 s interval of one 1280×720 recording with a short lead-in. The recording supplied 358 pictures during the interval. The original tracker opened a gap at +15 ms with zero confirmed moves. The table holds the original loss detection fixed and varies only how often the later grids enter the search. The first available picture after the tracker declared loss was at +581 ms for the smaller pass and +381 ms for the larger pass. The larger search here was a separate diagnostic.

| Picture size | Minimum spacing | Pictures checked | Paired / complete pairs | Matched / repeated views, full | Matched / repeated views, alternate | Suggested turns |
|---|---:|---:|---:|---:|---:|---:|
| 640×360 | 24 ms | 162 | 7 / 0 | 9 / 9 | 2 / 8 | 0 |
| 640×360 | 12 ms | 323 | 12 / 0 | 11 / 11 | 7 / 7 | 4 |
| 1280×720 | 24 ms | 168 | 6 / 1 | 9 / 9 | 2 / 5 | 0 |
| 1280×720 | 12 ms | 335 | 13 / 2 | 9 / 9 | 9 / 9 | 4 |

At 24 ms spacing, the alternate reader at 640×360 saw a group begin at +581 ms and the next at +2,517 ms. Even measuring from the last sighting in the first group at +912 ms leaves 1,605 ms without a repeated view. The denser sample supplied intermediate evidence while preserving the 1.5 s limit and the 24 ms sticker repetition requirement. It also nearly doubled the number of pictures examined after loss.

At 12 ms, both resolutions proposed the same four fixed-center turns. At 640×360 they formed a single review group spanning +1,914 to +4,200 ms. At 1280×720 the first three spanned +1,132 to +2,947 ms and the last spanned +2,933 to +4,200 ms. Each smaller reader retained six histories and each larger reader eight. Both sizes pruned alternatives during the search. Feeding all grids from +15 ms instead of waiting for the tracker to declare loss changed the alternate sample and removed the smaller proposal. These are sensitivity measurements on one recording. Agreement does not verify individual moves, times, regrips or completeness.

In this recording the desk geometry was consistent with F on top and D facing the camera. If the solver sat opposite the camera and maintained that grip, U would face the solver and L would be on their right. This is a conditional interpretation of the observed pose. The search uses neither that assumption nor an expected script. The [integrated replay](verification.md#first-paired-camera-original) includes changes to the initial lock and the automatic release filter. Its review ranges differ from this isolated sampling comparison.

### Cabled phone screen replay

The following two screen-recording checks used the earlier 24 ms spacing. They describe the historical behavior on compressed previews.

For a separate Chrome check, a test harness changed only the frame crop and scale in the worker for the supplied 3024×1964 screen capture. It decoded locally and used the camera rectangle (391, 678, 1331, 748) before 28.682 s and (731, 767, 1561, 878) after the layout switched to timing. Coordinates are display pixels in x, y, width, height order. These rectangles apply only to this recording. No application code assumes a particular cube location. The desktop video has 5,303 decoded pictures in 93.45 seconds, including screen updates unrelated to the camera.

| Input interval on screen | Gap from lift | Later pictures checked | Possible turns | Automatically logged turns |
|---|---:|---:|---:|---:|
| 28.590–51.927 s, approximate original timer | 260 ms | 700 | 18 | 0 |
| 28.558–49.750 s, revised timer estimates | 292 ms | 636 | 18 | 0 |

The second pass also gave the same sequence with the revised scan palette. The short candidate path through about 6.3 seconds from lift was `L' F' U' · U2 L' · U2 B' · D L U B' · L D L' · D · B' D' B`. Dots separate review groups. The revised search reproduced the first row and the same 18 possible turns. This is an unverified hypothesis from one compressed preview. There is no independent turn script, no verification of the remaining route and no basis for calculating a move rate. The numbers cannot diagnose USB transport or sensor cadence.

### Later 29.381 s attempt

The app on screen reported a gap around +399 ms and four possible turns. The following separate replay used Chrome 159.0.8154.113 with a local 3024×1964 screen recording and an estimated interval of 48.745–78.126 s. The same preview rectangles as above applied with the layout change at 48.760 s. A separate scan replay supplied the palette and starting state. The state matched the 54 displayed thumbnail positions. This checked consistency with the UI, with no independent physical transcription.

At 640×360 the engine matched 20 views through +325 ms, then opened a gap at +350 ms. It saw only one grid through much of pickup, with just nine agreeing stickers in several views after +633 ms. The full 3D state and intervening path could not be established. In a diagnostic check, 19 independent restarts using later apparent matches between +1,858 and +2,292 ms all failed at +2,350 ms with zero moves. None of those restarts had two complete measured grids. The replay kept the original gap.

Before the opposite-center check, two apparent R readings at +2,050 and +2,117 ms were pooled across an L reading at +2,083 ms. This inconsistent view stopped the search before it returned a proposal. Splitting these sightings yielded **seven unverified turns** through +6,192 ms, grouped as `L U B' · U2 R2 · U' · F2`. **Zero turns were confirmed.** There is no independent reference for the proposed sequence.

Of 891 later pictures checked, 30 had two distinct, non-opposite grids with at least seven classified cells apiece. Only two had two complete grids. The full sampling produced 49 repeated views, 17 compatible with retained paths, and stopped at +6,625 ms. The alternate sampling matched 17 of 32 and stopped at +8,408 ms. Both stopped because there was no compatible path. A separate diagnostic using 1280×720 after the gap returned no shared proposal. These are sensitivity checks on one resampled preview.

### Independent generated checks

The [sweep](../tests/gap-sweep.mjs) uses an independent strip permutation implementation. It supplies six repeated readings at each selected endpoint with ideal colors, no pose labels and no intermediate pixels. Readings are 33 ms apart, so both spacing settings admit them all. The [unit tests](../tests/suggestions.test.js) separately cover an ideal 60 fps stream with a three-picture intermediate view, a two-picture view spanning less than 24 ms and repeated or decreasing timestamps. Each sweep group covers 96 scripts per seed. Development seeds were 40817 and 71183. The comparison used 920383 and 901277 after the change was selected. Exact means the full suggested list matches the script. Prefix stops early with no wrong action. Wrong includes any deviation from the script. All results concern suggestions only.

```sh
node --test tests/suggestions.test.js
for seed in 40817 71183 920383 901277
do
  GAP_SEED=$seed node tests/gap-sweep.mjs
done
```

| Endpoint observations | Seeds | Previous exact / prefix / wrong / withheld | Revised exact / prefix / wrong / withheld |
|---|---|---:|---:|
| Two faces after each of six turns | Development | 186 / 5 / 1 / 0 | 176 / 14 / 0 / 2 |
| Two faces after each of six turns | Comparison | 190 / 2 / 0 / 0 | 176 / 14 / 0 / 2 |
| One or two faces after every second turn, one sticker hidden per face | Development | 61 / 69 / 5 / 57 | 18 / 90 / 0 / 84 |
| Same sparse observations | Comparison | 64 / 69 / 2 / 57 | 27 / 74 / 0 / 91 |
| Two faces per turn after a completely hidden initial R R′ | Development | 0 / 0 / 191 / 1 | 0 / 1 / 188 / 3 |
| Same hidden inverse | Comparison | 0 / 0 / 192 / 0 | 0 / 0 / 189 / 3 |

The revised consensus withheld more proposals, especially on sparse views. One paired regression had a hidden U2 that left both measured faces unchanged. The previous search suggested D′ as the first turn. The revised search withheld the conflicting histories. The final two rows give a stronger counterexample. Invisible cancellations leave the photographed states unchanged. A short plausible sequence can be wrong even with perfect sticker colors. The camera score remains incomplete in all three cases when a gap stays open. The Chrome integration test additionally forces a video occlusion, checks two subsequent proposed moves, verifies that marking alone leaves the download unchanged, and applies a timed manual turn with a trailing gap.
