# Why a confirmed sequence stops

[CUBE-3 · CT02](https://linear.app/cube-tracker/issue/CUBE-3/ct02-report-why-a-confirmed-move-chain-stops-short-of-the-finish) · 26 December 2026 · [Generated ending controls](chrome-endings.md)

## Read the diagnosis

The bidirectional decoder compares the state after one group of turns with the state before the next. It also checks for lost visibility from the beginning of the earlier group through the end of the later group. At the edges, it substitutes the scan or the final state used by the search. That final state can still be an assumption.

The local diagnostic export stores the explanation under `analysis.decoder.join`. The generated Chrome coordinator prints the same summary as `join`.

| Reason | Meaning |
| --- | --- |
| `empty-chain` | No confirmed group survived selection. A solved state alone cannot verify a path. |
| `state-mismatch` | The states on the two sides differ. This comparison runs before visibility checks. |
| `visibility-loss` | The states agree but the interval overlaps a blind span in either reading or the accumulated losses. |
| `joined` | The states agree and none of those spans overlaps the comparison window. |

`firstRejected` and `lastRejected` identify the earliest and latest failed comparisons along the selected chain. Both are null for an uninterrupted chain. `final` always describes the finish comparison. A recovered middle gap can leave a successful final comparison and an unverified full path. These boundaries describe one selected chain, independent of the order in which worker messages arrived.

- `index` counts confirmed groups before the comparison. A group can contain simultaneous opposite-face moves.
- `fromMs` and `toMs` are solve-relative, rounded and limited to the timed solve. The actual comparison still uses the original timestamps. Its window includes the adjacent motion. A replay gap starts at the last logged completion.
- `firstLoss` gives the earliest overlapping measured loss when available. A one-sided bridge veto can block a join without supplying a measured loss. No trace, camera, image, sticker state or error string is included in these fields.
- `analysis.decoder.interruption` records `timeout`, `cancelled` or null. The existing `stopped` flag continues to indicate a timeout. Individual worker failures remain in the run statuses. Cancellation before any search produces no search summary.
- If the first reader succeeds alone, there is no decoder summary. Earlier version-one reports with missing fields remain readable. Treat missing information as unknown. When the merge keeps the first reader's log, the join summary still describes the bidirectional candidate, except for `join.lost`, which is then about the log that was kept.

### What was left out

`analysis.decoder.join.lost` lists turns that were read and that the log lacks. It decides nothing. It is not a full list of what is missing, see the limits below.

| List | What it holds |
| --- | --- |
| `voided` | Turns that both directions confirmed, until a later report showed a loss of the cube that rules them out. Only the part of a turn that the log lacks counts, as a loss can split `U D` or `U2` in two. |
| `unpaired` | Turns that a finished search of each direction read alike, but with the loss already known, so they were never confirmed. No turn is in both lists. Under a cover both searches guess the same shortest route, so many of these are guesses. |
| `pairs` | A turn and its undoing, or a longer loop that leads nowhere, which a finished search read and the log lacks. Mostly folding dropped it as possible wobble. Leaving one out makes no gap. |

- A quarter turn is in at most one item, and never in one if the log holds it. To find the pairs, the turns of the log and of the other two lists are taken out of what each search read. What is left of a layer is folded again. So the log's `U` can be either `U` of `U U' U`, and only one pair is missing.
- Where searches find different pairs in the same turns, the list follows the one that found the most quarter turns there.
- `total` counts turns in the first two lists and pairs in the third. Each list names at most 100 items, with solve-relative times.
- `stage` is the search stage that read the turn. `lostBy` names the stage and the search: for a turn the first one that reported the loss, for a pair every one that dropped one of its turns. It is empty if every search kept them and only the join lost them. Such a pair is listed only where the log runs on without a gap. `forward span` and `backward span` are searches of one disputed span.
- `reason` is `covered` when the loss lies over the turn. It is `times apart` when the turn comes after a loss and the two directions time it more than 80 ms apart.
- `rest` says for each direction whether any of its reports saw the cube at rest between the turns of the pair, for at least 30 ms. The times are those of every search that read the whole pair. The opposite layer may have turned in between too. In a loop of four equal quarter turns, a rest after the first does not count, because two of them make a half turn with or without a rest. If one is true, the turns were probably made.
- A slice and its undoing are one pair with the quarter turns of both layers, such as `R L' R' L`. A half turn and its undoing are two pairs, as each quarter turn has its own.
- `guessed` marks a pair read where the cube was covered or in a span left open.
- `analysis.decoder.joins[].lost` has the three totals after each stage and each span. Searches that did not finish add nothing to `unpaired` and `pairs`. These totals are about the candidate of the join, also when the first reader's log is kept at the end. `joins[].dropped.voided` is an older counter and still counts whole turns, so it can be higher than `lost.voided`.

What the lists do not show:

- Turns that no finished search read. Nothing in the report can name them.
- Turns beside a gap that only one direction read, or that the directions read differently. An example is a half turn with a loss of the cube between its two quarter turns. The gap stands for these. `analysis.decoder.join.turns.unlogged` counts, for each direction, the turns of its last finished reading that the log lacks.
- Which of two equal turns was lost. Searches are matched by time, order and state. If two searches each read another one of two equal pairs less than 600 ms apart, the list can hold one pair with the rests of both. In 450,000 made-up solves, 11 had a wrong rest or a pair too few, and none had a turn in two items.
- Misread turns are not marked. A listed pair can be one that the cube never made. `lostBy`, `rest` and `guessed` help to judge that.

## Check the change

Run sequentially on Node 22+ and local Chrome. Only generated inputs enter the Chrome harness.

```sh
node --test --test-concurrency=1 tests/decoder.test.js tests/diagnostics.test.js tests/recovery.test.js
node bench/chrome.mjs visible-30
node bench/chrome.mjs covered-30
node bench/chrome.mjs visible-60
node bench/chrome.mjs covered-60
```

45/45 tests passed. In a separate comparison inside the test process, the pre-change event builder received the same readings with an independent copy of the scored turns. Across 39 calls, the event lists, suggestions and elapsed times matched exactly. The tests exercise identical turns with three different endings, a late reverse loss, multiple rejected boundaries, a first-reader result, timeout, cancellation and diagnostic export with deliberately invalid worker payloads.

Targeted ESLint and Prettier checks passed.

## Matched Chrome results

Node 26.3.1, headless Chrome 159 on macOS. Seed 801, 480×270 VP8, two exposure samples. Each build ran each clip once. The same temporary output change in both isolated drivers included the validated synthetic event array in the local comparison. The project driver continues to print only metrics and scores. No answer or cover schedule went to the coordinator.

| Input | First and last rejected boundary | Final decision | Comparison window (ms) | First measured loss (ms) | Analysis before → after |
| --- | --- | --- | ---: | ---: | ---: |
| Visible 30 fps | None | joined | 914–3267 | None | 10.14 → 10.03 s |
| Covered 30 fps | 2, after R2 | visibility-loss | 914–3267 | 1548–2448 | 81.47 → 84.22 s |
| Visible 60 fps | None | joined | 930–3267 | None | 18.69 → 19.95 s |
| Covered 60 fps | 2, after R2 | visibility-loss | 930–3267 | 1563–2430 | 166.29 → 173.21 s |

All 18 events matched field for field across the four before/after pairs. The event counts were 4, 5, 4 and 5. Every score matched, including confirmed move times, elapsed time of 3267 ms, zero suggestions and finish verification. There were no interrupted searches. Both clear finishes were verified. Both covered finishes remained unverified with no recovery. Analysis times exclude rendering and encoding. One observation per build cannot establish a performance change.

The conclusion is specific to this fixture. The states agreed at the final comparison. Both covered readings rejected continuity because of measured visibility loss. The generated obstruction lasted from 1407 to 2607 ms including transitions. The narrower measured loss identifies the veto. It does not replace the scripted interval for scoring or the wider replay gaps of 1080–3267 and 1081–3267 ms. The decoder still has no verified path through the cover. These results do not establish whether the reverse starting state was independently observed. That question belongs to CUBE-4.
