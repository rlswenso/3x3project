# Run the single-camera study

**Current recording build.** For a local test use the [recording instructions](../docs/usage.md#record-and-time-a-solve). At Review, keep the original camera clip and matching diagnostics together if investigating a failure. The [three local replay commands](../docs/verification.md#second-cabled-phone-attempt) test the detector with sequential samples, the live worker at file speed and the post-solve recognizer separately. The older **Try live tracking** steps below apply to the comparison at `#live`.

**No physical measurements have been taken.** Keep these sheets with the observer, outside the app. There are 30 ordinary trials, six controls and challenges, and five complete solves. The observer can score manually with the [printable card](scorecard.md) or fill in [trials.csv](trials.csv). Use one copy per browser and setup. Keep logs local. No camera footage is needed.

## Prepare the experiment

1. Follow the [launch instructions](../README.md). Use the built-in MacBook Pro camera with the preview and model visible. Start in diffuse light with all sticker seams distinct. Record browser and version, laptop angle, starting distance, lighting, camera, cube, grip and observer under a short setup code.
2. Check the physical centers. This build expects **U white, R red, F green, D yellow, L orange, B blue**. Use those original center names throughout the trial, including after regrips. Record other color schemes as separate compatibility checks.
3. Start each ordinary or deliberate trial solved. Use a fresh user scramble for each complete solve. Before scanning, independently verify all six faces. For a mixed cube transcribe the 54 stickers in center order as described below. Ask another person to check them. Keep the reference, script and scoring sheet outside the camera view and the app.

## Scan and start each trial

1. Select **New trial** after the previous run, then **Open camera**. Show the cube anywhere in the picture, large enough to see the seams. Hold one corner briefly, then rotate the **whole cube** to the opposite corner. Keep the layers fixed. Any order works. Watch the six miniatures fill in. Gray stickers are unknown.
2. Show any missing center and its eight stickers. For an orientation warning show the face beside a neighbor. While scanning, show a misread face again or click its miniature to retry it. Record repeated glare, any center color corrected by clicking the video, retries and full restarts. Score scans with human color correction separately from fully automatic ones.
3. At **Scan passed**, compare the entire assembled model with the independent reference. Drag or use the arrow keys to inspect hidden sides, then double-click or press Home to reset. An accepted reachable cube can still be the wrong read. If it differs, log the error and restart the scan before timing.
4. Set the cube down with two adjacent faces visible. After the visible match, select **Try live tracking** and wait for **Ready**. For scored runs, avoid untimed layer turns after the scan. The live preview can change the initial state if you turn layers before starting. Confirm the physical state and start again if needed. For the scripts, hold white on top, green toward the camera and red on camera-right. Tilt enough to expose adjacent stickers. Check the displayed Up, Front and Right centers against that pose. The cube can move and tilt freely as long as the relevant stickers and moving strip remain visible.
5. Shield tracker decisions and the log from the solver and execution judge after checking the start. A second person can monitor the clock or inject a drop. Click **Start trial**, allow a brief still baseline and independently time the action window. Hold still for a second after the last action, then click **Finish**.
6. Before inspecting the event log, record what actually ran, whether execution deviated and any uncertainty. Retain excluded deviations as `execution=deviation`, add a replacement row with the same ID and keep the original observations. A tracker miss, gap or slow reading is never an execution deviation. Copy Diagnostics and choose **Save log** before resetting.

### Score the scan separately

For the scanner-only milestone, stop before enabling live tracking. Use the [Chrome check and independent comparison tool](../docs/usage.md#check-a-known-scramble).

Use the [card](scorecard.md) and the CSV `notes` field for each attempt. Keep a separate tally for starting scans and recovery scans. The scorer evaluates the tracking sample and does not aggregate scan errors.

- Compare each accepted camera result with the independently known 54 stickers, including any wrong results caught before starting. Report wrong accepted scans divided by independently checked acceptances. Record unverified results separately. Record incorrect camera poses separately from sticker errors.
- Count attempts needing any repeated capture divided by all attempts. Also report individual face retries, full restarts, abandoned scans, and the affected face, sticker or orientation. Include attempts that never reached the timer. Keep those on paper or in a separate scan ledger so they cannot inflate the tracking sample.
- For a completed camera start, copy **Scan** in seconds from the first analyzed frame to the result, and **Validation** in milliseconds spent resolving the final assembled input. Both appear in Diagnostics as soon as the starting scan passes. Before timing, compare the six groups under Starting scan against the reference. Also time the full session from first presentation through correct acceptance, including restarts. Keep manual inspection time separate. For abandoned or recovery scans record observer timing and mark unavailable validation measurements unverified.

### Manual comparison runs

Use **Manual entry** or **Manual checkpoint** only as a separately labeled comparison. Keep these runs on a separate sheet. Record a failed camera scan even when manual entry succeeds afterward.

Read each face directly from outside, left to right and top row first, in U R F D L B order. Put B above U, F above D, and U above each other face. Write each sticker’s matching center letter. Select the actual Up and Front centers and check Right before confirming. For solved, **Use solved** gives the string below. Show two neighboring faces for the camera check.

```text
UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB
```

## Ordinary runs · A01–C10

Use [scripts.md](scripts.md). Turn clockwise as seen **looking directly at the named face from outside**. Reverse that direction for a prime. A half turn counts once. Read the call column from the camera’s unmirrored perspective, which can differ from the solver’s left and right. Rehearse the viewpoint before scoring. Whole-cube x brings F to the top, y brings R to the front, z brings U to the right. The center column translates the calls into canonical moves for comparison with the log.

Each speed has 70 layer turns and ten regrips. In camera positions, 35 turns are near (U R F), 35 far (D L B). Each face occurs 11 or 12 times. Each of clockwise, inverse and half turns occurs 23 or 24 times. Each of the nine single-axis regrips occurs at least once. The order is randomized and fixed for repeats.

Aim for roughly seven seconds, then 3.5 seconds per script, then a natural pace. Time from the onset of action one through completion of action eight using an independent stopwatch. Include the regrip in that interval. Report seven layer turns divided by those seconds and record timing uncertainty. A spoken cue list can limit speed. Let the solver learn the calls before natural runs. Report achieved rates even if the target pace was missed.

**Finish all eight actions through a gap.** Leave ordinary losses open until finish so checkpoint entry cannot change the speed. A gap makes the script incomplete even when later evidence matches its endpoint.

## Deliberate trials · D01–D06

Scan the solved cube afresh each time. D01 checks pose alone. For every loss trial, require a visible gap, the last confirmed state and pose held, continuing elapsed time, zero guessed events, and either an independently correct checkpoint or visible unresolved coverage. Verify the timing and event order at review. Record any behavior you could not verify.

| ID | Physical action | Required observation |
|---|---|---|
| D01 | Regrip y once with every layer fixed. | One pose change to U up, R front and B right. No turn, gap or clock interruption. |
| D02 | Show F straight on for a full second. Shield any visible neighboring strips with a card. Turn B once while all its moving strips stay hidden. Hold this view and finish. | Evidence loss starts a gap. The unchanged visible front cannot prove what moved. Finish with the gap open. |
| D03 | Fully cover the cube, do R then R′ and reveal the solved cube. Independently check all six faces. Use **Rescan cube**, show both opposite corners, then return to U up, F front. Check the pose and choose **Resume trial**. | The app waits through the cover, and retains the gap even after the same-state checkpoint. Review forward and back across that jump. |
| D04 | Ask the operator to trigger **Diagnostics → Simulate 500 ms stall** as a quick R begins. Verify that the injected interval overlaps the turn. Hold still afterward and finish. | Processing skips input while timing continues. No turn may be inferred from the new endpoint. Mark this as an injected loss. |
| D05 | Turn just the middle slice between L and R one quarter like L (M). | Treat this unverified action as a loss. No inferred outer turn or regrip. |
| D06 | Turn R and its adjacent middle slice together one quarter like R (Rw). | Treat this unverified wide turn as a loss. No inferred outer turn or regrip. |

For D04–D06 leave the gap open or rescan the whole cube. The model stays frozen while rescanning. Resume only after independently checking all 54 physical stickers **and** the orientation. Compare the logged checkpoint with that reference after the run. A recovery never proves the intervening moves. Count a resume without sufficient evidence or with an incorrect state or frame as a false recovery. Distinguish operator transcription errors in the notes. Use the replay controls to confirm the model never interpolates across a gap. A second observer can watch the clock alone during loss. When solo, leave unconfirmed fields blank.

## Complete solves · S01–S05

Use five fresh user scrambles. Independently verify each start and perform a fresh camera scan. Solve naturally to physical completion even if coverage fails. Finish manually. Leave a gap open if you cannot verify a checkpoint. Record rescan duration, manual inspection time and delay before pressing Resume separately. Record gap-free replays, gap times and lengths, finish verification, and failure conditions. Mark sequence history `unverified` wherever an independent turn-by-turn record is unavailable. Gap-free coverage alone cannot establish sequence accuracy.

After the five baseline runs, repeat recurring failures with **one** factor changed. Keep repeats in a separate sheet linked to the original IDs. Record whether the distinguishing strips were visible and whether a pose error, glare, blur or a processing stall could explain the loss.

## Fill and score the sheet

From the project folder, copy the untouched template. The JSON command is optional and reads a downloaded trial log locally. Substitute the actual file path. It prints the ordered action tokens, gap count and durations. Compare against the full timestamped log to locate errors relative to gaps and checkpoints.

```sh
cp -n operator/trials.csv operator/session-safari.csv
node operator/score.mjs ~/Downloads/trial.json
node operator/score.mjs operator/session-safari.csv
```

Use comma-separated UTF-8 with the original headers. Enter plain numbers without units. Leave unknowns blank, and use zero for observed zero. Quote notes containing commas. A [paper card](scorecard.md) can be transcribed afterward.

| Columns | Entry |
|---|---|
| trial, execution, history | Keep the given ID. Use `ok` for performed as intended, `deviation` for a marked execution error. Use `verified` for independent history or `unverified` otherwise. Name the evidence and observer in notes. |
| active_s, transcript | For ordinary runs, enter the independently timed action window in seconds. For ordinary and deliberate runs, enter committed moves and regrips in order separated by spaces, e.g. `B L2 z`, or `-` for none. Omit initial pose, gap, checkpoint and finish tokens. Never fill from the expected column. |
| gaps, recovery_ms | Count gap starts. Enter one duration in milliseconds per gap separated by spaces, e.g. `840 2510 open`. Use `open` for no recovery. Leave durations blank for zero gaps. |
| wrong_turns, wrong_poses, false_recoveries | Align to observed actions by time. Count wrong layer, direction, amount and extra commitments once per wrong event. Count incorrect or extra regrips separately. An omission harms exactness without adding a wrong commitment. For unverified solves leave unknown counts blank. Enter independently confirmed false recoveries even on unverified solves. |
| freeze_ok, clock_ok, outcome_ok | For D02–D06 use `yes` or `no` for the frozen model during loss, continuously advancing time and correct outcome in the table. For D01 fill only clock and outcome. |
| delivered_fps, processed_fps, skips | Copy both frame rates and skipped frame count for this run. Record callback method and stalls in notes when available. |
| p95_ms, within_150, processed, latency_origin | Copy p95, number of processed frames at or below 150 ms, total processed and timing source (`presentation`, `callback` or `mixed`). Callback timing excludes prior wait. Keep fallback results separate when comparing browsers. |
| conditions, notes | Enter the setup code, scan or manual source, scan results, timing and retries, lighting, angle or grip changes, speed uncertainty, observer, deviations, where coverage failed, actual vs expected actions, recovery method and finish verification as applicable. |

## Interpret the sample

The scorer compares ordered transcripts and reports matching turn lists and regrip lists separately. Exact scripts require both in the right order with no gap. Gaps per 100 executed turns equal 100 times gap starts divided by seven times the number of scored ordinary scripts. Report the recorded cadence, skips, per-run p95 and conditions alongside the gate. For a pooled nearest-rank p95 of at most 150 ms, at least 95% of **all processed frames** in the sample must be within 150 ms. Summing those counts avoids averaging percentiles. Keep injected losses identifiable.

The proposed gate needs at least 9/10 exact at **each** speed, zero wrong committed moves or false recoveries, correct handling of every deliberate trial and the latency target. The scorer takes the conservative position that a wrong committed pose also blocks progress because it can corrupt subsequent notation. It checks ordered transcripts for wrong or extra commitments even if the observer omitted a tally. A missing action alone costs exactness.

The latency gate remains pending if any trial has callback-only or mixed timing. Those measurements omit some of the delay before processing begins. Other observed failures still count. There is no separate numerical gate on the five solves. Unknown histories stay unverified. Missing required results remain pending. Check actual speed, timing source and deviations before accepting any automatic summary. A passing script report applies only to the sample and conditions supplied.

On a miss, name the first failing condition. Repeat the same actions at the same speed. If a distinguishing strip was visible, isolate center calibration, blur, pose estimation and frame stalls one at a time. If motion was hidden, try one practical laptop-angle adjustment. Only if the evidence still stays hidden on at least three repeatable trials at a target speed after that adjustment should a synchronized iPhone side view be tested with those same scripts. Compare exact counts, wrong commitments and latency. Broader claims require additional laptops, lighting and color schemes. Hand-pad timing and automatic solved stopping remain separate later validations.
