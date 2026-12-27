# Cube Tracker development status

**26 December 2026 · Desktop Chrome on macOS**

The local build can scan a 3×3 cube, record a timed solve and replay the turns it can establish. **The next milestone is to account for the interval between the last turn and set-down.** A clearly visible pause should preserve a complete solve. A hand covering the cube should leave a gap, even if the cube looks solved when it returns.

## What works today

- **Scan and capture.** The scanner combines six faces and checks that the state is physically reachable. The solver can inspect and retry faces. Chrome records the original video track locally, without audio.
- **Timing.** The app watches for lift and set-down. Manual start, finish and timing corrections remain available when detection misses a boundary.
- **Reconstruction.** After recording, a first pass reads the clip. If evidence is missing, workers can search forward and backward and compare the sticker states and timing around each turn.
- **Review.** The timeline separates confirmed moves, gaps, recoveries and suggestions. Replay holds the last confirmed state through an unknown interval. The solver can correct moves and export a log.

Automatic timing and move reconstruction are experimental. A reachable scan can still be wrong. A recovered state tells us where replay can resume. It cannot tell us which turns happened while the cube was hidden.

## What we checked

All 29 focused Node tests passed for recovery, scoring and the benchmark harness. The three Chrome checks below used generated video and a supplied starting state. An independent scorer kept the answer sequence and cover times outside the decoder.

| Generated Chrome input | Decoded frames | Analysis time | Result |
| --- | ---: | ---: | --- |
| Visible `U2 R2`, 30 fps | 76 | 3.63 s | Both turns matched in order and time. No gaps or suggestions. |
| Visible `U2 R2`, 60 fps | 153 | 8.92 s | Both turns matched in order and time. No gaps or suggestions. |
| Hidden inverse pair, 45 fps | 194 | 31.33 s | All four visible turns matched. Both hidden turns were withheld. One gap and one unconfirmed suggestion remained. |

In the third clip, the hidden turns `B B'` cancel each other. The gap ran from 882 to 2,416 ms and covered the entire obstruction, approximately 927 to 2,374 ms. The recovery matched the last completed sticker state while the next layer was moving. The full path stayed unverified. The check does not score the exact angle of a moving layer.

**A remaining failure.** In an earlier generated test with a single hidden turn (case 8), the decoder confirmed only two of four visible turns. It kept the rest inside an open gap. Recovering the first visible turn after a loss remains an open problem.

### Reproduce the checks

Use Node.js 22 or newer and desktop Chrome. Run each command separately from the project root in a checkout containing the benchmark harness.

```sh
node --test --test-concurrency=1 tests/benchmark.test.js tests/recovery.test.js operator/covered.test.mjs operator/recording.test.mjs
node bench/chrome.mjs warmup-30
node bench/chrome.mjs warmup-60
node bench/chrome.mjs 1
```

These are single observations with seed 801, 480×270 VP8 video, Node 26.3.1 and headless Chrome 159. Analysis time excludes generation and encoding. The warm-ups use the app's coordinator with concurrent workers. Case 1 runs one search per direction in sequence. The three timings describe different workloads. They do not predict processing time for a natural solve.

## What comes next

1. **Test the ending.** At 30 and 60 fps, compare two otherwise identical solves with a longer final hold. Keep one visible and cover the other. Preserve elapsed time in both. Only the visible case can qualify as a fully observed path.
2. **Explain incomplete results.** Record why the readings stopped agreeing and which end state the reverse search assumed. Keep those diagnostics separate from observed sticker evidence. Change the decision rule only after the controls can detect a false success.
3. **Recover visible motion.** Separate whole-cube regrips from turns at pickup. Test the first turn after a cover and a return to rest without another turn. Retain every real loss of visibility.
4. **Measure cost and accuracy together.** Compare search changes on identical generated inputs. Keep timeouts, wrong confirmations, silent omissions and unresolved spans visible in the comparison.
5. **Validate the full workflow.** Add a longer generated solve, then compare camera-original trials with independent observations of the moves and timing. Keep recordings and all derived observations local. Track start and stop fixes separately so they cannot change which turns the decoder confirms.

There is no established physical accuracy rate yet. The release decision depends on independently scored trials, including a visible solve, a hidden inverse pair, one hidden turn and a cover with no turn.
