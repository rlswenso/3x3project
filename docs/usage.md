# Camera and replay guide

[Start the local server](../README.md#run-locally) before opening the camera. For scored trials follow the [observer protocol](../operator/README.md).

## First physical check

1. Use an ordinary stickered or stickerless cube with the standard six centers below. Start with a solved cube, then repeat with a known scramble. Tilt the laptop screen so the webcam sees your natural grip. Start around 30–45 cm from the camera and adjust by the picture. Try to fill roughly a quarter to a third of the picture height with the cube. Smaller views are supported when the seams are clear.
2. Show the cube anywhere in the frame. Rotate the **whole cube** slowly without turning layers. Show all six centers in any order. You can sweep around the four sides and tip to show the remaining two. A couple of clear corner views can also work. There is no alignment box or per-face shutter.
3. Watch the six thumbnails. Gray cells are unread, amber marks uncertainty. Each sticker must be seen clearly more than once. Partial readings can combine across visits when the orientation is unambiguous. Move your fingers between passes. Click a completed thumbnail to reread only that side.
4. The preview follows position, apparent size, roll and tilt. During scanning its orientation can still change as new sides become visible. When **Scan passed** appears, inspect the model against your cube. Drag or use arrow keys to inspect. Double-click, press Home or use **Reset view** to reset the view. **Diagnostics** shows the original 54-sticker scan in six groups, the measured center RGB values, scan and validation times, and cadence.
5. Set the cube down with at least two adjacent sides visible. A visible match checks the exposed stickers and viewing orientation. It cannot verify desk contact or hidden stickers. Regripping is fine. If a layer moved or you are unsure, restart. A lost view leaves the accepted scan intact.

## Record and time a solve

After a scan the cube model stays still for inspection. **Prepare solve** takes a separate copy of the starting state. Set the cube down with two adjacent centers and sticker seams visible. Keep the whole cube and both hands in the picture. Use an elevated oblique view over a dark neutral mat. Avoid automatic framing, moving backgrounds and bright desk reflections.

| What you see | What to do |
|---|---|
| Prepare | Rest bare hands on opposite sides with visible space beside the cube. Hold still. The camera must match the visible starting stickers before it can arm. |
| Recording | Local video capture includes a lead-in. The clock stays at zero. Reposition if prompted. |
| Ready | Pick the cube up with both hands and lift it clear of the desk, at least a cube's height and a half, keeping both hands in view. The page shows "Starting…" with a dimmed clock until the lift is confirmed, about half a second later, and counts from the moment the cube left the desk. A lift with one hand does not start the clock. |
| Timing | Solve normally. Return the cube near its original position and move both hands clear while keeping them visible for a moment. |
| Analyzing | Leave the tab open. The preview continues. The final time reflects estimated first contact after a stable release, so it can settle slightly earlier than the last live reading. |
| Review | Compare the timed events against the clip. Always check the initial pose, first turn, regrips and any gaps. |

**If the hands are missed**, use **Record manually** after the desk view matches, wait for recording startup, then **Start manually**. If you have already started solving and recording is active but the clock is still at zero, finish the physical attempt and select **Stop and mark time**. Mark both endpoints in the clip. If the clock is running and set-down is missed, use **Finish manually**. **Adjust timing** lets you review and replace the interval. Applying changes runs analysis again and replaces earlier edits. Time is stored independently of reconstruction. A manually marked interval uses the clip timeline.

Keep the tab visible. Hiding the tab or muting the camera cancels Ready and can require a manual finish. A skipped preview callback may affect automatic timing. It never creates a move gap by itself. A [local hand worker](hands.md) keeps the newest waiting frame while busy and can process fewer pictures than the recording. If neither GPU nor CPU detection is available during preparation, a labeled color fallback uses separated warm regions over a contrasting mat. See [timing](timing.md) for limits.

### Diagnosing a missed pickup or turn

Check the view twice, with hands resting and with the cube at turning height. Leave space outside both little fingers and above the raised cube. If the hands touch the sides of the picture, try moving the camera 10–20% farther away. Aim slightly across a corner so two faces remain visible when the cube rises. Diffuse a bright overhead light if whites disappear or yellow and orange look alike. Recheck framing and scan after moving the camera. Judge the result from the preview.

Expand **Diagnostics** for preview skips, timing checks, detector choice, the 95th percentile of check age and losses of Ready. A replaced hand frame means that a newer one arrived during detection. After analysis, compare these with decoded video cadence and the largest recorded interval. They measure different stages. If the app reports few frames with two readable grids, adjust the camera or grip so two adjacent sides stay visible **during pickup and turns**. For a long lead-in, **Video stats from** marks the beginning of the decoded portion. Frame counts, cadence and maximum interval refer to that portion. Start with a short known sequence such as `R U R' U'` and hold the cube still for a moment after pickup.

Once the recorder has stopped, during analysis and at Review, **Save video** keeps the original browser recording on this Mac. **Save diagnostics** appears beside it a moment later, when the recording's details have been read, and not at all if the video cannot be read. The two files are a matching pair. To record several solves in a row, save both, then choose **New solve**. It asks first, then stops the running analysis. [Reopen the pair](#reopen-a-recording) later to analyze it. A file saved during analysis has the scan, timing marks and recording details, without results. After **Stop and mark time** only the video can be saved until you have marked both endpoints and chosen **Analyze**. Use the same attempt before changing the interval or editing moves. The JSON contains the scan, six color references, video-relative timing marks, detector and recording measurements, automatic analysis and the current events. It omits device names, IDs, pixels and hand positions. Saving is optional. A snapshot taken during preparation can document flicker but lacks final timing and recording results. During preparation and the solve, and while an imported video is analyzed or its time is adjusted, the button is inside **Diagnostics** at the bottom of the page. It is hidden while the recording is finalized. Keep the pair for [fresh analysis](#reopen-a-recording) or [local troubleshooting](verification.md#second-cabled-phone-attempt).

Recording is bounded to five minutes including the wait before lift and 512 MiB of buffered chunks. Going over either limit discards the failed recording. If the clock started, finish manually to retain the time. Keep the camera open until set-down. Closing it or disconnecting during a solve can lose the clip. Closing it during review releases the live stream and keeps the replay.

## MacBook and iPhone 17

Use Chrome on the Mac for both. The loopback server is private to the Mac.

- **MacBook**. Select the built-in camera. Angle the display so both palms and the top and side of the cube are in frame. Match the actual picture instead of relying on a particular distance.
- **iPhone as the live camera**. Follow [Apple’s Continuity Camera instructions](https://support.apple.com/en-us/102546). Enable Continuity Camera, use the same Apple Account with two-factor authentication, turn on Wi-Fi and Bluetooth, mount the phone securely in landscape and lock it with the rear camera aimed at the desk. Start with a USB cable and trust the Mac if prompted. Choose the phone in **Camera** after granting access. If it is absent, check that Chrome can see it, reconnect, then reopen the camera. Disable Center Stage and effects. Changing the device resets the scan.
- **Matched comparison**. Keep framing, lighting and action script fixed. Use the same cube and scramble. Check browser settings, decoded fps, largest interval, blur at pickup, timing errors, gaps and exact sequence separately. The app prefers a native camera format, 1280 pixels wide and 60 fps. Height is left open to preserve the source proportions. The negotiated stream can differ.

### If the iPhone looks zoomed in

1. Select the iPhone’s regular camera in Chrome. Desk View gives a different view of the table. Leave the stream active.
2. On macOS Sonoma 14 or later, open **Video** in the Mac menu bar. Turn off **Center Stage** to keep the view fixed. Hover over the preview in that menu to reveal [Apple’s manual framing controls](https://support.apple.com/en-us/105117). Zoom out toward **0.5×** if available. Use just enough width to keep both resting hands and the cube visible, with clear sticker seams when you lift it.
3. Compare the edges of the desk in the Mac preview and the app. If both look tight, adjust the Mac framing or raise the mount. If only the app looks tight, check **Diagnostics** for track dimensions and browser resize mode. Settle on a fixed view before preparing a solve.

The page fits the whole incoming picture into the preview. Space on either side of a taller picture is expected. **Browser resize none** means Chrome reports a format from the camera or OS. macOS may already have zoomed that picture. **crop-and-scale** allows Chrome to resize or crop, without establishing that it did either. See [track settings](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/getSettings) and the [generated framing test](verification.md#camera-framing).

## Original phone video

Scan the physical starting state or use **Manual entry** with a verified transcription. After inspection choose **Open video**. Pick the original local MOV, MP4 or WebM file. For a new phone test, film a moment at rest, the lift, the solve and a clear release. Keep audio off if possible. The app analyzes only the primary video track. Keep the file local when transferring to the Mac.

Start with standard-speed SDR 1080p60 in diffuse light. In a [paired generated comparison](verification.md#fifty-turn-generated-solves), denser sampling improved two of five long sequences. That measurement does not establish a phone advantage. Compare higher rates separately using [Apple’s supported modes](https://support.apple.com/en-us/125089). Playback speed, slow-motion edits, HDR, mirrored footage and browser codec support can affect timing or color. Some unsupported edit lists are rejected. A rendered slow-motion export can still look like a valid normal-speed clip. Do not report its playback time as physical time without an independent reference.

Scrub to the first visible lift and choose **Use playhead** next to Lift. Do the same at initial cube contact next to Set-down. You can also type seconds. Select **Analyze**. The interval should start with enough of the cube visible to match the scan. **±33 ms** is a time nudge. It can span more than one frame. Playback speed does not change analysis or elapsed time.

## Review, correct and save

**Play** follows the timed replay. **Back** and **Next** step one event at a time. Select an event to seek. Drag the model to inspect it. An amber interval holds the last known state. A checkpoint is a direct jump and leaves the earlier gap visible. The end of an open gap still shows the full elapsed time. The live preview stays open until **Close camera**.

Move labels stay fixed to the scan (white up, green front). For a clear desk angle the app may also show how those turns read if you kept the indicated colors up and facing you. Check your actual grip. This comparison assumes a level camera across the table and cannot determine regrips inside a gap. Marks and saved moves always use the fixed centers.

**Possible turns** appears below the clip when later sticker readings support a short candidate sequence after tracking stops. The time ranges help find relevant pictures. They can overlap and do not establish the time of each turn. Choose a range, use 0.25 speed and pause at a turn you can verify. **Mark** adds that move at the current playhead to a draft. **Undo mark** removes the last mark. If a suggested move is wrong or missing, stop marking and type the correction in **Review moves**. The draft retains a trailing `?` for unresolved coverage. Check the entire path from the last confirmed state before applying. Leave the original gap intact if you cannot verify the intervening moves. Suggestions and unapplied drafts stay out of the model, rate and saved log. Reanalysis replaces the draft.

**Save video** downloads a local copy of the actual camera recording, including preparation and release. For a failed trial, save it together with **Save log** before starting another attempt. A screen recording scales the preview, adds overlays and can repeat images. The original camera track is more useful for checking sticker evidence and video timestamps. **Remove video** releases only the in-app copy.

1. Use **Review moves** to inspect or replace the timed list. Enter one action per line with integer milliseconds from lift. For example, `340 R`, `590 U'`, `780 y`, `1030 F2`. Use fixed-center letters even after a regrip. Lowercase x, y and z rotate the view like R, U and F. Use a six-letter pose for a view change that has no single-axis name. A pose lists the center letters currently in view order U R F D L B.
2. Leave `1250 ?` for unresolved coverage. A line with time, six-letter pose and all 54 facelets without spaces resumes from a manual checkpoint. To replace an open gap with observed turns, remove its ? line and enter those turns. Verify your edits against the clip. Every edited action and subsequent action is labeled manual. Do not manufacture moves from an endpoint.
3. To continue machine analysis after a gap, pause inside it with two faces clear. **Checkpoint here** asks for a separately verified full state and pose. The worker must match the visible stickers at that time. If it cannot, the gap stays open. Reanalysis replaces manual edits. **Cancel analysis** preserves the time and clip for retry.
4. The summary uses half-turn metric. Each outer move counts once, including R2. Regrips are excluded. Rate is counted turns divided by the entire selected interval in seconds, including pickup and placement. A gap or zero duration suppresses the rate. A gap-free path is still subject to review.
5. **Save log** downloads elapsed milliseconds, the initial state and ordered events. Check the download before selecting **Remove video**. The app cannot verify that Chrome wrote the download successfully. Removal releases the app’s object URL and clip references. Imported originals remain intact. **New solve** discards the active result and requires a fresh scan. To review saved moves without video, choose **Open log or recording** on the initial screen and select the solve log JSON alone.

## Reopen a recording

With the camera closed, choose **Open log or recording**. Select the original video and its **Save diagnostics** JSON together in the same file picker. On a Mac, hold Command while clicking the second file. Either order works.

The app checks the starting state, six colors, timing marks, video dimensions, codec and duration. Two recordings can share these properties, so keep each original with its own diagnostics. A trimmed or reencoded copy may fail the checks. A solve log lacks the recording details needed for this step.

Analysis runs locally again using the saved scan and lift and set-down times. It estimates the opening pose from the video and ignores earlier events and manual edits. **Video stats from … s** indicates that cadence and frame counts cover the decoded part of a longer recording. The playhead still uses the full video timeline. **Remove video** releases the temporary copy and leaves both files untouched.

## First comparison

Try one no-turn pickup and set-down, a slow R, R′, R2, then R U R′ U′. Repeat each from a fresh checked start. Next test a regrip, a deliberate cover and a longer known script. Keep an independent move account before checking the result. Score wrong commitments separately from gaps. For paired physical timing see [the protocol](timing.md#evidence).

## Check a known scramble

Start solved with white up, green front and red right. Keeping that reference, apply `R F' D L U R2 F B' D`. Check the physical stickers against the following reference before opening a fresh scan. Use the top edges in the table below. A prime is counterclockwise looking at that face. A 2 is a half turn.

```text
BBURULFLD RFBFRBUUD RUBLFRFUR UFBDDRFUF LDDBLDUFR LDDLBRLBL
```

| Face | Center | Top edge when reading this face |
|---|---|---|
| U | White | Blue |
| R | Red | White |
| F | Green | White |
| D | Yellow | Green |
| L | Orange | White |
| B | Blue | White |

Letters stay attached to the original centers as the cube moves. R is clockwise looking directly at red. R′ is counterclockwise and R2 is 180°. Whole-cube rotations such as [y] appear separately. The log uses an ASCII apostrophe for prime. A slice or wide turn remains a challenge case.

Compare all six groups in **Diagnostics** before any practice turns. For a different scramble, run the [local observer tool](../operator/scan.mjs) from the project folder. Supply space-separated outer turns from solved. Add the scanned groups as a second quoted argument to list mismatches using one-based face positions. For a solved reference pass an empty first argument. The tool uses independent strip permutations. It cannot check whether a scramble was executed correctly.

```sh
node operator/scan.mjs "R F' D L U R2 F B' D"
node operator/scan.mjs "R F' D L U R2 F B' D" "BBURULFLD RFBFRBUUD RUBLFRFUR UFBDDRFUF LDDBLDUFR LDDLBRLBL"
```

For a physical comparison, run solved and mixed on both cubes under both lights. Start each attempt with **Restart scan** or a fresh page. Record the first acceptance even if a later retry fixes it. See the [measurement sheet](verification.md#physical-scanner-protocol). No footage is needed.

## Reading the scan diagnostics

**Track settings** shows the browser-reported dimensions and nominal frame rate when available. Compare with delivered and processed frames. Hover over **Live** to check the selected camera. The scan image is bounded to 640 pixels on the longer side. Track settings alone cannot establish recorded cadence.

**Scan** includes time from the first analyzed frame through acceptance, including thumbnail retries. Restart clears the counts. **Validation** measures the final assembly call. An unread center can indicate missing boundaries or a covered sticker. A resolved glint means a small highlight passed stricter checks. The [counter definitions](experiment.md#measurement-definitions) explain overlapping categories. If an attempt stalls, note the missing center, thumbnail positions, lighting, sizes and counts before restarting.

## Optional live test

These comparison instructions apply only after opening [the legacy page](http://localhost:4173/#live) and reloading. For normal solves use the base URL and reload.

Return to a freshly scanned solved cube. Show a corner with white, green and red visible. After a visible match, select **Try live tracking**. Wait for **Ready** with your fingers already resting on the cube. Try an untimed R over about half a second, then pause. Check the untimed line and the model. Repeat for R′, U2 and a whole-cube regrip. Verify the model again before starting a trial.

For the first timed check, hold the cube in your usual grip for ten seconds after **Start trial**. Make one slow R with the moving strips visible and select **Finish**. Expect a single R and no gap. Repeat from the same state with the cube resting on the desk at the start. A failure only during pickup points to a different problem from a failure while still. Record the timestamp and reason in Diagnostics. Keep lighting, framing and browser the same between trials.

### Reproduce the desk test

Start with a solved cube showing orange on top, green toward the camera and yellow on the left. Give all three sides enough room to see their edges. Start a trial and leave it untouched for ten seconds. Then turn only the orange layer until its front row changes from green to yellow. Hold for a second. Expect one `L'` because orange defines L. Record any gap, its reason and the number of skipped frames. Reset to the same state and repeat with the same lighting before changing the camera angle or turn speed.

### Check the live response

Open **Diagnostics** after scanning. With the layers fixed, translate the cube left and right, then tilt it so a different color comes to the top. Check both the position and the colors of the model. Try the same movement with a known mixed cube. Uniform sides can supply an extra outline measurement when sticker lines disappear.

- **Processed** counts analyzed camera frames. **Measured pose** counts views supplying a fresh orientation accepted for display over the last second. The number in parentheses counts views with geometry from at least two sides. The age is time since the last accepted orientation measurement. Position-only updates, a held model and sparse continuations cannot refresh it.
- **Last skip** gives the callback and video intervals and the result of the stationary check. A bridged skip still counts as a skipped frame. For a skipped frame that opens a gap, the event log keeps the reason even if a later skip replaces the diagnostic.
- **Pose estimate** lets you inspect the current view while the notation frame or turn evidence is uncertain. **Checking pose** means several sides are visible but the app still needs sticker detail. Wait for **Ready** before testing turns.
- **Untimed tracking interruptions** counts losses after a lock and shows the latest reason. It appears after the first interruption. A pose can follow a regrip even while evidence for individual turns is missing. In a timed trial the first declared gap freezes the model until a verified checkpoint.
- A high processed rate with a low pose rate means the image is arriving but the tracker is struggling. Try the same motion a little closer, with the same angle and light. If both rates fall, check skips and stalls. The p95 processing time excludes camera exposure, display refresh and the time to collect evidence for a turn.

## If the scan stalls

| Observation | Next check |
|---|---|
| Looking for cube | Move closer until individual seams are sharp. Keep moving freely inside the picture. |
| Amber × or washed-out stickers | Tip the face a few degrees. Move a reflected window or lamp off that sticker. Soft light from the side helps. |
| The center name under the feed is wrong | Show several colors so the scanner can learn the current light. If necessary click the physical center **in the video**, choose the right color and show it again. Corrections apply only to this scan. |
| A sticker is flagged | Revisit that face with a different grip. A highlighted location is a request for fresh evidence. The scanner never edits a sticker to make a legal state. |
| Orientation uncertain | Show the indicated face together with an adjacent center. Do not twist a layer to do this. |
| Legacy live tracking stays disabled | Check the scan first. Show a clear corner for a moment with its seams and two centers visible. A single flat side can complete a scan without establishing the pose. |
| Legacy Ready never appears | Tip away from a dead-on view. Show some adjoining stickers and both centers. Compare the 54 stickers in Diagnostics to your known state. Restart if they differ. |
| Legacy untimed preview paused | A turn could not be confirmed. Recheck all six sides with a new scan or an independently verified manual state. |

The default color frame is fixed. Lighting adaptation handles variations within these color families. Other center arrangements, very low contrast, hard clipping and persistent occlusion still need work. For a printed center, show the border around the ink. Oversized logos can cover every usable sample. A passed scan establishes reachability. Only an independent check can establish whether the read matches the physical puzzle.

## Legacy clock, coverage and replay

**Start trial** begins a monotonic clock and a fresh event log from the current confirmed state. The test uses manual start and finish. To induce a gap, cover the cube, turn R R′ under cover, then reveal it. **Running** and **Tracking gap** should appear together. The model freezes. **Diagnostics → Simulate 500 ms stall** is a separate injected loss.

Choose **Rescan cube** during a gap. Verify the new six-face state and frame before **Resume trial**. The checkpoint cannot reconstruct hidden turns. A return to the same state still leaves a gap. You may **Finish** with a gap open. This closes the camera, preserves the full time and leaves finish verification pending. Use **Back** and **Next** to step through the log. Amber marks lost time and crossing a checkpoint shows a jump in either direction.

Use **Save log** before resetting. The JSON contains only elapsed time, initial state and ordered solve-relative events. Diagnostic metrics stay on the page. No video, account, persistent history or automated solved stop is involved.

## Manual comparison

**Manual entry** is beside Open camera when offline and in Diagnostics while live. **Manual checkpoint** serves the same purpose during a gap. Read each face head-on using the top edges in the table. Enter center letters left to right, row by row, in U R F D L B order. For a solved test the value is

```text
UUUUUUUUU RRRRRRRRR FFFFFFFFF DDDDDDDDD LLLLLLLLL BBBBBBBBB
```

Choose Up and Front for the current view, check Right and confirm the independent verification. The camera must also match the exposed stickers. Score manual starts and color corrections separately from fully automatic scans.
