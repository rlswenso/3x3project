# Recovering a stationary state after a loss

[CUBE-6 · CT05](https://linear.app/cube-tracker/issue/CUBE-6/ct05-recover-a-stationary-end-state-after-a-genuine-gap) · 26 December 2026 · [Earlier controls](chrome-endings.md)

## What the replay can show

A gap still starts at the last logged completion. A new recovery event can resume the replay at a stationary state even if no later twist occurs. It adds zero confirmed moves. The finish remains unverified, the gap remains in history and the full solve clock is preserved.

- Only finished full searches contribute observations after the last measured loss and within the timed solve. The reverse origin needs a [held-out visible match](reverse-origin.md). Reject a sustained different state, further layer motion, a later loss without a return or a recording that ends covered.
- Both directions must independently report a resting checkpoint for the same candidate and viewing pose. Capture the pose when sampling, since pruning can discard that frame's original leader.
- Require three distinct shared timestamps spanning at least 30 ms. An interval over 80 ms breaks a run. At each paired timestamp, compare the observed stickers against every retained rival from either reading and test for an indistinguishable single turn. A surviving rival blocks that sample. Repeated or shifted timestamps cannot create agreement.
- Use the latest qualifying paired observation. If the first reader already kept the same timed moves and an open gap, preserve its boundary and append only the supported recovery. Suggestions do not enter the confirmed sequence.

Uniqueness is relative to competing states retained by the searches and the single-turn check. These readings cannot establish the contents of every hidden sticker for arbitrary unseen sequences. All 54 stickers of an emitted state are checked separately against independent generated truth in Node. No generated key, target state or obstruction schedule reaches the decoder.

## Matched ending results

Node 26.3.1, macOS, isolated headless Chrome 159. All four final measurements used the normal coordinator driver, seed 801, 480×270 VP8 and two exposure samples. Each row is a single run. Analysis excludes rendering and encoding.

| Argument | Frames | U2, R2 (ms) | Replay gap (ms) | Recovered stickers | Verified | Analysis |
| --- | ---: | --- | --- | --- | --- | ---: |
| `visible-30` | 126 | 848, 1080 | None | — | Yes | 10.21 s |
| `covered-30` | 126 | 848, 1080 | 1080–3081 | 54/54 | No | 83.98 s |
| `visible-60` | 252 | 829, 1081 | None | — | Yes | 20.12 s |
| `covered-60` | 252 | 829, 1081 | 1081–3030 | 54/54 | No | 165.33 s |

All four kept 3267 ms elapsed, both move times and zero suggestions. The visible scores were identical to CUBE-4. The covered runs previously stayed open through 3267 ms. Both now passed `coverPass` and `endingPass` with zero incorrect confirmations, hidden guesses, unmatched moves, silent omissions or recovery errors.

The measured losses of 1581–2448 and 1563–2430 ms were narrower than the scripted 1407–2607 ms obstruction. The replay gaps preserved the complete obstruction including its transitions. Both recoveries occurred at rest, 474 and 423 ms after the obstruction ended. The last join still reported `visibility-loss`. The gap cannot be erased by the correct state.

The third stage's slower worker took 66.18 and 130.76 s respectively, about 79% of covered analysis time. The two directions overlap. These samples provide no evidence of a speedup or physical accuracy.

## Why the 60 fps control needed another pass

Requiring each direction to resolve every rival on its own gave a correct recovery at 2881 ms at 30 fps and left 60 fps open. The two readers did not always see the same stickers. Pairing their observations on the same picture still left 60 fps open in the first experiment. The original 16-rival storage limit had discarded relevant samples before comparison.

In an isolated first-stage reverse run with the storage limit removed, the three overlapping pictures had 42, 42 and 17 rivals. Reverse identified eight, eight and seven stickers. The forward reading on the same pictures distinguished 18 stickers and eliminated every remaining rival. Each joint observation also ruled out any single turn that would leave all sampled stickers unchanged. The test for uniqueness stayed in place.

The worker now stores up to 64 rival strings per checkpoint. This is a memory bound. When more survive, it discards the whole sample. The tests check full retention at 42 and 64 rivals and refusal at 65. These internal comparisons do not enter the log or diagnostics.

## Existing Chrome recovery controls

Seed 801, 45 fps, serial first-stage pair. All three retained four visible move names, had one suggestion and stayed unverified. All three gaps spanned the obstruction and recovered the correct completed sticker state during the next turn. The physical angle is unscored.

| Argument | Hidden moves withheld | Gap (ms) | Analysis | Result |
| --- | ---: | --- | ---: | --- |
| `1` inverse pair | 2/2 | 882–2416 | 31.01 s | Passed |
| `2` single turn | 1/1 | 842–2152 | 28.94 s | Failed D2 timing, exit 1 |
| `3` empty cover | 0/0 | 903–2347 | 22.01 s | Passed |

**Case 2 remains unsafe by the timing criterion.** D2 ended at 2612.90 ms. The directions placed it at 2685 and 2729 ms. The logged midpoint, 2707 ms, was 94 ms late, beyond the two-frame allowance of 44.44 ms. The scorer counts one unmatched event and one silent omission at that position even though the names align. There were zero hidden confirmations and zero sticker errors. The isolated CUBE-3 baseline reproduced the same failure in 29.02 s. Its validated events matched the instrumented comparison and its complete score matched the final driver. The terminal recovery change leaves this existing timing error unresolved.

## Reproduce locally

Run sequentially with Node 22+ and Chrome. Inspect `score.coverPass` in addition to the ending checks. A covered run can exit zero with an honest open gap.

```sh
node --test --test-concurrency=1 tests/recovery.test.js tests/record.test.js operator/covered.test.mjs
node bench/chrome.mjs covered-60
node bench/chrome.mjs covered-30
node bench/chrome.mjs visible-30
node bench/chrome.mjs visible-60
node bench/chrome.mjs 1
node bench/chrome.mjs 2
node bench/chrome.mjs 3
```

The unit controls inject terminal observations with independent strip-cycle truth for empty, inverse-pair and single-turn covers. They check log round-trip, the replay gap and jump, the recovered sticker string and the unverified finish. Negative controls include no return, a conflicting state or view, mismatched poses, a retained rival, duplicate or shifted timestamps, motion and a later loss. The three numbered Chrome controls have visible turns after the cover and exercise the existing recovery path separately.

## Scope and rollback

Requires [CUBE-5](late-turn.md). Review the decoder, video worker logic, recovery, readings, coordinator merge and recovery tests as one change. The log format, timer and existing recovery before another turn remain unchanged. To roll back, remove terminal observation collection, the recovery branch and the tied-prefix merge together. Rerun the matched controls. The covered gaps should again stay open through 3267 ms with no recovery.
