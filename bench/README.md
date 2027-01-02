# Synthetic decoder pilot

The observer-side Node 22+ pilot runs with built-ins and the source files in [sources.txt](sources.txt). The pilot needs no camera, browser, media file, package install or network access. The optional local WebM diagnostic uses Chrome.

## Reproduce locally

From the project root, run the measurements one at a time. Each single run emits JSON on stdout and progress on stderr.

```sh
node bench/run.mjs 4 on
node bench/run.mjs 4 off
work=$(mktemp -d)
node bench/pilot.mjs case 1 "$work/results"
node bench/pilot.mjs summary "$work/results"
```

The summary exits 1 for an incomplete set, including an intentional subset. A successful task means it produced a valid pair of measurements. Inspect the scores even when every task succeeded. A failure to acquire a resting camera, for example, is a failed task. A valid decode with no confirmations is a measured result.

## Compare two result sets

A faster search can still be a regression. After changing the code, measure the same cases again into a new directory, then name both sets and everything that is meant to differ:

```sh
node bench/pilot.mjs compare "$work/old" on "$work/new" on source=OLD_FINGERPRINT
node bench/pilot.mjs compare "$work/new" off "$work/new" on glide=false
```

Each set is a results directory and the variant to read from it. Every `NAME=BASE_VALUE` declares one difference and the value the base set has. `source` is the fingerprint printed by `stage` or `summary` in the older tree, and it is stored in each of its results. Any other name is a search option, and `absent` means that the base did not have that option. The candidate set must come from the tree that runs the command, with its current settings.

A pair is compared only if case, seed, clip settings, input digest, machine type and Node version match, and the options differ exactly as declared. One report holds one machine type and one Node version. Everything else is listed by index and set under `missing`, `failed`, `stale` (another source fingerprint), `invalid` (unreadable, malformed or contradictory) or `mismatched`, and stays out of the totals.

The report scores the saved log again against the case fixture with this tree's [scorer](score.mjs) and rejects the record if any score field differs. The log preserves the order of events at the same timestamp and the stickers after each recovery. For older records without a log, the report tries a bounded number of event orders using the confirmed moves, gaps and finish flag. It checks whether the claimed ending is possible when the last recovery has wrong stickers. Search time, memory and suggestions are measured separately from the log. A change to the scorer or the fixture makes older results invalid, so measure them again. `case` and `summary` make the same check.

For a tiny example, measure case 0 and compare its two variants:

```sh
work=$(mktemp -d)
node bench/pilot.mjs case 0 "$work/results"
node bench/pilot.mjs compare "$work/results" off "$work/results" on glide=false
```

The report starts with `"label": "PARTIAL: 1 of 24 cases compared"` and `"passed": false`, lists the 23 missing cases for each set, and exits 1. Then each case has:

- `searchMs` per direction and `peakKiB`, each with base, candidate and ratio. A ratio below 1 is faster or smaller. One pair is one noisy measurement, so do not read a small change as a speed gain.
- `worse` and `better`: the checks that moved. More wrong turns, guesses, silent omissions, missed turns, recovery errors or gaps are worse. So is losing a right turn, an exact sequence, a cover pass or the right ending. Losing a verified finish is worse only if the base case was safe, and gaining one is better only if the candidate case is safe: to stop verifying a log with a gap is not a loss. Time and memory never appear here.
- `base` and `candidate`: the confirmed `moves`, each blind interval in `intervals`, and the counts behind those checks. `openMs` is the total length of the intervals. It is shown but not judged. The finish time is not judged either, and the report leaves it out.

`passed` needs all 24 cases compared, no case that got worse and no unsafe candidate case. A candidate that replaces a guess with an honest gap is listed as both better and worse, so read that case. Speed cannot make up for either list.

## Check a generated WebM in Chrome

Run one case at a time. This separate local diagnostic requires desktop Chrome. The default executable is the standard Mac installation. Set `CHROME` to the executable path for another local installation.

```sh
node bench/chrome.mjs warmup-30
node bench/chrome.mjs warmup-60
node bench/chrome.mjs 0
node bench/chrome.mjs 1
node bench/chrome.mjs 8
```

Start with the two warm-ups for the Chrome workflow. Both generate the same two half turns on seed 801 at 480×270 with two exposure samples. Each sets its own frame clock, so frame times and noise can differ. They use the app's [Analysis coordinator](../src/offline/analysis.js), including the first reader, concurrent forward and backward workers and early settlement. A run fails unless the independent scorer recovers exactly `U2 R2` with correct timing and no gaps. The two warm-ups are local and separate from the 24 Hydra cases.

Compare `analysisMs` separately from generation and encoding. The direction times overlap. For a worker that ended early, the last progress report is a lower bound on frames processed. Neither a finished search nor 100% coverage implies a correct solve. The generated file bypasses the camera, scanning and live timing.

The [driver](chrome.mjs) serves generated RGBA pictures in order on an ephemeral loopback port. It supplies the scan and offsets the clock so the first encoded frame has timestamp zero. Node keeps the script, cover bounds and true camera positions. The [test page](chrome-page.js) encodes VP8 WebM in memory at a requested 12 Mbps. For numbered and weak-seam cases it runs the real first reader and one first-stage search per direction, serially, even if the first reader succeeds. It merges interim reports and final traces. These cases skip concurrent scheduling, early settlement, deeper passes and bridging. The worker's blind intervals are video-relative. The score and matched turns are relative to the solve start.

Chrome runs headless with a fresh temporary profile and camera and microphone access disabled for this page. The load waits up to three minutes for the worker result, six for the longer 60 fps endings below, or 280 seconds for the weak-seam cases. The [longer sequences](#longer-sequences) have their own limits. Chrome exits after printing the DOM. At the time limit the driver stops the Chrome it started, after up to five more seconds for a page that is about to be printed. A run whose result was not finished at the limit fails as a timeout, even if it prints one in those seconds: the longer sequences still print their JSON, every other case exits 1 with a message. If the result was complete but Chrome would not close, the longer sequences are still scored and every other case exits 1. The profile is removed after exit. No test page, input or output is added to the app server or the Hydra stage. A failed clock or safety check exits 1 after printing the score. Inspect `exact`, `coverPass` and any open spans separately.

### Matched endings after U2 R2

Run each command separately. Both members at each rate use the real coordinator. The optional full-frame test checks all generated RGBA pairs before VP8 compression. The default test samples both sides of the obstruction.

```sh
CUBE_ALL_FRAMES=1 node --test --test-concurrency=1 tests/benchmark.test.js operator/covered.test.mjs
node bench/chrome.mjs visible-30
node bench/chrome.mjs covered-30
node bench/chrome.mjs visible-60
node bench/chrome.mjs covered-60
```

Seed 801 holds still for 1,800 ms after R2. Only the covered version inserts a 1,200 ms obstruction with a 300 ms clear view on either side. The [Node input builder](chrome-input.mjs) gives Chrome identical scan, calibration and clock data within each pair. Only the generated pixels can reveal the cover. See the [observed events and limits](../docs/chrome-endings.md).

An ending exits 1 if `score.endingPass` is false. Compare `expected` with `confirmed`, `expectedMs` with `elapsedMs`, and `windows` with `lastGap`. The visible case requires both timed turns, no gap and a verified finish. The covered case requires both timed turns, one gap spanning both transitions and full cover, and an unverified finish. An open gap ends at elapsed time for scoring. Only a recovered gap has a recovery timestamp in `to` and a sticker comparison in `stateRight`. An honest open gap can pass this control while `coverPass` remains false. Suggestions never count as turns.

### Longer sequences

Four fixed clips measure turns, cube state and cost beyond a warm-up. All use the real coordinator, 480×270 and two exposure samples. Run one command at a time and let other heavy work finish first, since the analysis time is a wall time.

```sh
node --test tests/benchmark.test.js operator/covered.test.mjs
node bench/chrome.mjs ten-30 > ten-30.json
node bench/chrome.mjs ten-60 > ten-60.json
node bench/chrome.mjs long-clean-30 > long-clean-30.json
node bench/chrome.mjs long-cover-30 > long-cover-30.json
```

| Case               | Clip                                                                                                                          | Frame cap |   Time limit |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- | --------: | -----------: |
| `ten-30`, `ten-60` | Seed 801, ten visible turns with two regrips, 4.1 s                                                                           |       450 | 180 s, 360 s |
| `long-clean-30`    | Seed 901, a 57-turn solve at an ordinary pace with two regrips, 28.7 s                                                        |      1200 |        900 s |
| `long-cover-30`    | Seed 911, a 46-turn solve with one regrip and three covers, 29.9 s. Two covers hide one turn each, the middle one hides none. |      1200 |        900 s |

The limits belong to these cases in [chrome-input.mjs](chrome-input.mjs). Every other case keeps 450 frames and its old time limit. The time limit covers generation, encoding and analysis. The page receives the pictures, scan, colors, clock and interval. The turns, covers and true camera poses stay in Node.

The score checks the turns, their times and the cube state. It does not check regrips or any other pose event, including the pose at a recovery. A log with missing or invented regrips can still be `exact`, so these cases do not show that regrips were read correctly.

`score.outcome` and the exit code keep the results apart:

| Outcome      | Exit | Meaning                                                                                                                                                                                                                             |
| ------------ | ---: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exact`      |    0 | Every turn right and in time, no gap, verified finish                                                                                                                                                                               |
| `cover pass` |    0 | Every visible turn right, one recovered gap per cover, unverified finish                                                                                                                                                            |
| `unresolved` |    2 | No checked claim was false, but the read is incomplete or unconfirmed: turns or a recovery are missing inside a gap, or every turn is right and the finish is not verified. Publish it as an open baseline, never among the passes. |
| `failed`     |    1 | `score.failures` names each reason, such as `timeout`, `missing final frame`, `wrong confirmation` or `silent omission`                                                                                                             |

- `renderMs` is generation in Node. `inputMs` is generation, transfer and encoding together. `encodeMs` is the part of `inputMs` not spent waiting for a picture. Chrome encodes while the page waits, so this is a lower bound on encoding work. `analysisMs` starts after the file is complete.
- `wrongConfirmations` counts logged turns that are out of order, hidden or away from any such turn, each once. `unmatched` lists the latter, with the distance to the nearest turn of that name. A small distance suggests a late event, a large one an invented turn. `silentOmissions` counts turns missing without a gap. A turn that is only missing is counted there and not as a wrong confirmation too.
- `timing` gives the distance from each accepted event to the end of its turn. `gapMs` is the total length of all gaps, including the covers.
- `directions` has frames, coverage and time for each search in each direction. After a timeout it holds the last progress seen.
- `expired` is true when the time limit fell before the page reported that it was done. The result still counts if the page had finished it by then. Otherwise the case fails as a `timeout`, even if a result was printed. Both sides measure elapsed time from the start of the limit, so a change of the system clock does not matter. The page's count starts before it asks the driver for the time, so a result can only look later, by at most that one local request. Keep the Mac awake during a run: the two clocks may count a sleep differently, and that was not tested.
- `chromeExit` is not 0 when Chrome hung while closing, and null when the driver had to stop it. A page printed before that still counts. Without one the case fails as `no result`.

One run each on 28 December 2026, headless Chrome 159 on a Mac that was also busy with other work. Generated clips only. Times are in seconds and are not a speed comparison.

Exact:

| Case            | Frames | Generation | Input in total | Analysis |    Turns | Worst timing |
| --------------- | -----: | ---------: | -------------: | -------: | -------: | -----------: |
| `ten-30`        |    151 |        8.5 |            8.8 |     13.9 | 10 of 10 |        45 ms |
| `ten-60`        |    302 |       13.1 |           13.6 |     19.5 | 10 of 10 |        18 ms |
| `long-clean-30` |    889 |       43.9 |           45.2 |     60.3 | 57 of 57 |        64 ms |

Unresolved baseline, not a pass:

| Case            | Frames | Generation | Input in total | Analysis | Visible turns | Gap                                       |
| --------------- | -----: | ---------: | -------------: | -------: | ------------: | ----------------------------------------- |
| `long-cover-30` |    924 |       78.7 |           80.0 |    330.8 |      13 of 44 | 9.8 s to the end, 20.1 s, never recovered |

All four had no wrong confirmation and no silent omission. The covered solve stops at its first cover. All three search stages read the whole clip in both directions without resuming.

## Cases and timing

[The case table](cases.mjs) fixes four seeds, 801 through 804, with six scripts each. Index is six times the seed offset plus 0 for visible, 1 for hidden inverse, 2 for hidden single, 3 for empty cover, 4 for slice and 5 for wide turns. The scripts share a seed within a block. Different scripts consume different random draws, so comparisons across scripts do not isolate occlusion. The paired comparison is within one index.

Each task generates its pictures on that machine twice, once in each fresh Node process, sequentially. Odd seeds run glide on first, even seeds off first. The pair must match on SHA-256 of dimensions, scan, colors, clock and all RGBA bytes. The only search option that changes is glide. It adds slice-following camera candidates in Search.fit and caps the camera travel penalty for slice slots in Search.step. The timing measures both effects together.

- The renderer uses 480×270, 45 fps and two exposure samples with hands. Render time includes fixture setup, caching and hashing. Peak RSS is the child process high-water mark in KiB, including cached pixels and both directions. The cooperative ten-minute budget per variant is checked between frames. The frame limit is 450.
- Each direction reports resting-view acquisition, the decoder step loop, trace time and progress every 50 frames plus the last frame. Loop time includes lightweight instrumentation and progress output. Fit time is nested inside the beam search. Other beam time includes transitions, evidence measurement, state scoring and pruning. The residual includes pixel work, adaptation and loop overhead. Wall time stops after log validation, before observer scoring and serialization.
- The [generated test](../tests/decoder.test.js) requests six turns at seed 101. Its script builder can exceed that count. It uses 640×360 at 60 fps, four exposure samples and acquire alone. We keep its smaller search of 700 states, width 60 and 32 cameras, its start clock and 300 ms tail, and its every-fourth resting frame after acquisition. We use the current restingCamera fallback for shaded faces. No late acquisition is attempted.
- [Chrome](../src/offline/decoder/video.js) decodes media, uses canvases up to 1280 pixels and locates at up to 640. It can retry acquisition into the first 600 ms and filters intervals below 7 ms. [Analysis](../src/offline/analysis.js) starts with another reader and can run concurrent directions with interim traces, different endpoints, deeper stages and a bridge. Its first stage uses 2500 states, width 90 and 48 cameras. This benchmark runs one serial pair of final traces with no media decode, first reader, early settlement, bridge or deeper pass. The backward origin is the decoder's solved assumption. The fixture's final state, cameras, script, cover bounds and truth never enter the decoder.

## Weak seams

On the ordinary clips 87 to 93% of the sticker-edge points the decoder checks are dark. On a stickerless cube with weak grooves far fewer are, and a cube in plain view is then taken for hidden. The named `weakCases` in [the case table](cases.mjs) show that fault on generated pixels. They sit outside the numbered pilot and are never staged as tasks.

```sh
node bench/run.mjs weak-10 on
node bench/run.mjs weak-10-patch on
node bench/run.mjs weak-40 on
node bench/run.mjs weak-40-patch on
node bench/chrome.mjs weak-10
```

- The [generator](../tests/fixtures/solve-clip.js) option `seams` draws touching stickers with thin, light lines, a dark hole where four meet and no line on the outer edges. `palette` and `ambient` inside it set bright plastic and even light. `restMs` adds a pause before every turn. Without these options every clip keeps its old pixels.
- `patches` lays a finger over two to four stickers of one side for 100 to 600 ms, at rest or during a turn. The cube stays in view, so a patch is not a cover and the score asks for no gap. A patch case differs from its partner only by those fingers.
- The pictures are 640x480 at 30 fps with 66 pixels to a sticker. At 480x270 lines this light are too faint for the resting check to find the cube at all.
- [The test suite](../tests/weak-seams.test.js) decodes `weak-10` and records today's lost turns as a known limit. `weak-40` runs in Node only and has its own limits of 1,200 frames and 60 minutes.
- Each direction in the output lists the `steps` it read and its count of `unseen` pictures. That count includes pictures where the decoder held the beam and pictures the search evaluated with fewer than three stickers seen. Compare the steps with `score.confirmed` to tell turns that were lost to gaps from turns that were misread.

The look imitates one kind of stickerless cube at one camera distance. It says nothing about other cubes, light or motion blur.

## Pictures searched per stage

When the first pair of searches leaves a gap, the analysis runs up to two broader pairs. This script counts the pictures each of them reads. It runs the real coordinator, join and searches in Node on raw generated pictures, one search at a time and without progress reports, so logs and counts repeat exactly on a busy machine. There is no media decode, and the frame-by-frame reader is replaced by a log with one gap. It needs Node 22.15 or newer, and pictures with even sides of at most 640, or with a longest side of 1280 and sides that divide by 4.

```sh
node bench/stages.mjs
node bench/stages.mjs middle
node bench/stages.mjs '{"width":480,"height":270,"samples":2,"fps":30,"seed":1202,"moves":"R U ( F ) L"}'
```

Each named case covers one turn, at the start, in the middle or at the end. Forward and backward counts, with every stage searching the whole clip. They include the pictures in which a search first locates the resting cube. The backward search stops 0.3 s before the solve starts, so it reads fewer:

| Case   | Stage 1  | Stage 2  | Stage 3  | Log                         | Voided | Unpaired | Pairs |
| ------ | -------- | -------- | -------- | --------------------------- | ------ | -------- | ----- |
| start  | 165, 155 | 165, 155 | 165, 155 | gap, L D2 R' U B' R F2      | 0      | 1        | 0     |
| middle | 178, 169 | 178, 169 | 178, 169 | R U F' L, gap, R' U B' R F2 | 0      | 0        | 0     |
| end    | 182, 172 | 182, 172 | 182, 172 | R U F' L D2 R' U B', gap    | 0      | 1        | 0     |

The last three columns count [what the join left out](../docs/chrome-joins.md#what-was-left-out): turns voided by a later loss of the cube, turns both directions read under a loss already known, and pairs of turns that cancel out and are missing from the log. The script prints them after every stage, then each item.

### Whole solves

Three generated solves have the length of a real one: 1280x720, 60 fps, 32 s and 57 turns, ten of them quarter turns of 69 to 80 ms, with looks at the cube in between. They share one script and only run when named, one at a time:

```sh
node bench/stages.mjs full-clean
node bench/stages.mjs full-drop
node bench/stages.mjs full-hard
node bench/stages.mjs '{"case":"full-hard","turns":8,"width":640,"height":360,"scale":24}'
```

`full-drop` leaves the picture for 0.6 s after the last turn and comes back at rest, solved, close to where it was held. With `"dropShift":1` it lands further away on the desk, and in short tries the backward search then never found it again. `full-hard` covers three turns in a row in the middle. On a cut of a few seconds around the cover, both directions came out of it in a wrong state. The last command is a short version of a case, for a quick try.

These cases print more: the time and pictures of every search, its pace over the clip, what the join held after each stage, and the score of the log. A line per finished search goes to stderr. The seconds of a search leave out the drawing of the pictures and reading them back from the temporary file. The ms per picture leave out only the drawing: they run from one searched picture to the next, so they include the search, making the smaller picture it looks at, and the wait for the next picture, here a read from memory or that file. The searches take turns here, while the app runs the two directions of a stage side by side. The line `each stage with its directions side by side` allows for that: it takes the slower direction, and adds a backward search that had to wait for the forward one to end. It is not printed when spans were searched. The app's 20-minute limit is off, because it would end a clip at a point that depends on the machine. Drawing takes minutes, and pictures that need more than 512 MB go to a temporary file, about 7 GB for a whole solve, which is gone when the run ends or is stopped.

`stats.decoder` holds the same numbers for every analysis, also in saved diagnostics. `runs[].pace` splits the clip of a search into tenths: `ms` (all the time that passed, so the search and the wait for pictures, which in the app includes decoding them), `frames`, `held` (pictures in which the cube was out of sight) and `kept` (mean number of states kept in the others). `joins` has one entry after each stage and each span: turns confirmed, gaps, the verdict it would give, the first refused join, whose `index` counts the groups of turns before it and not single turns, and `dropped`, the runs of turns that both directions agree on but the log leaves out.

## Reading the score

The log must pass readLog. Confirmed counts use only move events. Suggested counts sum the individual moves in suggestion groups. The ordered fields come from [the independent log scorer](../operator/covered.mjs). Opposite layers may commute. Hidden inverse turns stay in the key. A correctly named hidden turn still counts as guessed.

[The additional checks](score.mjs) compare each event to a distinct same-name turn during its generated motion, allowing two frame periods either side. Unmatched events and temporal silent omissions are reported separately from sequence alignment. A missing turn must lie entirely in a gap. Each full cover interval, including entry and exit, must fit inside one gap. We also report coverage of the inner interval after trimming the fixture's two 260 ms transitions. A gap with no recovery lasts until finish.

A recovery is checked at its own timestamp by undoing every unfinished move from the fixture's known solved endpoint using independent strip cycles. This checks all 54 stickers after the last completed turn. A midTurn flag identifies a boundary during motion, when the discrete checkpoint cannot describe the physical angle. Recovery pose is unscored. An open gap may leave the replay at an earlier state. An exact sequence has no cover, no gap and every turn correct. A cover pass requires all visible turns, correct recoveries, an unverified finish, the right endpoint and the expected gaps. It still counts as unresolved. Counts can overlap.

## Locate a timing departure

A run can report the right turns in the right order, end solved and verified, and still log a turn outside its own motion. The scorer lists such a turn under `unmatched`. This local diagnostic shows where its time came from. It is not staged and does not change a score.

```sh
node bench/timing.mjs 11
node bench/timing.mjs 11 "U2 r U R'"
```

The first form decodes a numbered case with glide on and off. The second keeps the case's seed and settings but replaces the script. A shorter script draws different random numbers, so its pictures are not a cut of the longer clip. Both variants must have the same input digest, and the listed sources must not change during the run. A summary goes to stderr and JSON to stdout. Compare the `source` fingerprint before comparing two saved results.

[`timing`](score.mjs) pairs each reported turn with at most one expected turn by order, then compares the times. The interval is the scorer's: the generated motion and two frame periods either side, on the fixture clock. Opposite layers may swap if both tokens match. A turn on time is not used as a wrong token for its neighbor to keep a late turn. Each expected turn is `on-time`, `late`, `early`, `wrong-token`, `omitted`, `recovered-gap` or `open-gap`, and invented turns are listed as `extra`. `first` is the first late or early turn. A verified finish or a right end state never changes these labels.

A turn already in a right recovery state cannot be paired with a later event, and a turn that ends after a right recovery cannot be paired with an event before it. A turn hidden by a gap pairs only with an event inside its interval, unless the gap recovered to a wrong state. The event is then `extra`, not a late or early turn.

`sequenceRight` needs the right turns in order and no event left unmatched by the scorer. `ambiguous` is true if a `late` or `early` event is unmatched by the scorer, whatever else is wrong, or if the order fits and the scorer has an unmatched event. A late turn looks the same as an omitted turn beside an invented one, so read `late` and `early` there as the closest reading, not as proof.

Some labels remain a guess. An invented turn inside the interval of an omitted one is `on-time`. An invented turn of another layer can be `wrong-token`, without a caveat. If two opposite layers are logged in swapped order and one token is wrong, the misread turn is `omitted` and its event is `extra`.

The scorer pairs by time and this diagnostic by order, so they can disagree, mostly on close repeats of one turn. `scorerAgrees` is then false, even if `onTime` is true. The score is the result that counts.

`origin` compares that turn with the time each direction read before the join. It names a direction only if that direction also departs the same way and its time, or the average of both, gives the logged time. It says `join` if both directions were inside the interval, and `not isolated` if a direction has no sure reading of the turn or the times do not explain the log. A direction that missed a turn can fit a repeated sequence such as `R U R U` in more than one place, or fit it by time in one place and by order in another. Its reading of those turns is then left out (`null` in `stages`) instead of guessed. The printed steps are each direction's reading before turns on one axis are folded together. These estimates cannot tell why a search finished a turn late.

Findings on generated clips, seeds 802 and 804:

| Case                | Glide | First departing turn | Forward     | Backward | Origin  |
| ------------------- | ----- | -------------------- | ----------- | -------- | ------- |
| 11, mixed           | on    | U2, 130 ms late      | 130 ms late | inside   | forward |
| 11, mixed           | off   | U2, 17 ms late       | 18 ms late  | inside   | forward |
| 22, slice           | on    | last U', 12 ms late  | 12 ms late  | inside   | forward |
| 22, slice           | off   | none                 | inside      | inside   | none    |
| 11 with `U2 r U R'` | on    | U2, 118 ms late      | 118 ms late | inside   | forward |
| 11 with `U2 r U R'` | off   | U2, 95 ms late       | 95 ms late  | inside   | forward |
| 0, visible control  | both  | none                 | inside      | inside   | none    |

`U2 r U R'` is the smallest script we found that departs with glide on and off. Its prefixes `U2`, `U2 r` and `U2 r U` stay on time. We found no shorter script for case 22. Without glide, case 11 also logs the first F 36 ms late.

Every departure here starts in the forward search. The join copies the forward completion time when no view was lost nearby, so it passes the error on although the backward time was inside. In the short example the forward search finishes U2 on the frame where the next turn starts. In case 11 with glide it also reads a D and a D' that cancel. The forward completion time in the search warrants a separate fix. Choosing between the two directions in the join is a second option, not yet tested.

## Stage and smoke-test locally

```sh
work=$(mktemp -d)
node bench/pilot.mjs stage "$work/source"
(
  cd "$work/source" || exit 1
  export SLURM_SUBMIT_DIR="$PWD" SLURM_ARRAY_TASK_ID=0
  bash bench/hydra.sbatch "$work/results" > "$work/first"
  bash bench/hydra.sbatch "$work/results" > "$work/retry"
  cmp "$work/first" "$work/retry"
  node bench/pilot.mjs summary "$work/results"
)
```

Stage requires a new directory and copies only the listed source files. It rejects symlinks and prints the source fingerprint. Keep all outputs beside the staged tree. Never add local recordings, derived data, scratch directories, results or profiles to the list.

## Future Hydra pilot, pending separate authorization

[Brown CS Slurm guidance](https://cs.brown.edu/about/system/services/hpc/slurm/) lists the compute partition. The [array script](hydra.sbatch) requests one CPU, 4 GiB and 25 minutes per task, 0–23 with at most two active tasks and no GPU. Each task needs Node 22+ on PATH and a shared, writable output directory supporting atomic hard links. Neither cluster availability nor the compute-node environment has been tested.

Only after approval, use a clean staged source directory as the submission directory. First check one task with `sbatch --array=0 bench/hydra.sbatch ../pilot-results`. Inspect its task logs and result before deciding whether to submit `sbatch bench/hydra.sbatch ../pilot-results`. Use `node bench/pilot.mjs summary ../pilot-results` after completion. Restrict retries to missing or failed indices, for example `sbatch --array=2,7%2 bench/hydra.sbatch ../pilot-results`.

A finished pair is published atomically as INDEX.json. Repeated tasks reuse a validated success. A caught failure writes a separate .failed diagnostic which a later success supersedes. A task interrupted before publishing can be missing. Temporary files do not count. Malformed results or different sources are reported as invalid and never overwritten. Preserve those outputs for diagnosis and use a new directory for a changed experiment.
