# A visible final hold and a delayed turn

[CUBE-5 · CT04](https://linear.app/cube-tracker/issue/CUBE-5/ct04-keep-continuous-evidence-through-a-visible-final-hold) · 26 December 2026 · [Matched controls](chrome-endings.md) · [Reverse origin](reverse-origin.md)

### Diagnostic limitation at 30 fps

The 30 fps held-out picture gave a false conflict for a solved endpoint. In a separate diagnostic run, the pose from 34 ms later projected onto 23 matching stickers, three centers and four conflicts in the VP8 picture. The same raw frame pair already yielded 22 matches, three centers and two conflicts before compression. The raw picture used to fit the pose had 27 matches and no conflicts. The corresponding 60 fps raw pair, 16.4 ms apart, gave 27 matches and no conflicts in both pictures. Compression alone cannot account for the discrepancy. The cause of the mismatched samples is unresolved. Do not treat this one-frame diagnostic as proof of an extra turn.

## Reproduced failure

The original visible controls already passed at both rates. A separate test exposed a false verification. After both readers agreed on R and F, one reader reported another resting state at 900, 930 and 960 ms. The CUBE-4 decoder still returned a complete chain. Running the new test against that snapshot failed with actual `true`, expected `false`.

The final comparison now reports `conflicting-rest` if either direction supplies a sustained incompatible checkpoint after both estimates of the last turn's completion. It uses the existing checkpoint criteria and requires at least 30 ms of overlap with the hold. A subsequent matching report cannot erase the contradiction. The regression keeps R and F, opens a gap at 850 ms and finishes unverified at 1000 ms. A duplicate timestamp and a brief fluctuation do not trigger the veto. A missing interval independently vetoes verification on either clock.

The timer, trim marks, global agreement tolerances and visible-hold logic are unchanged. The reverse diagnostic on one held-out picture does not constitute a sustained checkpoint. A reported gap cannot close from the solved hypothesis alone.

## Generated late-turn controls

The fixture adds a 1000 ms pause before F and retains the same stationary final hold as the visible ending. Node keeps the script and motion windows. The browser receives generated frames, scan and clock. Each run used the real coordinator on headless Chrome 159, macOS, Node 26.3.1, seed 801, 480×270 VP8, two exposure samples. Time excludes generation and encoding.

| Input | Frames | U2 (ms) | R2 (ms) | F (ms) | Held-out view | Analysis |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| `late-30` | 161 | 840 | 1074 | 2274 | Conflict | 11.72 s |
| `late-60` | 323 | 828 | 1061 | 2277 | Match | 19.09 s |

Independent motion windows were 587–835, 900–1067 and 2188–2281 ms. Both F confirmations fell inside the last window. The first two moves passed the existing two-frame allowance. Both logs finished verified at 4441 ms with zero gaps or suggestions. The scorer also rejects silent omission of F and distinguishes a safe unresolved gap from an exact result.

### Diagnostic limitation at 30 fps

The 30 fps held-out picture gave a false conflict for a solved endpoint. In a separate diagnostic run, the pose from 34 ms later projected onto 23 matching stickers, three centers and four conflicts in the VP8 picture. The same raw frame pair already yielded 22 matches, three centers and two conflicts before compression. The raw picture used to fit the pose had 27 matches and no conflicts. The corresponding 60 fps raw pair, 16.4 ms apart, gave 27 matches and no conflicts in both pictures. Compression alone cannot account for the discrepancy. The cause of the mismatched samples is unresolved. Do not treat this one-frame diagnostic as proof of an extra turn.

## Reproduce

```sh
node --test --test-concurrency=1 tests/recovery.test.js tests/decoder.test.js tests/benchmark.test.js
node bench/chrome.mjs late-30
node bench/chrome.mjs late-60
node bench/chrome.mjs visible-30
node bench/chrome.mjs visible-60
node bench/chrome.mjs covered-30
node bench/chrome.mjs covered-60
```

The late-turn rows used the isolated CUBE-5 implementation. The matched pairs were also run with the subsequent recovery change, which only applies after a loss. These are synthetic results.

## Scope and rollback

Requires CUBE-4. Review the final join and checkpoint veto with the recovery tests. The fixture, Node input builder and benchmark tests supply the independent late-turn challenge. To isolate the effect, restore the previous final comparison and rerun the late contradictory checkpoint test. Expect it to reproduce the false verification. Keep the original measured-loss and timer checks.
