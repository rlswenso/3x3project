# Single-camera trial card

Print one per run, including attempts that fail before timing. Keep manual comparisons separate. Lock the execution record before reviewing tracker events.

| Setup | Observation |
|---|---|
| Trial ID, date, observer, solver | __________________________________________ |
| MacBook, browser/version, camera | __________________________________________ |
| Angle, distance, light, grip, cube colors | __________________________________________ |
| Six faces independently checked and pose | __________________________________________ |

### Camera scan

| Start or checkpoint | Observation |
|---|---|
| Camera scan / manual comparison | __________________________________________ |
| Independent sticker reference, actual pose | __________________________________________ |
| Checked acceptances / wrong / unknown | __________________________________________ |
| Wrong pose, sticker or orientation details | __________________________________________ |
| Face retries / restarts / abandoned | __________________________________________ |
| Full session seconds incl. restarts / inspection | __________________________________________ |
| Initial Scan seconds / Validation ms at finish | __________________________________________ |

Check all six faces independently. Record wrong accepted scans before retrying. For a checkpoint, check the full state and frame again before resuming. Record unavailable measurements as unverified.

### Record before looking at tracker events

| Execution | Observation |
|---|---|
| Called actions or solve start reference | __________________________________________ |
| Observed physical actions, regrip and pose | __________________________________________ |
| Active seconds ± uncertainty, actual turns/s | __________________________________________ |
| Obstructed strips and motion, injected loss | __________________________________________ |
| Execution as intended / deviation and cause | __________________________________________ |
| Verified / unverified history, observer initials | __________________________________________ |

### Record after execution is locked

| Tracker output | Observation |
|---|---|
| Elapsed time, stop source, final verification | __________________________________________ |
| Committed actions in order, pose changes | __________________________________________ |
| Wrong turns / wrong poses / omissions | __________________________________________ |
| Gap starts, checkpoints, lengths or open | __________________________________________ |
| Frozen during loss / clock continued | __________________________________________ |
| Recovery scan time / inspection / resume delay | __________________________________________ |
| Recovery state and pose correct / false count | __________________________________________ |
| Deliberate outcome met / reason | __________________________________________ |
| Match turns / match regrips / exact script | __________________________________________ |
| Replay gap-free / sequence accuracy verified | __________________________________________ |
| Delivered / processed fps, skips, stalls | __________________________________________ |
| p95 ms, frames ≤150 ms / processed, origin | __________________________________________ |
| First failure, conditions, one change to repeat | __________________________________________ |

For A–C use seven turns divided by the active seconds. A gap makes the run incomplete. A checkpoint can establish an endpoint only. An unresolved finish retains full elapsed time. Transfer the observations to [trials.csv](trials.csv) using the [field guide](README.md). Use notes for scan details and keep a separate tally of attempts that never started.
