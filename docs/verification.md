# Verification record

**Hardware decision pending.** The observer template contains 41 planned trials. No physical sequences, full solves, accepted scans or reference-timer endpoints have been independently scored. All counts below come from software checks unless explicitly labeled as observations.

## Known limits of the current build

- **Scanning across a seam.** In a screen capture the detector grouped one row from the top and two from the front into a false white face. The same result occurred when processing the cropped preview. A repeated view can reinforce this error. Check single-plane geometry before accepting a face.
- **Printed centers.** A synthetic blue logo on white can cause a glare rejection or a blue center read. The rim check used when tracking at rest does not protect the initial scan. Compare the same cube across different lighting and repeat with a plain center.
- **Early gaps.** One observed trial logged a missed presented frame 161 ms after starting while the cube was on the desk. The open gap prevented evaluation of subsequent actions. The counter alone cannot identify the cause of a skip. First repeat with a stationary cube, then test one slow visible turn.
- **Orientation delay.** The model reached the midpoint of one regrip roughly 67 ms after the preview. This compares two images on screen. Camera-to-display latency and the rate of fresh rotation measurements remain unverified.

Earlier playback of a screen capture showed a median of 30 processed frames and 30 accepted poses per second in two runs, yet untimed tracking lost its lock 15 and 14 times. A timed playback opened a gap at 3.168 s while delivering and processing all 125 observed frames. The timer continued to a manual finish. Screen captures include compression, repeated frames and interface marks, and cannot establish move accuracy. No footage is included.

## Repository checkpoint

The detector was separated into region extraction, lattice fitting, sticker sampling, junction recovery and candidate selection. Its full output matched the preceding implementation on 240 generated frames, including 48 with partial faces. The observer scorer matched the previous output and error behavior across 5,194 generated cases. These one-time comparisons check the refactor against the prior build. They cannot validate the underlying recognition rules.

## Automated checks

From the project folder on Node 26.3.1, after [developer setup](../CONTRIBUTING.md), run the commands separately.

```sh
npm run format:check
npm run lint
npm run coverage
npm run browser
npm run cadence
npm run lighting
npm run scan:stress
SCAN_SEED=84203 npm run scan:stress
npm run synthetic
npm run obstructions
npm run speed
CUBE_FPS=60 npm run speed
node operator/score.mjs operator/trials.csv
```

Formatting and lint passed. Node ran 149 tests with zero failures, including both observed half-turn directions with a canonical event. The tests exercise color ambiguity, clipped reflections, thin seams, dark borders, logo occlusion, small defocused cubes, separated partial readings, arbitrary face rotations, invalid pieces, twist and flip sums, parity, 24 frames, signed turns, half turns, regrips, same-state recovery, reverse replay, an unfinished gap, simulated frame failures, server isolation and observer scoring. Layer projection tests compare the moving surfaces against a separate ray caster. The display loop tests cover reduced motion, replacement and cancellation.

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
| 30 fps | 8 | 9 | 9 | 4 |
| 60 fps | 8 | 10 | 10 | 8 |

At 30 fps and six actions per second, only five samples span a typical action. A half turn can have fewer than two useful intermediate samples per quarter arc. Five of the six failures there lacked distinguishing motion. At 60 fps two failures still had uncertain layer or direction. The browser requests a higher rate when available. Neither browser is assumed to deliver it.

### Sustained moving preview

The cadence command requests a generated 640×360 stream at 30 fps. A mixed cube moves and changes pose over about 20 seconds per browser while tracking runs, with the live preview, timer and renderer active. It makes no layer turns during the measurement window. The sample timestamps run from browser presentation to synchronous model update. Animation completion, physical exposure, device latency and the time to gather evidence for a turn are excluded.

| Browser | Frames delivered / processed | Delivered / processed fps | Skipped | p95 ms |
|---|---:|---:|---:|---:|
| Chrome 159.0.8154.113 | 601 / 601 | 30.0 / 30.0 | 0 | 18.0 |
| Playwright WebKit 27.2 | 557 / 557 | 27.8 / 27.8 | 0 | 19.0 |

Both runs reported presentation timing, zero stalls and all processed frames within 150 ms. The last diagnostic windows showed 31 processed frames and 31 fresh poses in Chrome, and 28 of each in WebKit. Those one-second windows fluctuate with presentation timing. These are software measurements on a generated stream. The WebKit engine and Safari on a real MacBook webcam are distinct tests.

## Physical handoff and decision rule

1. On the test MacBook Pro, compare each accepted scan to an independently known state. Repeat in both lighting setups with both cubes in Safari and Chromium. Record wrong accepts, manual corrections, partial retries, full restarts, failures, scan time, final validation time and observed pose errors. Start with the same mixed state at the initial camera distance. Then bring the cube closer while keeping angle and lighting fixed.
2. Run the [observer scripts and sheet](../operator/README.md) with measured speeds. Each of the three eight-action cohorts needs at least 9/10 exact, zero wrong committed moves and zero false recoveries. Check regrips separately. Run all deliberate loss cases including unsupported slice and wide turns. Require correct handling in every case. Require p95 processed-frame-to-model latency at most 150 ms and report delivered and processed rates and skips. All these physical measurements are pending.
3. Record five natural solves, coverage gaps, checkpoint correctness, recovery times and repeatable conditions. A complete replay without independent history still has unverified sequence accuracy.
4. If a visible strip is missed, compare the same turn while changing only blur, calibration, camera angle or cadence. For the fastest turns, try the same half turn in brighter diffuse light at the measured delivered rate. A synchronized side view is an experiment only after a practical laptop angle adjustment and at least three repeatable trials with hidden distinguishing motion. Check other laptops, lighting and color schemes before setting device requirements.
5. Later validation requires 20 paired starts and stops over physical timer pads on a common display timeline. Report signed and absolute endpoint errors with display and frame uncertainty. If only elapsed totals are available, leave endpoints unverified. Include hover, one-hand returns, lost hands and partial solved-looking views. Evaluate solved-state stopping independently after an unsolved baseline. Automatic stops, hand-zone timing, persistent solve history, coaching and public services remain deferred.
