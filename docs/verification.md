# Verification record

**Hardware decision pending.** The observer template contains 41 planned trials. No physical sequences, full solves, accepted scans or reference-timer endpoints have been independently scored. All counts below come from software checks unless explicitly labeled as observations.

## Recording checkpoint

On 25 December 2026 the default workflow changed to local recording, automatic timing and analysis after set-down. The [Chrome guide](usage.md#record-and-time-a-solve) describes manual fallbacks. The [legacy comparison](experiment.md) remains isolated behind `#live`.

After the second cabled phone changes, `npm run check` passed lint, formatting and 279/279 Node tests. Chrome checks used 159.0.8154.113. The blank observer sheet still reports 0/41 independently scored physical trials.

### First paired camera original

The 25 December follow-up supplied the app's original 1280×720 VP8 WebM and matching diagnostics. The operator reported four slow turns. No reference turn sequence, grip history or independently measured endpoint times accompanied the files. The measurements below describe one trial on this Mac. No user footage or sticker state is included in the project.

**The saved attempt.** Chrome reported a 60 fps track with `resizeMode` set to `none`. The whole 82.632 s file contained 4,954 pictures at 59.94 fps, five repeated timestamps and a maximum interval of 126 ms. The portion decoded from 75.646 s through the end had 420 pictures, no duplicate timestamps and a maximum interval of 21 ms. This includes the entire marked solve. The file alone cannot identify sensor repeats, optical zoom or phone-side cropping.

The live report recorded 6,964 preview callbacks, 33 missed presentations, 6,960 returned hand observations, three waiting-image replacements and no late results. The 95th percentiles were 13 ms from capture to callback and 34 ms for decision age. The timer found 4,877 missing desk matches and 1,480 missing pairs, with four Ready entries and three losses. Recording had already run for **76.649 s before automatic lift**. Manual stop came at 82.629 s, giving 5.980 s. No camera footage covers setup before the recorder started. A returned observation may contain no valid hands.

**Framing and exposure.** The nominal cube edge near lift was about 216 native pixels, 30% of picture height. A color-mask estimate of the raised cube at 77.55–80.65 s came within roughly 44 native pixels of the top. The mask touched the edge earlier in preparation. This is an estimate from visible colors and can miss covered stickers. During those 186 raised pictures the grid detector found no face in 53, one in 131 and two in just two. These are detector counts, not a manual visibility assessment. At the desk the top face showed clipped whites and orange shifting toward yellow. An early four-second GPU replay had two hands in 240/240 pictures and just six desk matches with the old code. On the same first four seconds, the revised matcher accepted 227 of 240 pictures, including 221 via the exposure check. This evaluates recognition of the supplied starting state. It cannot measure the accuracy of a six-face scan.

**Timing replay.** Sequential replays used the same GPU hand model on distinct presentation times and simulated a 45 ms recorder startup. The paced run also exercised frame replacement and scheduling. Neither can reproduce observations before the file began. The reported live lift did occur even though the old software missed lift when replayed.

| Local replay | First Ready | Ready windows / losses | Lift | Placement | Confirmation |
|---|---:|---:|---:|---:|---:|
| Previous sequential | 42.133 s | 6 / 6 | missed | — | — |
| Revised sequential | 1.103 s | 10 / 9 | 76.664 s | 80.780 s | 81.149 s |
| Previous paced | — | 6 / 6 | missed | — | — |
| Revised paced | — | 10 / 9 | 76.664 s | 80.780 s | 81.168 s |

The paced tool omits first Ready time. In one revised paced run the test harness skipped eight late inputs before the worker. The hand worker returned 4,856 observations with no expired or late responses. Check age p95 was 22 ms. These are replay measurements under local scheduling.

The revised sequential pass produced 829 Ready observations and 2,502 desk matches over 4,860 pictures through confirmation. The previous pass produced 294 and 1,637 over 4,948 pictures through the file tail. A development run entered Ready twice with a 250 ms old desk match. Both windows ended 15 ms later. The [freshness check](timing.md) removed those flashes. Some longer interruptions remain during hand movement, landmark loss and changes of cube position. More Ready windows also mean more chances to lose Ready. The replay estimate of 4.116 s ends about 1.85 s before the original manual stop and does not replace the operator's saved time.

**Moves.** Chrome reproduced zero confirmed moves and zero suggestions with the previous worker. The gap began at +15 ms. The revised worker matched 29 timed pictures, bridged one masked center and opened a gap at +514 ms during pickup. Of the next 322 samples, 11 supplied two readable grids and none supplied two complete grids. The full and alternate readers agreed on four possible turns. Both pruned alternatives. The [sampling comparison](engine.md#short-original-recording-and-sampling-sensitivity) separates this effect from the initial pose changes. With the original timing, the review interval was +1.032 to +4.148 s. **Zero confirmed moves** remains the correct log result.

**Automatic stop check.** Keeping the original clip and changing only the in-memory timing marks exposed a second failure. With an end at 80.780 s the newly visible adjacent side fell just outside the timed interval. Without using release evidence, all three simulated starts (76.647, 76.6486 and 76.664 s) returned no suggestions. With the [automatic release filter](engine.md#looking-for-turns-after-a-gap), 14 additional pictures provided two repeated views per reader. All three returned the same four candidates within the timed interval. Only the first 250 ms after contact were eligible. The file extends past confirmation, so this comparison does not exercise actual recorder finalization at that point.

**Browser verification.** Using Chrome 159.0.8154.113 on loopback with nonlocal requests blocked, opening both original files together took 6.71 s of worker processing. Review displayed four unverified turns in fixed centers, a conditional alternate grip and a working seek to +1.032 s. A separate operator worker run took 6.58 s versus 13.73 s with the previous worker. The original diagnostics recorded 12.48 s. These are single runs, sensitive to scheduling. The [media comparison](media.md) measures decoding separately.

**Software checks.** Lint, formatting and 299 Node tests passed. Generated Chrome trials exercised paired import, mismatched media, strict saved logs, automatic and manual timing, missing input, correction, gap review, a four-move file, camera framing, printed-center scanning, hand-worker startup and WebM, AVC and HEVC decoding. A separate generated sweep at 30 fps (seed 857271) gave 8/8 exact offline sequences at 3 turns/s, 7/8 at 5 turns/s and 8/8 at 6 turns/s, with one incomplete sequence and no wrong commitments. The physical observer sheet remains at 0/41. No generated sequence or camera replay was counted as an independently scored trial.

Use **Open log or recording** to [reopen the pair](usage.md#reopen-a-recording) without a camera or rescan. For separate timing and reconstruction reports use the [operator commands](#second-cabled-phone-attempt). Reanalysis never imports previously proposed moves or changes the supplied files.

### Second cabled phone attempt

On 25 December the 11.31 AM screen capture showed a successful scan, recording underway during several Ready losses, the cursor selecting **Start manually** just before the layout changed at 48.762 s, an automatic set-down and elapsed time of 29.381 s. Review reported a gap from +399 ms, four possible turns and no logged move. Neither the original camera file nor an independent action or contact timeline was available.

**Input.** AVAssetReader returned 6,714 screen pictures across about 122 s. From 49 to 78 s, the screen had 1,654 pictures. Median, p95 and maximum intervals were 16.67, 25 and 33.33 ms. Of 1,653 adjacent preview pairs, 398 barely changed (RGB RMS at most 1 on an 8-bit scale, resized to 160×90 and excluding a two-pixel border). During preparation the screen interval reached 158.33 ms. These numbers cannot diagnose the USB link, camera, preview callback or recorder. There is no network transport of camera frames in the app.

**Scan.** Sampling every frame, every other frame at both offsets and every third frame at all three offsets gave six completions at 10.333–10.417 s. All agreed with the 54 displayed labels. This is consistency on one compressed screen preview. There was no independent transcription of the cube. No scanner acceptance threshold changed here.

**Timing.** The previous CPU rules yielded eight Ready windows and no lift in a sequential replay with at least 24 ms between samples. See the [timer checks](timing.md) for the palm rotation, clipped pickup and release changes. A full-cadence sequential GPU replay from 16.500 s requested recording at 17.908 s, entered Ready at 18.500 s and estimated lift at 20.342 s and placement at 21.520 s. This earlier pickup and return occurred during setup, before the longer timed solve. A separate replay from 47.900 s with a simulated manual start at 48.760 s estimated placement at 78.145 s and confirmed it at 78.487 s. An independent contact time is unavailable.

**Stationary cost.** In a paired diagnostic over 258 pictures at 640×360 from 16.500–21.400 s, rerunning detection, surfaces and acquisition averaged 5.83 ms. Testing the current image against the recent measured projection first averaged 1.16 ms including 40 full searches. The two methods agreed on all 220 matches and 38 failures. A match requires at least two centers, 13 agreeing stickers, no strong conflict and under 10.5% probe error. Full acquisition remains mandatory at the first observation, on a failed check, after 180 ms without a match or on a size change.

**Model cost.** Separate sequential runs on the same 258 pictures gave the following worker round trips. The GPU probe used the same local model with its delegate changed. It had a large first-use stall. Subsequent trials with two blank startup images before the first real input had maxima of 29.1 and 30.6 ms for the real inputs. Before those inputs, startup took 1,002 and 381 ms. Cache state, load and browser configuration can change these times.

| Delegate | Median | p95 | Maximum including cold first input | Two hands found |
|---|---:|---:|---:|---:|
| CPU | 36.6 ms | 62.5 ms | 127.7 ms | 182 |
| GPU | 12.3 ms | 18.0 ms | 6,843.9 ms | 183 |

**Scheduling.** The [paced harness](../operator/pace.mjs) decodes the supplied screen clip in Chrome, presents the preview crop against its source timestamps and drops input over 16 ms late instead of bursting to catch up. It runs the actual [worker queue](hands.md) and session with a simulated 45 ms recorder startup and a 16 ms expiry check. Decision age starts at scheduled presentation and ends after desk and hand checks. This includes decoding delays after the scheduled instant, excludes the camera and display, and can vary with other processes. The first three repeats below all exited at the first confirmed return. Each had one Ready entry, zero Ready losses and zero intervals over 180 ms between timing observations.

| GPU pass | Checks | Late harness input | Pending replaced | Decision age p95 | Check interval p95 | Lift | Placement |
|---|---:|---:|---:|---:|---:|---:|---:|
| First | 243 | 4 | 30 | 46 ms | 34 ms | 20.342 s | 21.528 s |
| Second | 256 | 5 | 17 | 44 ms | 34 ms | 20.342 s | 21.520 s |
| Third | 257 | 1 | 19 | 44 ms | 34 ms | 20.342 s | 21.520 s |
| Final check after the slower pickup adjustment | 266 | 5 | 6 | 33 ms | 34 ms | 20.342 s | 21.520 s |
| Later manual interval | 1,646 | 6 | 93 | 36 ms | 34 ms | 48.760 s manual | 78.145 s |

The later paced run confirmed placement at 78.565 s on its playback clock. Processing deliberately favors the latest available picture. No result here establishes zero camera drops, live latency or timer accuracy. Sequential CPU placement estimates on this first pickup varied by 167 ms across seven sampling schedules. Before GPU warmup, two exploratory paced CPU runs using the newer queue produced just 83 and 76 checks up to 21.4 s, with one missed lift under load. A recovered UI state alone is insufficient evidence.

**Reconstruction.** The [worker replay](engine.md#later-29381-s-attempt) marked a gap at +350 ms on the cropped screen video and confirmed **zero moves**. Of 891 later pictures sampled, only 30 had two independently readable grids. Seven proposed opening turns survived the revised agreement check. They remain unverified and cannot update the cube, move count, rate or log automatically. The difference between screen replay and the original result illustrates sensitivity to resampling. See the [local processing decision](reconstruction.md#decision-after-the-two-cabled-phone-trials).

**How to repeat.** Use [Save video and Save diagnostics](usage.md#diagnosing-a-missed-pickup-or-turn) together at Review. Supply the two local paths from one attempt to these commands. The timing tools replay an original from its first available picture, so they lack any pre-recording rest. The sequential tool waits for each inference. The paced one includes worker contention and uses the delegate requested by the diagnostics if available. The reconstruction tool uses the marked interval. None requests a camera or writes an output clip.

```sh
node operator/timing.mjs "$VIDEO" "$REPORT"
node operator/pace.mjs "$VIDEO" "$REPORT"
node operator/reconstruction.mjs "$VIDEO" "$REPORT"
```

For this particular screen video the two crop records were `[0,391,678,1331,748]` and `[48760,731,767,1561,878]`. Timed GPU plans used `delegate` set to `GPU`, no minimum sample interval and ranges 16,500–24,000 ms or 47,900–78,500 ms with `manualStartMs` of 48,760 in the latter. Move analysis used 48,745–78,126 ms. No camera or screen media is stored in the project.

The [diagnostic export](../src/offline/diagnostics.js) keeps callback spacing, video clock spacing, optional [capture and presentation times](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback), observation spacing and decision age separate. Durations use millisecond buckets rounded up, with p95 capped at 1,000 ms and a separate uncapped maximum. A count of zero means unavailable. The recorder's decoded PTS intervals come from the video file. Model loading, waiting-image replacements, expiry, late responses and desk interruptions have their own counters.

### Cabled phone follow-up

The 93.45 s screen video showed a mid-scan correction, repeated preparation prompts, a 23.337 s timed interval, a manual stop and an open gap from +40 ms. No camera original or independent action sequence was available. Local checks were separated by stage.

- [Scan](#scanner-replay-with-the-cabled-iphone) matched all 54 displayed stickers after a simulated repair. The earlier views that populated the scan are missing.
- [Desk timing](timing.md#usb-phone-screen-replay) rejected both hands because a wrist was outside the picture. Using consistently visible knuckles advanced the first Ready in a simulated replay by 4.925 s. Repositioning still interrupted readiness. Two resampling schedules detected placement with the revised release check.
- [Grip tracking](engine.md#early-pickup-loss-on-the-reported-iphone-attempt) continued through more of the pickup but still lost the cube before confirming a move. [Searching after the loss](engine.md#cabled-phone-screen-replay) proposed part of the opening for review. The automatic result remains incomplete. No network or USB fault was established.
- Browser checks for framing, the hand model, codecs, camera switching, recording, review and the legacy tracker passed using generated inputs. Some end-to-end runs stopped after automatic timing. Three instrumented runs completed, then a separate trace reproduced the stall inside Playwright’s `page.unroute` when switching from synthetic hands to the real local worker. The test now keeps the route in place and forwards subsequent requests to the original worker. This operation exists only in the test harness. Three consecutive loopback runs passed after the change without tracing. The checks include gap suggestions, manual draft correction, log isolation and explicit video download.

For the next physical comparison keep a camera original with **Save video** and its matching **Save diagnostics**, plus the independently performed moves. The clip includes time before lift. Preserve the full video when marking the interval. Start with a stationary pickup and release, then repeat with a short known sequence and finally a natural solve.

### One screen recording

A 3024×1964 macOS screen recording of the earlier app showed **Scan passed** by 10.9 s and a trial gap at +284 ms. The app reported one missed presentation and weak evidence at the blue center. The displayed time ended at 3.641 s with zero moves and one gap. No network transport of the camera feed was involved in that app. A preview callback count does not diagnose a sensor drop.

I compared decoded presentation timestamps from macOS AVAssetReader using an uncompressed video output and the local Chrome demuxer and WebCodecs decoder. Both returned 1,516 distinct pictures by timestamp. All had a partner within 0.003 ms. Chrome decoded the file in about 1.67 s in one run, excluding pixel conversion and recognition. The last picture was at 28,508.33 ms while the asset duration was 30.23 s. The longest gap between decoded pictures was 183.33 ms at 1.125 s, before scanning. From 24.7 through 28.4 s the largest decoded interval was 33.33 ms. These are **screen** timings. Repeated screen pictures may show the same webcam frame.

Two local resampling paths reached a scan at 10.575 s and 10.492 s respectively. No independent facelet transcription was supplied. Between 17 and 26 s the landmark model found a pair of hands in 257/257 sampled views. With simulated recorder startup, Ready persisted for 176 samples around 18.61–24.79 s. The color fallback alone never qualified the hands. The timer did not confirm a lift in the sampled interval through 28.4 s. See [timing evidence](timing.md#evidence). A screen video of an earlier manual test cannot validate automatic start or stop accuracy.

With a separately selected 24.700–28.400 s interval, the [offline engine](engine.md#local-screen-capture-replay) matched 43 views. It committed no moves and marked a gap at +1,425 ms due to inadequate visible stickers during motion. The largest interval after subsampling was 41.67 ms. The later gap on this resampled input cannot establish an accuracy gain. All processing was local, with no camera capture and no source clip in the project.

### Chrome integration

`npm run offline:chrome` drives [the actual page](../tests/solve-browser.mjs) with generated 640×360 and 640×480 canvas streams in Chrome. `USE_LOCAL=1 npm run offline:chrome` targets the running loopback server. No physical camera permission is used.

- Switch from a 16:9 simulated laptop to a 4:3 simulated phone, check track shutdown and verify the new dimensions in the preview and recording. Accept and compare all 54 stickers of a mixed scan. Force the labeled color fallback for synthetic ellipse hands. Qualify both rests, acknowledge the real browser recorder, lift, pick up and release. Withhold four preview callbacks during the attempt. Check both timing sources, an empty turn list, the retained live preview, separate video timestamps and absence of an invented gap.
- Exercise cancellation, edited timestamps and notation, saved-log import, replay without video, explicit video removal and camera close. Test a manual start with the actual local landmark worker loaded. Withhold five preview callbacks during a turn. Reconstruct `R U R' U'` from the generated VP8 recording and again via local file input. Export the actual video and report from this generated trial, run the operator reconstruction tool in a separate local browser and compare all four moves, their timestamps and total duration. Exercise stop-and-mark recovery, interval editing and navigation cleanup.
- In one loopback run Chrome 159.0.8154.113 reported 51 decoded pictures over a 1.635 s clip and 0.16 s of analysis for the automatic no-turn case. The four-turn clip gave 101 pictures, 3.313 s of video and 0.49 s of processing. Both include lead-in. Times include demux, decode, conversion and analysis inside the worker. They exclude startup of that worker, camera exposure and recorder finalization. They cannot predict a normal solve.
- [Generated container tests](media.md), [hand model checks](hands.md), [direct recognition comparisons](engine.md) and the legacy `npm run chrome` path passed. Repeated checks of the same generated input do not increase the physical denominator.
- During framing work one earlier 640×360 loopback run stopped progressing after automatic timing. Its cause is unknown. Two reruns completed. After adding the 4:3 device switch, the loopback test passed with all 54 stickers correct and 51 decoded pictures at 640×480 for the automatic case. The 640×360 manual run recovered `R U R' U'` from the recording and the file import.

### Camera framing

In Chrome 159.0.8154.113 a generated 1280×960 camera with bright markers at the top and bottom produced a 1280×720 stream with both markers missing under the previous 1280×720 and 60 fps preferences. Adding only `resizeMode: { ideal: 'none' }` fixed that case. A generated 2560×1920 camera still lost both markers with those preferences. Removing the height preference preserved both sources. The width and frame rate preferences remain.

`npm run framing:chrome` feeds a [generated border pattern](../tests/framing-browser.mjs) into Chrome’s fake camera so the browser actually negotiates the stream. The test samples all four edges and the dark center in the on-screen preview, in the video element and in the locally recorded clip after decoding. One run retained all edges at 1280×960 (11/11 decoded frames), 1280×720 (11/11) and 2560×1920 (12/12). All three reported browser resize mode `none`. These repeated images test framing only. They cannot measure optical coverage, macOS auto-framing, real-time capture performance or the cause of any particular iPhone view. See the [physical framing check](usage.md#if-the-iphone-looks-zoomed-in).

### Encoded resolution checks

`npm run phone:chrome` uses generated 1280×720 frames and the actual Chrome analysis worker. It is a codec and pipeline test, without an iPhone. With a nonzero video epoch, both 60 fps HEVC MOV and 30 fps AVC MP4 recovered `L2 F'` for a large cube. Deleting ten consecutive HEVC pictures produced a gap. In a small-cube AVC sweep (`SMALL_CUBES=1 npm run phone:chrome`), the nominal cube edge in the initial analysis image ranged from 30–51 pixels. This varied scale only on one repeated action script. Of those 22 cases, 13 were exact, nine incomplete and zero wrong. Six clips triggered a higher-resolution pass. Five of those recovered the path and one preserved the gap. When testing, move closer before choosing a higher nominal frame rate if sticker boundaries are poorly resolved.

### Irregular action timing

`FREE_CADENCE=1 OFFLINE_SEED=633281 npm run offline:sweep` runs four generated eight-turn sequences at each nominal speed. A turn lasts 90–110% of its nominal period including a pause of up to 16%. Endpoints can fall between samples. This seed was selected after the first variable-cadence fixes. Exact requires no wrong turns, extra poses or gaps. Both methods received identical uncompressed inputs without hands.

| Nominal turns/s | Offline exact / wrong / incomplete | Forward exact / wrong / incomplete |
|---|---:|---:|
| 1 | 3 / 0 / 1 | 3 / 0 / 1 |
| 2 | 4 / 0 / 0 | 4 / 0 / 0 |
| 4.5 | 4 / 0 / 0 | 4 / 0 / 0 |

This is 11/12 exact for both methods. The earlier seed 94519 exposed a slow onset problem and was used during development. An incomplete result remains a failure of full reconstruction. Neither comparison replaces the physical study.

### Fifty-turn generated solves

The [sweep](../tests/offline-sweep.mjs) also compares five 50-turn scripts at nominal 4.5 turns/s. Independent observer strip cycles derive a scrambled start by reversing each script. Each route ends solved. Both recognizers see the start and pixels, with no target route or solved-state input. The two rates sample the same translation and turn timing, with additional in-between frames at 60 fps. They are five paired scripts, not ten independent solves.

```sh
LONG_SOLVE=1 VIDEO_FPS=30 OFFLINE_SEED=411029 npm run offline:sweep
LONG_SOLVE=1 VIDEO_FPS=60 OFFLINE_SEED=411029 npm run offline:sweep
```

| Simulated rate | Offline exact / wrong / incomplete | Confirmed turns before gap or finish, in script order | Forward exact / wrong / incomplete |
|---|---:|---|---:|
| 30 fps | 2 / 0 / 3 | 25, 2, 1, 50, 50 | 1 / 0 / 4 |
| 60 fps | 4 / 0 / 1 | 44, 50, 50, 50, 50 | 1 / 0 / 4 |

All offline gaps arose from insufficient evidence to separate turn trajectories. The inputs contain no hands, changing grip, exposure blur, variable encoding latency, compression or independent physical execution. Extra temporal samples helped two scripts under these conditions. Check actual decoded cadence, lighting and sticker visibility before drawing conclusions about either camera. A 60 fps setting by itself cannot predict these results.

### Made-up readings through the join

[This test](../tests/join-properties.test.js) makes short solves and what each search might read of them, with no pictures, and plays them through the real analysis in several orders of arrival. It checks that no log holds a move that was never made, that a log resumes after a gap in the state the cube held at that time, that no verified log has moves missing, that the order changes nothing, that the record of lost turns (if this version has one) never changes the log, and that the searches come to an end.

The join breaks some of this today. `tests/fixtures/join-known.json` lists the seeds that fail in each class. Any other seed that fails turns the test red, which names it and prints its smallest form as a join case. A listed seed that is right again only gives a note to shorten the list. A listed seed that fails in another way within its class is not noticed. After a gap, a state that the cube left up to 240 ms before also passes, as a search can read the start of a turn that late. That is often the state one turn too old. The state after a turn passes as soon as that turn has begun, so a resume that comes before the turn has ended passes too. A right resume a little later than 240 ms can be flagged. The rates say how often made-up mistakes get through, not how often a real solve fails.

```sh
npm run join:sweep                   # 20,000 seeds against their stored lists
npm run join:sweep -- 50001 100000   # 100,000 seeds from 50001 on
npm run join:sweep -- --seed 4       # the failures of one seed
npm run join:sweep -- --store        # new lists, only after the two checks below
```

`--store` replaces both lists with whatever fails at that moment, so a new failure stored with a fix counts as known from then on. After a fix, first run `npm test` and `npm run join:sweep` against the old lists. Store new lists only when every new seed they name is fixed, or accepted with its reason in the pull request.

## Scanner replay with the cabled iPhone

The 25 December recording began with five faces already stored. The source is a screen capture with overlays and repeated presentations. Comparing thumbnail colors at half-second intervals against the final app display, even after allowing quarter turns, found differences on red, yellow and blue at the beginning. By 8 s only blue differed. At 10.05 s four stickers on green and one on orange were marked unclear. The final display showed white in all five positions. Blue agreed with the final display by 10.56 s. The earlier views that populated the three different faces are unavailable.

Local replay used 1,093 timestamped 640×360 preview crops from 0 to 19.24 s. A second simulation preloaded only the earlier blue thumbnail pattern, assigning colors from the original fresh replay's measured palette. This reproduced the six incorrect color counts at 8 s and the five unclear stickers near 10 s. In this simulation, replacing a warm white center with a cooler one at 9.958 s invalidated previously accepted whites on other faces. The simulation cannot recover the camera's original RGB values or the app's prior scan history.

| Initial data | All frames, before → after | Agreed by 10.5 s | Agreed by 13.4 s |
|---|---:|---:|---:|
| Empty scanner | 11.550 → 10.192 s | 0 → 9 | 3 → 9 |
| Simulated prior blue reading | 13.017 → 10.192 s | 7 → 8 | 9 → 9 |

Each row uses ten sampling schedules, taking every first, second, third or fourth decoded frame at every starting offset. All schedules eventually agreed with all 54 final **on-screen** stickers on both versions. The slowest revised schedule needed a later view at 16.792 s. Times are positions in one screen recording. These repeated samples cannot measure total scan time, independent physical accuracy or camera frame rate. No media is required by the project.

The [scanner](../src/scan/scanner.js) now declines a redundant white center update that would lose readings elsewhere without clarifying any, while allowing changed faces, new orientation evidence and deliberate retries. During six-face assembly the [white check](../src/scan/white.js) can confirm an unclear, measured sticker when two other stickers already classified as white show a similar warm tint. It checks the excess red relative to a blend of the measured yellow and white at the same blue deficit. The thresholds are empirical. Newly confirmed labels cannot support one another. This leaves centers, other color assignments, the original measured palette and all reachability checks intact.

The [pixel tests](../tests/scan-video.test.js) vary channel gains across visits. [Reading tests](../tests/scan.test.js) cover a blue-side repair, an explicit white retry, a lone supporting sticker, near clipping and a plausible yellow reflection. The warm scan and the redundant center revisit failed on the preceding code.

### Generated lighting changes during a scan

The [drift sweep](../tests/scan-drift.mjs) presents six faces once each, with six moving samples per face. Exposure and channel gains vary between presentations, from strongly warm lighting on the first pair to nearly neutral on the last pair including the white center. Scrambles, scale, roll, position and noise vary. An independent strip-cycle implementation supplies the 54 expected positions. These deliberately difficult cases test changing light without any second look.

| Generated input | Exact / wrong / incomplete before | Exact / wrong / incomplete after |
|---|---:|---:|
| Changing gains, seed 693817 | 1 / 0 / 23 | 13 / 0 / 11 |
| Changing gains, seed 947058 | 2 / 0 / 22 | 8 / 0 / 16 |
| Existing stress sweep, four seeds | 93 / 0 / 3 | 93 / 0 / 3 |

The change preserved all prior exact outcomes but left **27 of 48** changing-light attempts incomplete. Twenty still had unclear stickers and seven lacked an orange or blue face. Keep lighting stable during the scan. Neither seed is a physical success-rate estimate. The [stress sweep](../tests/scan-stress.mjs) allows a reverse pass and uses one cast per attempt. The paired comparison on seeds 61819, 765981, 273913 and 327475 shared detected grids, pixels and timestamps. Acceptance frames and outcomes matched across versions. The first three seeds overlap earlier results.

## Scanner checkpoint

**25 December 2026. Generated inputs only.** Each call goes through the 640×360 pixel detector, patch sampling, registration, repeated readings and assembly. The scanner sees detected grids, time and image bytes. The observer compares all 54 canonical positions. No recovery or manual reference can turn a wrong first acceptance into a pass. This is a sensitivity study, with shared rendering and repeated conditions, and cannot estimate webcam accuracy.

Each triple is **exact / wrong accepted / incomplete**. Use the row denominator for both builds. Times are for the revised scanner. The first timing column uses the simulated presentation clock at about 30 Hz plus measured final validation. Times include any extra presentations and exclude rendering and camera latency. The second column is wall time for the accepting resolution call on Node 26.3.1. Both columns give median / nearest-rank p95 among accepted runs.

### Scanner rerun before the cabled iPhone replay

The final classifier was exercised on 12 distinct stress seeds with 24 attempts each. **285/288 exact, zero wrong accepted and three incomplete**. Of the exact cases, 252 passed on the first presentation cycle and 33 on the second. The seven paired seeds are listed in the calibrated yellow table below. The five separate reruns (84203, 274961, 491327, 864215, 314768) each returned 24 exact, with first-cycle counts of 23, 20, 22, 22 and 20 respectively. The incomplete cases were a small yellow center and two difficult white readings. The generated print suite also passed 72/72 across seeds 73109, 491327 and 908431, and the lighting sweep passed 27/27. These suites include repeated renderers and conditions. No timing claim is based on concurrent reruns.

### Calibrated yellow near the red and orange range

The 106 px timeout in seed 765981 was a boundary error. The yellow center measured (207,154,36), hue 41.40°. Three other yellow stickers measured 40.47–41.00°. The [classifier](../src/vision/colors.js) sent samples at or below 41° to the red/orange test, which rejected them without considering the measured yellow. The first rejection appeared on the white side. At frame 88 all six sides were available.

The new check applies only when the red/orange classifier abstains. It requires all six references, a yellow center above the cutoff with saturation of at least 0.55 and a hue at least 18° beyond orange. The sticker must be within 2° in hue and 0.05 in saturation of that center. The distance between their pairs of normalized channel differences, (R−G)/peak and (B−G)/peak, must be at most 0.04. It must still pass the usual six-center confidence margins and the final assembly checks. Naming a center before calibration is unchanged.

The [regression](../tests/scan.test.js) failed before this change. It covers the exact samples, a neighboring orange, mismatched saturation and hue, a competing orange center and complete six-face scans with a clear or washed-out sticker. A separate comparison probed 88,790 RGB triples per palette. Red ran from 48 through 252 and green and blue each from zero through red, in steps of four. The standard palette and a competing orange at 30° had zero changes. The measured palette changed 116 unknown readings to yellow, all between 39.47° and 40.98°. No positive labels changed in that grid. This checks the scope of the decision rule, without establishing the true pigment of each triple.

The paired [stress comparison](../tests/scan-stress.mjs) moved from **164 / 0 / 4 to 165 / 0 / 3** over 168 generated cases. The first four rows were prior seeds (94 → 95 exact out of 96). The last three were new, with 70 exact out of 72 on both versions. Each seed had 24 attempts. The two scanners received the same detected grids, pixels and timestamps. The observer compared the first accepted state against all 54 expected positions. The sole change to the outcome or acceptance frame was the 106 px case. It completed on the second pass at 2933 simulated ms. No manual corrections, tile retries or full restarts were used. Validation timings include effects of running both scanners in one process and cannot establish a speed gain.

| Seed | Before | After | Exact first / second | Scan ms | Validation ms |
|---|---:|---:|---:|---:|---:|
| 765981 | 22 / 0 / 2 | 23 / 0 / 1 | 18 / 5 | 1433 / 3033 | 0.07 / 0.14 |
| 61819 | 24 / 0 / 0 | 24 / 0 / 0 | 22 / 2 | 1433 / 2800 | 0.06 / 0.12 |
| 908431 | 24 / 0 / 0 | 24 / 0 / 0 | 23 / 1 | 1433 / 1433 | 0.06 / 0.09 |
| 135879 | 24 / 0 / 0 | 24 / 0 / 0 | 19 / 5 | 1433 / 3033 | 0.06 / 0.12 |
| 273913 | 23 / 0 / 1 | 23 / 0 / 1 | 21 / 2 | 1433 / 2767 | 0.07 / 0.20 |
| 421073 | 23 / 0 / 1 | 23 / 0 / 1 | 19 / 4 | 1433 / 2233 | 0.07 / 0.18 |
| 805463 | 24 / 0 / 0 | 24 / 0 / 0 | 23 / 1 | 1433 / 1533 | 0.07 / 0.13 |

The three unchanged timeouts reached 3167 simulated ms. The 64 px yellow center on 765981 still lacked corroboration. On 273913 the cool white center near (153,185,183) never qualified as neutral, leaving just the blue side complete. On 421073 a warm white sticker on the red side near (193,155,135) and its measured center (204,163,143) fell on opposite sides of the 0.30 saturation boundary. Neither white issue was addressed by the yellow change. The earlier tables below include overlapping seeds and describe different versions. Do not pool their counts.

### Earlier warm color follow-up

An instrumented rerun located two delays in [warm color calibration](../src/vision/lighting.js). In the 97 px case from 61819, yellow depended on a learned orange reference. The old red and orange separation test succeeded only on frame 63, the last of the second yellow presentation. One usable observation could not support a stable read. In the 128 px case from 908431, calibration became useful after both orange presentations. Neither reached six-color assembly. Both now pass by frames 35 and 43 respectively, numbering from zero.

When the original method abstains, the fallback checks the difference between red and green channels divided by peak channel intensity. This ratio is invariant to uniform gain before clipping. It requires saturated references (at least 0.65), a hue difference of at least 4°, normalized contrast of at least 0.10 and at least 0.20 stops of saturation-adjusted brightness separation. A sample must agree with the same reference on both hue and channel ratio. The middle third of the contrast gap stays unknown. These are empirical thresholds. The [regression tests](../tests/scan.test.js) use measured synthetic palettes under changing gain and reject midpoint, conflicting-channel and single-cue controls.

The [generated stress sweep](../tests/scan-stress.mjs) improved from **211 / 0 / 5 to 214 / 0 / 2** over 216 attempts. The first five seeds below repeat the prior checkpoint (118 → 120 exact out of 120). The other four seeds extend the comparison (93 → 94 exact out of 96). Each row contains 24 attempts. The script schedules all six faces once, then a single reverse pass if needed. It stops at acceptance. Of the 214 exact results, 187 completed on the first pass and 27 on the second. There were no tile retries, manual corrections or full restarts. The timing columns show a single sequential rerun of the updated scanner.

| Seed | Prior | Updated | Exact first / second | Scan ms | Validation ms |
|---|---:|---:|---:|---:|---:|
| 61819 | 23 / 0 / 1 | 24 / 0 / 0 | 22 / 2 | 1433 / 2800 | 0.09 / 0.31 |
| 84203 | 24 / 0 / 0 | 24 / 0 / 0 | 23 / 1 | 1433 / 1500 | 0.09 / 0.34 |
| 274961 | 24 / 0 / 0 | 24 / 0 / 0 | 19 / 5 | 1433 / 3033 | 0.09 / 0.31 |
| 491327 | 24 / 0 / 0 | 24 / 0 / 0 | 22 / 2 | 1433 / 3033 | 0.09 / 0.20 |
| 908431 | 23 / 0 / 1 | 24 / 0 / 0 | 23 / 1 | 1433 / 1433 | 0.09 / 0.13 |
| 135879 | 23 / 0 / 1 | 24 / 0 / 0 | 19 / 5 | 1433 / 3034 | 0.10 / 0.34 |
| 864215 | 24 / 0 / 0 | 24 / 0 / 0 | 22 / 2 | 1433 / 1833 | 0.10 / 0.29 |
| 765981 | 22 / 0 / 2 | 22 / 0 / 2 | 18 / 4 | 1433 / 3033 | 0.11 / 0.34 |
| 314768 | 24 / 0 / 0 | 24 / 0 / 0 | 19 / 5 | 1433 / 2767 | 0.09 / 0.34 |

At this stage both remaining timeouts in 765981 reached 3167 simulated ms on both versions. The [later yellow check](#calibrated-yellow-near-the-red-and-orange-range) addresses the 106 px case. In the 64 px case the yellow center landed near 43–45° but the observed white reference gave insufficient evidence of a warm cast. These nine seeds are regression inputs now. Further tuning needs fresh comparisons and physical trials.

### Prior scanner checkpoint

This earlier comparison covers the printed-center, seam, warm white and dwell changes before the warm color follow-up. The five stress rows serve as the baseline for that follow-up.

| Generated input | Runs | Before | After | Scan ms | Validation ms |
|---|---:|---:|---:|---:|---:|
| Print 73109 | 24 | 19 / 0 / 5 | 24 / 0 / 0 | 1433 / 1433 | 0.09 / 0.15 |
| Print 491327 | 24 | 19 / 0 / 5 | 24 / 0 / 0 | 1433 / 1434 | 0.09 / 0.22 |
| Print 908431 | 24 | 18 / 0 / 6 | 24 / 0 / 0 | 1433 / 1434 | 0.09 / 0.17 |
| Lighting | 27 | 27 / 0 / 0 | 27 / 0 / 0 | 1600 / 1600 | 0.10 / 0.34 |
| Stress 61819 | 24 | 22 / 0 / 2 | 23 / 0 / 1 | 1433 / 2800 | 0.10 / 0.30 |
| Stress 84203 | 24 | 24 / 0 / 0 | 24 / 0 / 0 | 1433 / 1500 | 0.09 / 0.31 |
| Stress 274961 | 24 | 24 / 0 / 0 | 24 / 0 / 0 | 1433 / 3033 | 0.09 / 0.33 |
| Stress 491327 | 24 | 24 / 0 / 0 | 24 / 0 / 0 | 1433 / 3033 | 0.09 / 0.19 |
| Stress 908431 | 24 | 23 / 0 / 1 | 23 / 0 / 1 | 1433 / 1434 | 0.09 / 0.23 |

- **Print.** [Generated sticker textures](../tests/fixtures/printed.js) rotate with the face. The [sweep](../tests/scan-print.mjs) varies size, translation, roll, tilt, offset, ink, gain, exposure and noise. It includes six plain controls per seed and a moving elliptical highlight. Across seeds the baseline completed 38/54 marked and 18/18 plain. This build completed 54/54 marked and 18/18 plain. Missing faces get one targeted revisit at a different roll. Baseline revisits were 6, 5 and 6 respectively, revised 0, 0 and 0. These trials have abrupt transitions between views. The [continuous sweep](../tests/scan-video.test.js) exercises naturalistic motion separately.
- **Stress.** Same [reverse-pass budget](../tests/scan-stress.mjs) on both builds. The revised scanner completed 107 on the first pass and 11 on the second. Both timeouts reached 3167 ms. None of the table runs use manual corrections, tile clicks or full restarts. Seed 908431 was held out until the scanner changes were complete. Treat it as a regression case from now on.
- **Baseline correction.** Before edits the original fixture reproduced 22/24 and 21/24 on seeds 61819 and 84203. It treated any red channel of 10 as a groove and 78 as background. Some true blue stickers had red 10. Matching the full RGB triple in the [fixture](../tests/fixtures/degrade.js) alone brought 84203 to 24/24. The table compares both scanners with the corrected fixture. No production gain is attributed to this repair.
- **Observer.** The mixed Chrome case and current print sweep use [literal strip cycles](../operator/scan.mjs) independent of production cube math. The lighting and stress cases use the tested cube engine to generate reachable inputs. Each renderer receives the reference and projects stickers independently of recognition. Neither the observer nor test fixtures are served by the application.

### Failure isolation

1. In the moving blue-bars case, the detector found the grid on all eight frames. One representative 25-probe sample had 19 bright probes, six chromatic probes and one clipped probe among the bright ones. Eighteen unclipped probes agreed with the neutral rim. The old glare veto discarded the center on 8/8, preventing registration and a U streak. Removing the print or removing the glint restored 8/8. The restricted [rim check](experiment.md#one-continuous-scan) restored 8/8 with both present. This reproduces a plausible failure mechanism. The earlier screen capture cannot identify the branch that actually fired.
2. [Negative controls](../tests/logo.test.js) left the scan incomplete through a broad bright band, a finger across the white rim and a fully washed-out green center. All three completed exactly after a fresh view. Separate six-face scans with print on colored centers also passed. The lighting model is approximate. Real window reflections, auto-exposure, lens blur, rolling shutter and compression remain physical tests.
3. [Covered F/R fold](../tests/scan-seam.test.js). After a paired view, translation plus cover left two F columns and one R column with an apparent green center. The prior estimator saved `RRDFFLRRD` instead of `BRRUFFBRR` at 132 ms for all three sizes (56, 90 and 110 px). Paired sticker agreement rejected 3/3 false sides and retained 3/3 true sides. Those were individual face errors. No full wrong scan was established.
4. In 61819 a 65 px cube's white stickers measured around (211,192,143). The stronger corroborated warm cast passed. A separate 97 px case missed yellow around (198,157,52). In 908431 orange near (197,71,33) fell between red and orange. Both failures had grids on all 96 frames and zero assembly conflicts. They logged 22 and 16 unclear color checks, respectively. See the [warm color follow-up](#earlier-warm-color-follow-up) for the subsequent fix.
5. At simulated 120 Hz seven observations span only 50 ms. The prior window never met the 90 ms rule. A bounded extension now meets the same dwell at simulated 30, 60 and 120 Hz. This tests timestamp handling alone.
6. Chrome 159.0.8154.113 accepted the moving printed mixed cube through a generated stream. One run showed four clipped center readings with four resolved glints. The harness also verified the muted scan before pose lock, a targeted U retry, a regrip, a visible layer mismatch that disabled tracking, recovery of the match and an unchanged original transcription after an optional practice turn.

### Performance and decoding

In the focused 20-test scanner run the 360-call synthetic detection and scan p95 was 5.09 ms. This excludes rendering and the browser. In the separate 20.034 s Chrome cadence run, the optional live experiment processed 601/601 generated frames at 30.0 fps, with zero skips or stalls and 18.0 ms presentation-to-update p95. There were no layer turns during that interval. These are single runs and measure different paths.

The [local WebCodecs probe](reconstruction.md#local-chrome-probe) passed VP8, AVC and HEVC on synthetic raw chunks. The [subsequent container tests](media.md) verified IDs and presentation times in generated WebM, MP4 and portrait MOV files. Real camera and phone originals remain unverified.

### Physical scanner protocol

Use [the Chrome guide](usage.md#check-a-known-scramble). Repeat solved and the same independently verified mixed state on both cubes under both lights. This gives eight conditions. Keep camera position and distance fixed, start around 30–45 cm, keep the layers still and vary the grip. Repeat with fresh user scrambles and compare another camera only after the baseline. Include a moving reflection and an obscured rim followed by a clean revisit. No additional footage is required.

Keep one local row per attempt, including restarts. Use a consistent presentation budget and note it before starting. Record the actual state separately if execution differs. Leave unverified attempts out of the accuracy calculation and report their count.

| Cube, light, camera, trial | Reference and first accepted URFDLB | Exact / wrong / incomplete | Missing side or mismatch | Revisits / tile retries / corrections / restarts | Total s / Scan s / Validation ms | Pose after set-down, diagnostics |
|---|---|---|---|---|---|---|
| Pending | | | | | | |

Time from first presentation to correct acceptance across all retries and restarts. Also record time to each abandoned attempt. Keep the app interval and manual inspection time separate. Report counts by condition and assistance, including every wrong acceptance. Investigate any mismatch before proceeding to timing. **Ready** measures the optional tracker separately.

## Earlier Chrome desk trial

The screen recording showed a completed six-face scan by 19 s, intermittent Ready indications, and a trial starting around 60.26 s. At trial +0.709 s the app reported one missed presented frame. The cube remained stationary on the desk. The first turn began around 63.9 s of the recording, after the gap had already frozen the model. The recording did not expose the browser timing intervals or the internal reason for rejecting the skip.

A local replay of the cropped preview reproduced a specific failure. The calibrated surface fit saw three centers and 27 matching stickers, yet only one side produced a complete grid. The original skip check rejected the preceding view. At the first turn the previous alignment test also expected more distinct components than the moving strip provided.

A second pass ran the revised app in Chrome with the supplied screen pixels resized to 640×360, a simulated monotonic clock and deterministic frame callbacks. It started with the scan, then ran through practice and the timed trial. One callback at 60.917 s was withheld, leaving 67 ms between processed observations. No reference sequence or initial state was injected.

| Recording time | Trial time | Revised replay |
|---|---|---|
| 60.258 s | 0 | Scanned start with L up and F front |
| 60.950 s | +0.692 s | Stationary evidence accepted after one withheld callback |
| 64.267 s | +4.009 s | Confirmed `L'` after observing the orange layer turn and yellow strip arrive on green |
| 64.375 s | +4.117 s | Coverage lost during the next turn. The earlier event remained in the log |

The event log showed the gap at 64.533 s and backdated its start to the first uncertain view. Ready still fluctuated while the cube was being repositioned. This replay isolates how the app handles specific input. It cannot measure real delivery rate, original browser scheduling, sensor latency or independent solve accuracy. The preview contains screen compression and repeated images. The local analysis retained no frames.

An offline timing sensitivity check replayed just the desk interval with the same scan. Four spacings (31–34 ms) and eight starting offsets produced 32 schedules. In the 31 schedules within the 85 ms skip limit the tracker accepted the stationary views, confirmed the same first turn and lost coverage during the next turn. One interval was 92 ms, which the browser guard would reject. These are repeated measurements of one clip. None count toward the observer trials.

Generated desk views with faint seams passed the stationary check at all 15 tested size and seam combinations. With grids withheld, no simulated outer turn of ±5°, ±15°, ±90° or 180° bridged the skip in 630 checks. A separate boundary probe accepted some 1–2° changes as stationary. A skip decision cannot prove that no sub-frame motion occurred. Further tests should include unobserved scrambles, different grip positions and rapid consecutive turns. See the [desk protocol](usage.md#reproduce-the-desk-test).

## Earlier recording and scanner comparison

A local comparison used the cropped preview in a supplied screen recording. The crop was resized to 640×360 and discarded after processing. It includes screen compression, repeated pictures and UI overlays. The 1,233 composited frames from 4.1 to 28.5 s are one example with no independent sticker or turn history. No footage is included.

| Check | Earlier build | Revised build |
|---|---|---|
| Folded edge at 4.70–5.30 s | A false white face became stable at 4.862 s | All 11 candidate grids with the spurious white center were rejected |
| White logo at 26.42–27.20 s | White center observed in 0/33 frames | White center observed in 33/33 frames |
| Six-face assembly at full screen sampling | No passed scan by 28.5 s | A reachable state at 18.170 s of the recording |
| Isolated callback removed near a stationary start | Gap at trial +166 ms | Stationary check passed, then a separate gap at +2.333 s |

Repeating the scan with minimum sample spacings of 0, 16, 20, 24, 27, 30, 32, 35, 43 and 48 ms produced the same 54 labels in all ten passes. The first acceptance ranged from 18.170 to 18.287 s on the recording timeline. Exposure weighting had made a bright red sticker ambiguous in some passes. The revised classifier preserves close hue matches to well-separated centers. These repeated samples of a single scene cannot establish physical scan accuracy.

The observed original trial reported a missed frame at +161 ms. For a controlled offline check both builds used the same starting state from the revised scan and a fresh practice lock. The trial began at 38.837 s of the recording. With a minimum 24 ms sampling interval, withholding the 38.970 s sample left about 66 ms between observations. This exercises the continuity decision. It cannot reproduce browser scheduling or establish why the original frame was missed.

An additional continuous offline pass at the 24 ms spacing started with the scan and ran through practice and the timed start. It reported three untimed lock interruptions, reached Ready again before the trial, and passed the same skip check. At 41.170 s the tracker lost the layer and direction during pickup. It had just one distinct intermediate angle, followed by loss of fitted faces. **No turn was confirmed from that interval.** The next physical experiment compares one slow visible R while already holding the cube with the same action after lifting it from the desk. Check the visible strips, skip reason, pose age and timestamp of any gap before changing camera or speed.

## Display checks

One older recording showed about 67 ms between the preview and model reaching the midpoint of a regrip. A separate filter simulation at 30 Hz input, 60 Hz display and 90°/s yaw reduced mean angular lag from 29.1 to 17.7 ms. This isolates the filter and cannot predict glass-to-glass delay. A generated mixed cube with a 24 px vertical occluder and all detected grids withheld for five frames stayed within 0.81° of the unobstructed fitted views. Its sparse estimate expired by 198 ms. Wider cover can cause larger errors. Sparse estimates never confirm turns or update the measured pose rate.

## Earlier organization checkpoint

The detector was separated into region extraction, lattice fitting, sticker sampling, junction recovery and candidate selection. Its full output matched the preceding implementation on 240 generated frames, including 48 with partial faces. The observer scorer matched the previous output and error behavior across 5,194 generated cases. These one-time comparisons check the refactor against the prior build. They cannot validate the underlying recognition rules.

## Automated checks

From the project folder on Node 26.3.1, after [developer setup](../CONTRIBUTING.md), run the commands separately.

```sh
npm run check
node --test tests/logo.test.js tests/scan-model.test.js tests/scan-video.test.js tests/scan-seam.test.js
npm run chrome
npm run decode:probe
npm run media:chrome
npm run scan:print
node tests/scan-drift.mjs
SCAN_SEED=947058 node tests/scan-drift.mjs
SCAN_SEED=491327 npm run scan:print
SCAN_SEED=908431 npm run scan:print
npm run lighting
npm run scan:stress
SCAN_SEED=84203 npm run scan:stress
SCAN_SEED=274961 npm run scan:stress
SCAN_SEED=491327 npm run scan:stress
SCAN_SEED=908431 npm run scan:stress
SCAN_SEED=135879 npm run scan:stress
SCAN_SEED=864215 npm run scan:stress
SCAN_SEED=765981 npm run scan:stress
SCAN_SEED=314768 npm run scan:stress
SCAN_SEED=273913 npm run scan:stress
SCAN_SEED=421073 npm run scan:stress
SCAN_SEED=805463 npm run scan:stress
SCAN_SEED=327475 npm run scan:stress
CADENCE=20 npm run chrome
npm run synthetic
npm run obstructions
npm run speed
CUBE_FPS=60 npm run speed
node operator/score.mjs operator/trials.csv
```

At the prior scanner checkpoint, formatting and lint passed. Node ran 199 tests with zero failures, including both observed half-turn directions with a canonical event. The tests exercise color ambiguity, clipped reflections, thin seams, dark borders, logo occlusion, small defocused cubes, separated partial readings, arbitrary face rotations, invalid pieces, twist and flip sums, parity, 24 frames, signed turns, half turns, regrips, same-state recovery, reverse replay, an unfinished gap, simulated frame failures, server isolation and observer scoring. Layer projection tests compare the moving surfaces against a separate ray caster. The display loop tests cover reduced motion, replacement and cancellation.

The browser harness substitutes a generated stream at getUserMedia. It checks no pre-permission capture, denial, late grants after cancellation, close and reopen, disconnection, pagehide, released tracks, manual entry, glare, center correction, scanning opposite corners, freely translating and tilting, direct model inspection, an untimed R, a timed R, animation count, a separate y regrip, a withheld interval, checkpoint confirmation, jumps in both directions, finish with an open gap, replay time, log-only export and local-only requests. It also presents a 73-pixel mixed cube with muted colors, one isolated side at a time, then verifies the model and scan transcription. This exercises browser behavior with synthetic inputs. It does not test the macOS permission dialog, webcam optics or Safari itself.

## Earlier live-build benchmarks

Historical results follow. The scanner fixture has since changed. See the [current comparison](#scanner-checkpoint) above.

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
| 30 fps | 9 | 10 | 9 | 4 |
| 60 fps | 10 | 10 | 10 | 9 |

At 30 fps and six actions per second, only five samples span a typical action. A half turn can have fewer than two useful intermediate samples per quarter arc. Five of the six failures there lacked distinguishing motion. At 60 fps one failure still had uncertain layer or direction. The browser requests a higher rate when available. Neither browser is assumed to deliver it.

### Sustained moving preview

The cadence command requests a generated 640×360 stream at 30 fps. A mixed cube moves and changes pose over about 20 seconds in Chrome while tracking runs, with the live preview, timer and renderer active. It makes no layer turns during the measurement window. The sample timestamps run from browser presentation to synchronous model update. Animation completion, physical exposure, device latency and the time to gather evidence for a turn are excluded.

| Browser | Frames delivered / processed | Delivered / processed fps | Skipped | p95 ms |
|---|---:|---:|---:|---:|
| Chrome 159.0.8154.113 | 601 / 601 | 30.0 / 30.0 | 0 | 18.1 |

The final Chrome run reported presentation timing, zero stalls and all 601 frames within 150 ms. The last one-second window showed 30 processed frames and 30 fresh orientation measurements. Chrome used generated input for both tests. Safari and Chrome with the physical webcam remain unmeasured for this build.

## Earlier live study decision rule

Use these historical targets to compare the live tracker. The [offline plan](reconstruction.md#physical-decision-criteria) defines the replacement metrics.

1. On the test MacBook Pro, compare each accepted scan to an independently known state. Repeat in both lighting setups with both cubes in Safari and Chromium. Record wrong accepts, manual corrections, partial retries, full restarts, failures, scan time, final validation time and observed pose errors. Start with the same mixed state at the initial camera distance. Then bring the cube closer while keeping angle and lighting fixed.
2. Run the [observer scripts and sheet](../operator/README.md) with measured speeds. Each of the three eight-action cohorts needs at least 9/10 exact, zero wrong committed moves and zero false recoveries. Check regrips separately. Run all deliberate loss cases including unsupported slice and wide turns. Require correct handling in every case. Require p95 processed-frame-to-model latency at most 150 ms and report delivered and processed rates and skips. All these physical measurements are pending.
3. Record five natural solves, coverage gaps, checkpoint correctness, recovery times and repeatable conditions. A complete replay without independent history still has unverified sequence accuracy.
4. If a visible strip is missed, compare the same turn while changing only blur, calibration, camera angle or cadence. For the fastest turns, try the same half turn in brighter diffuse light at the measured delivered rate. A synchronized side view is an experiment only after a practical laptop angle adjustment and at least three repeatable trials with hidden distinguishing motion. Check other laptops, lighting and color schemes before setting device requirements.
5. Later validation requires 20 paired starts and stops over physical timer pads on a common display timeline. Report signed and absolute endpoint errors with display and frame uncertainty. If only elapsed totals are available, leave endpoints unverified. Include hover, one-hand returns, lost hands and partial solved-looking views. Evaluate solved-state stopping independently after an unsolved baseline. Automatic stops, hand-zone timing, persistent solve history, coaching and public services remain deferred.
