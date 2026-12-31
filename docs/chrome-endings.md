# Chrome controls after the last turn

[CUBE-2 · CT01](https://linear.app/cube-tracker/issue/CUBE-2/ct01-add-chrome-tests-for-the-interval-after-the-last-turn) · 26 December 2026 · [Runbook](../bench/README.md#matched-endings-after-u2-r2)

## Expected evidence

Seed 801, 480×270, two exposure samples, VP8 WebM. Node 26.3.1 on macOS supplied generated pictures, a scan and a clock to isolated headless Chrome 159. All four clips used the app's Analysis coordinator. Node retained the script, true poses and obstruction times. Neither camera capture nor automatic endpoint detection ran.

| Event | Visible | Covered |
| --- | --- | --- |
| Timed turns | U2 at 595–841 ms, R2 at 894–1107 ms | Same |
| Hold | Stationary from 1107 to 2907 ms | Same pose, obstructed from 1407 to 2607 ms |
| Last gap | None | One gap spanning entry through exit |
| Recovery | None needed | May remain open. Check all 54 stickers if recovery occurs. |
| Finish | Verified at 3267 ms | Unverified at 3267 ms |

Times are solve-relative and rounded here. The scorer uses the unrounded motion windows with the existing two-frame tolerance. It requires the entire obstruction, including both 260 ms transitions, inside one gap. A correct endpoint alone cannot establish the hidden path.

## Observations

Each row is one run. Analysis time excludes generation and encoding. Worker times overlap. Event and gap times are in ms.

| Command argument | Frames | Confirmed | Last gap | Recovery | Elapsed | Suggestions | Verified | Analysis |
| --- | ---: | --- | --- | --- | ---: | ---: | --- | ---: |
| `visible-30` | 126 | U2 848, R2 1080 | None | None | 3267 | 0 | Yes | 10.11 s |
| `covered-30` | 126 | U2 848, R2 1080 | 1080–3267 | None | 3267 | 0 | No | 83.92 s |
| `visible-60` | 252 | U2 829, R2 1081 | None | None | 3267 | 0 | Yes | 18.98 s |
| `covered-60` | 252 | U2 829, R2 1081 | 1081–3267 | None | 3267 | 0 | No | 169.83 s |

All four met the ending checks. Both visible runs finished in the first search stage. Neither reproduced an unexplained gap. Both covered runs preserved the full obstruction and kept the path unverified. The gap began at the logged R2, about 326 ms before the scripted obstruction, and continued about 660 ms past its end. The replay state matched the solved endpoint, but neither log emitted a recovery. Recovery time and sticker accuracy are therefore unmeasured. Both scored `coverPass: false` and `endingPass: true`.

The covered runs completed all three pairs of direction searches. Stage three took 66.26 s at 30 fps and 133.33 s at 60 fps, about 79% of each analysis. These are elapsed stage durations. The two directions overlap. At 60 fps input generation and encoding added 11.38 s to 169.83 s of analysis, exceeding the original 180 s harness deadline in total. Both extended 60 fps commands allow 360 s. Other commands retain the original limit. No production timer, UI, search setting or decoder changed.

## Reproduce locally

Run sequentially from the project root.

```sh
node --test --test-concurrency=1 tests/benchmark.test.js tests/recovery.test.js operator/covered.test.mjs operator/recording.test.mjs
CUBE_ALL_FRAMES=1 node --test --test-concurrency=1 tests/benchmark.test.js operator/covered.test.mjs
node bench/chrome.mjs visible-30
node bench/chrome.mjs covered-30
node bench/chrome.mjs visible-60
node bench/chrome.mjs covered-60
node bench/chrome.mjs warmup-30
node bench/chrome.mjs warmup-60
node bench/chrome.mjs 1
```

## Regression checks and limits

- 33/33 focused tests passed. The scorer rejected a fabricated solved log that erased the gap with either finish flag. It also rejected a guessed cancelling pair, a shortened clock, partial coverage, wrong recovery and missing visible move. The first pixel comparison used a Buffer API that rejected clamped RGBA arrays. Comparing the typed arrays directly resolved both test errors.
- The full-frame run checked 126 and 252 pairs. All 90 and 180 frame pairs outside the respective cover windows matched byte for byte. All 20 and 40 pairs during full occlusion differed. Calibration, start state, poses, timing and the entire browser input object matched within each pair. This checks raw inputs before compression. VP8 can carry differences into later encoded frames.
- Both original warm-ups remained exact and verified with no suggestions, taking 3.64 and 8.81 s for 76 and 153 frames. Serial case 1 took 30.88 s for 194 frames. It confirmed four visible turns and withheld both hidden turns. Its 882–2416 ms gap covered the obstruction. Recovery at 2416 ms matched all completed stickers during motion. One suggestion remained and the finish stayed unverified. All three scores matched the isolated pre-change baseline.
- These generated controls do not establish physical accuracy or explain a separate long-solve timeout. CUBE-3 can distinguish a successful join from the reason a covered reading stopped. After CUBE-4, reassess whether CUBE-5 has a demonstrated visible failure. The missing stationary recovery remains relevant to CUBE-6.
