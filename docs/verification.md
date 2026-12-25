# Verification record

**Hardware decision pending.** The observer template contains 41 planned trials. No physical sequences, full solves, accepted scans or reference-timer endpoints have been independently scored. All counts below come from software checks unless explicitly labeled as observations.

## Chrome desk trial

The screen recording showed a completed six-face scan by 19 s, intermittent Ready indications, and a trial starting around 60.26 s. At trial +0.709 s the app reported one missed presented frame. The cube remained stationary on the desk. The first turn began around 63.9 s of the recording, after the gap had already frozen the model. The recording did not expose the browser timing intervals or the internal reason for rejecting the skip.

A local replay of the cropped preview reproduced a specific failure. The calibrated surface fit saw three centers and 27 matching stickers, yet only one side produced a complete grid. The original skip check rejected the preceding view. At the first turn the previous alignment test also expected more distinct components than the moving strip provided.

A second pass ran the revised app in Chrome with the supplied screen pixels resized to 640×360, a simulated monotonic clock and deterministic frame callbacks. It started with the scan, then ran through practice and the timed trial. One callback at 60.917 s was withheld, leaving 67 ms between processed observations. No reference sequence or initial state was injected.

| Recording time | Trial time | Revised replay |
|---|---|---|
| 60.258 s | 0 | Scanned start with L up and F front |
| 60.950 s | +0.692 s | Stationary evidence accepted after one withheld callback |
| 64.267 s | +4.009 s | Confirmed `L'` after observing the orange layer turn and yellow strip arrive on green |
| 64.375 s | +4.117 s | Coverage lost during the next turn. The earlier event remained in the log |

The event log showed the gap at 64.533 s and backdated its start to the first uncertain view. Ready still fluctuated while the cube was being repositioned. This replay isolates how the app handles specific input. It cannot measure real delivery rate, original browser scheduling, sensor latency or independent solve accuracy. The preview contains screen compression and repeated images. The local analysis retained no frames.

An offline timing sensitivity check replayed just the desk interval with the same scan. Four spacings (31–34 ms) and eight starting offsets produced 32 schedules. In the 31 schedules within the 85 ms skip limit the tracker accepted the stationary views, confirmed the same first turn and lost coverage during the next turn. One interval was 92 ms, which the browser guard would reject. These are repeated measurements of one clip. None count toward the observer trials.

Generated desk views with faint seams passed the stationary check at all 15 tested size and seam combinations. With grids withheld, no simulated outer turn of ±5°, ±15°, ±90° or 180° bridged the skip in 630 checks. A separate boundary probe accepted some 1–2° changes as stationary. A skip decision cannot prove that no sub-frame motion occurred. Further tests should include unobserved scrambles, different grip positions and rapid consecutive turns. See the [desk protocol](usage.md#reproduce-the-desk-test).

## Earlier recording and scanner comparison

A local comparison used the cropped preview in a supplied screen recording. The crop was resized to 640×360 and discarded after processing. It includes screen compression, repeated pictures and UI overlays. The 1,233 composited frames from 4.1 to 28.5 s are one example with no independent sticker or turn history. No footage is included.

| Check | Earlier build | Revised build |
|---|---|---|
| Folded edge at 4.70–5.30 s | A false white face became stable at 4.862 s | All 11 candidate grids with the spurious white center were rejected |
| White logo at 26.42–27.20 s | White center observed in 0/33 frames | White center observed in 33/33 frames |
| Six-face assembly at full screen sampling | No passed scan by 28.5 s | A reachable state at 18.170 s of the recording |
| Isolated callback removed near a stationary start | Gap at trial +166 ms | Stationary check passed, then a separate gap at +2.333 s |

Repeating the scan with minimum sample spacings of 0, 16, 20, 24, 27, 30, 32, 35, 43 and 48 ms produced the same 54 labels in all ten passes. The first acceptance ranged from 18.170 to 18.287 s on the recording timeline. Exposure weighting had made a bright red sticker ambiguous in some passes. The revised classifier preserves close hue matches to well-separated centers. These repeated samples of a single scene cannot establish physical scan accuracy.

The observed original trial reported a missed frame at +161 ms. For a controlled offline check both builds used the same starting state from the revised scan and a fresh practice lock. The trial began at 38.837 s of the recording. With a minimum 24 ms sampling interval, withholding the 38.970 s sample left about 66 ms between observations. This exercises the continuity decision. It cannot reproduce browser scheduling or establish why the original frame was missed.

An additional continuous offline pass at the 24 ms spacing started with the scan and ran through practice and the timed start. It reported three untimed lock interruptions, reached Ready again before the trial, and passed the same skip check. At 41.170 s the tracker lost the layer and direction during pickup. It had just one distinct intermediate angle, followed by loss of fitted faces. **No turn was confirmed from that interval.** The next physical experiment compares one slow visible R while already holding the cube with the same action after lifting it from the desk. Check the visible strips, skip reason, pose age and timestamp of any gap before changing camera or speed.

## Display checks

One older recording showed about 67 ms between the preview and model reaching the midpoint of a regrip. A separate filter simulation at 30 Hz input, 60 Hz display and 90°/s yaw reduced mean angular lag from 29.1 to 17.7 ms. This isolates the filter and cannot predict glass-to-glass delay. A generated mixed cube with a 24 px vertical occluder and all detected grids withheld for five frames stayed within 0.81° of the unobstructed fitted views. Its sparse estimate expired by 198 ms. Wider cover can cause larger errors. Sparse estimates never confirm turns or update the measured pose rate.

## Earlier organization checkpoint

The detector was separated into region extraction, lattice fitting, sticker sampling, junction recovery and candidate selection. Its full output matched the preceding implementation on 240 generated frames, including 48 with partial faces. The observer scorer matched the previous output and error behavior across 5,194 generated cases. These one-time comparisons check the refactor against the prior build. They cannot validate the underlying recognition rules.

## Automated checks

From the project folder on Node 26.3.1, after [developer setup](../CONTRIBUTING.md), run the commands separately.

```sh
npm run check
CADENCE=20 npm run chrome
npm run lighting
npm run scan:stress
SCAN_SEED=84203 npm run scan:stress
npm run synthetic
npm run obstructions
npm run speed
CUBE_FPS=60 npm run speed
node operator/score.mjs operator/trials.csv
```

Formatting and lint passed. Node ran 187 tests with zero failures, including both observed half-turn directions with a canonical event. The tests exercise color ambiguity, clipped reflections, thin seams, dark borders, logo occlusion, small defocused cubes, separated partial readings, arbitrary face rotations, invalid pieces, twist and flip sums, parity, 24 frames, signed turns, half turns, regrips, same-state recovery, reverse replay, an unfinished gap, simulated frame failures, server isolation and observer scoring. Layer projection tests compare the moving surfaces against a separate ray caster. The display loop tests cover reduced motion, replacement and cancellation.

The browser harness substitutes a generated stream at getUserMedia. It checks no pre-permission capture, denial, late grants after cancellation, close and reopen, disconnection, pagehide, released tracks, manual entry, glare, center correction, scanning opposite corners, freely translating and tilting, direct model inspection, an untimed R, a timed R, animation count, a separate y regrip, a withheld interval, checkpoint confirmation, jumps in both directions, finish with an open gap, replay time, log-only export and local-only requests. It also presents a 73-pixel mixed cube with muted colors, one isolated side at a time, then verifies the model and scan transcription. This exercises browser behavior with synthetic inputs. It does not test the macOS permission dialog, webcam optics or Safari itself.

## Synthetic benchmarks

These development results describe the recognition algorithms at this checkpoint. Regenerate the relevant rows with the commands above when changing the pipeline.

### Generated scans

The fixture knows the state. The recognizer sees pixels and times. Exact means all 54 canonical positions match. Incomplete includes refused or unresolved reads.

| Fixture | Exact | Wrong accepted | Incomplete |
|---|---:|---:|---:|
| Lighting and size sweep | 27/27 | 0 | 0 |
| Glare and partial grip, seed 61819 | 22/24 | 0 | 2 |
| Glare and partial grip, seed 84203 | 21/24 | 0 | 3 |

The development sweep combines 65, 100 and 135 px, muted, vivid and teal palettes, neutral, warm and cool channel gains, two seam widths and motion. The same development sweep went from 15 exact to 24 after neutral calibration and 27 after cyan separation. These are tuning cases.

In the two randomized runs, each trial has a separate seed so acceptance timing cannot change the next scramble. Cubes vary from about 60 to 130 px with blur, noise, a clipped reflection and a moving hand-colored patch. The fixture presents each side for eight samples and offers one reverse pass. Forty scans finished on the first pass and three on the second. Two strong warm casts left missing sides. Three other attempts lacked reliable readings of white, blue or yellow. The scanner left them unresolved. A preliminary version consumed random numbers according to early acceptance and produced different cases. Use the fixed per-trial generation above for future comparisons.

### Generated turns

All 30 eight-action scripts were rendered at each angular stride, moving in position, roll, yaw, depth and pitch. The 15° and 30° steps each yielded 30/30 exact with 240 actions, no wrong commitments and no gaps. At 90° per sample all 30 opened gaps with zero actions emitted. The stride tests include idealized endpoints and are not the physical speed cohorts.

A second regression test starts from a 72 px cube with two visible faces. With the contour pass active, the preview confirmed all 18 source moves covering all six outer faces, both quarter-turn directions and half turns. A separate translated three-sided R case catches overly aggressive regrip rejection. The sensor and the motion are simulated.

The separate obstruction runs use two states and all six layers with both signs of quarter and half turns. With synthetic cover and highlight radii of 24/12, 12/22 and 24/24 px, correct counts were 47/48, 48/48 and 46/48. There were no wrong commitments. All three unconfirmed turns were D2.

The continuous sweep generates ten five-action sequences at each speed with varying phase, orientation, noise, seams and short pauses. It checks every emitted prefix and rejects extra regrips. Counts below are exact sequences out of ten. Each incomplete sequence had a gap. Both tested rates had zero wrong commitments.

| Simulated sampling | 3 turns/s | 4 turns/s | 5 turns/s | 6 turns/s |
|---|---:|---:|---:|---:|
| 30 fps | 9 | 10 | 9 | 4 |
| 60 fps | 10 | 10 | 10 | 9 |

At 30 fps and six actions per second, only five samples span a typical action. A half turn can have fewer than two useful intermediate samples per quarter arc. Five of the six failures there lacked distinguishing motion. At 60 fps one failure still had uncertain layer or direction. The browser requests a higher rate when available. Neither browser is assumed to deliver it.

### Sustained moving preview

The cadence command requests a generated 640×360 stream at 30 fps. A mixed cube moves and changes pose over about 20 seconds in Chrome while tracking runs, with the live preview, timer and renderer active. It makes no layer turns during the measurement window. The sample timestamps run from browser presentation to synchronous model update. Animation completion, physical exposure, device latency and the time to gather evidence for a turn are excluded.

| Browser | Frames delivered / processed | Delivered / processed fps | Skipped | p95 ms |
|---|---:|---:|---:|---:|
| Chrome 159.0.8154.113 | 601 / 601 | 30.0 / 30.0 | 0 | 18.1 |

The final Chrome run reported presentation timing, zero stalls and all 601 frames within 150 ms. The last one-second window showed 30 processed frames and 30 fresh orientation measurements. Chrome used generated input for both tests. Safari and Chrome with the physical webcam remain unmeasured for this build.

## Physical handoff and decision rule

1. On the test MacBook Pro, compare each accepted scan to an independently known state. Repeat in both lighting setups with both cubes in Safari and Chromium. Record wrong accepts, manual corrections, partial retries, full restarts, failures, scan time, final validation time and observed pose errors. Start with the same mixed state at the initial camera distance. Then bring the cube closer while keeping angle and lighting fixed.
2. Run the [observer scripts and sheet](../operator/README.md) with measured speeds. Each of the three eight-action cohorts needs at least 9/10 exact, zero wrong committed moves and zero false recoveries. Check regrips separately. Run all deliberate loss cases including unsupported slice and wide turns. Require correct handling in every case. Require p95 processed-frame-to-model latency at most 150 ms and report delivered and processed rates and skips. All these physical measurements are pending.
3. Record five natural solves, coverage gaps, checkpoint correctness, recovery times and repeatable conditions. A complete replay without independent history still has unverified sequence accuracy.
4. If a visible strip is missed, compare the same turn while changing only blur, calibration, camera angle or cadence. For the fastest turns, try the same half turn in brighter diffuse light at the measured delivered rate. A synchronized side view is an experiment only after a practical laptop angle adjustment and at least three repeatable trials with hidden distinguishing motion. Check other laptops, lighting and color schemes before setting device requirements.
5. Later validation requires 20 paired starts and stops over physical timer pads on a common display timeline. Report signed and absolute endpoint errors with display and frame uncertainty. If only elapsed totals are available, leave endpoints unverified. Include hover, one-hand returns, lost hands and partial solved-looking views. Evaluate solved-state stopping independently after an unsolved baseline. Automatic stops, hand-zone timing, persistent solve history, coaching and public services remain deferred.
