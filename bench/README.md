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

The [driver](chrome.mjs) serves generated RGBA pictures in order on an ephemeral loopback port. It supplies the scan and offsets the clock so the first encoded frame has timestamp zero. Node keeps the script, cover bounds and true camera positions. The [test page](chrome-page.js) encodes VP8 WebM in memory at a requested 12 Mbps. For numbered cases it runs the real first reader and one first-stage search per direction, serially, even if the first reader succeeds. It merges interim reports and final traces. Numbered cases skip concurrent scheduling, early settlement, deeper passes and bridging. The worker's blind intervals are video-relative. The score and matched turns are relative to the solve start.

Chrome runs headless with a fresh temporary profile and camera and microphone access disabled for this page. The load waits up to three minutes for the worker result, or six for the longer 60 fps endings below. Chrome exits after printing the DOM. The profile is removed after exit. No test page, input or output is added to the app server or the Hydra stage. A failed clock or safety check exits 1 after printing the score. Inspect `exact`, `coverPass` and any open spans separately.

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

## Cases and timing

[The case table](cases.mjs) fixes four seeds, 801 through 804, with six scripts each. Index is six times the seed offset plus 0 for visible, 1 for hidden inverse, 2 for hidden single, 3 for empty cover, 4 for slice and 5 for wide turns. The scripts share a seed within a block. Different scripts consume different random draws, so comparisons across scripts do not isolate occlusion. The paired comparison is within one index.

Each task generates its pictures on that machine twice, once in each fresh Node process, sequentially. Odd seeds run glide on first, even seeds off first. The pair must match on SHA-256 of dimensions, scan, colors, clock and all RGBA bytes. The only search option that changes is glide. It adds slice-following camera candidates in Search.fit and caps the camera travel penalty for slice slots in Search.step. The timing measures both effects together.

- The renderer uses 480×270, 45 fps and two exposure samples with hands. Render time includes fixture setup, caching and hashing. Peak RSS is the child process high-water mark in KiB, including cached pixels and both directions. The cooperative ten-minute budget per variant is checked between frames. The frame limit is 450.
- Each direction reports resting-view acquisition, the decoder step loop, trace time and progress every 50 frames plus the last frame. Loop time includes lightweight instrumentation and progress output. Fit time is nested inside the beam search. Other beam time includes transitions, evidence measurement, state scoring and pruning. The residual includes pixel work, adaptation and loop overhead. Wall time stops after log validation, before observer scoring and serialization.
- The [generated test](../tests/decoder.test.js) requests six turns at seed 101. Its script builder can exceed that count. It uses 640×360 at 60 fps, four exposure samples and acquire alone. We keep its smaller search of 700 states, width 60 and 32 cameras, its start clock and 300 ms tail, and its every-fourth resting frame after acquisition. We use the current restingCamera fallback for shaded faces. No late acquisition is attempted.
- [Chrome](../src/offline/decoder/video.js) decodes media, uses canvases up to 1280 pixels and locates at up to 640. It can retry acquisition into the first 600 ms and filters intervals below 7 ms. [Analysis](../src/offline/analysis.js) starts with another reader and can run concurrent directions with interim traces, different endpoints, deeper stages and a bridge. Its first stage uses 2500 states, width 90 and 48 cameras. This benchmark runs one serial pair of final traces with no media decode, first reader, early settlement, bridge or deeper pass. The backward origin is the decoder's solved assumption. The fixture's final state, cameras, script, cover bounds and truth never enter the decoder.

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
