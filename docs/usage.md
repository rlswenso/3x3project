# Camera and replay guide

[Start the local server](../README.md#run-locally) before opening the camera. For scored trials follow the [observer protocol](../operator/README.md).

## First physical check

1. Use an ordinary stickered or stickerless cube with the standard six centers below. Start with a solved cube, then repeat with a known scramble. Tilt the laptop screen so the webcam sees your natural grip. Start around 30–45 cm from the camera and adjust by the picture. Try to fill roughly a quarter to a third of the picture height with the cube. Smaller views are supported when the seams are clear.
2. Show the cube anywhere in the frame. Rotate the **whole cube** slowly without turning layers. Show all six centers in any order. You can sweep around the four sides and tip to show the remaining two. A couple of clear corner views can also work. There is no alignment box or per-face shutter.
3. Watch the six thumbnails. Gray cells are unread, amber marks uncertainty. Each sticker must be seen clearly more than once. Partial readings can combine across visits when the orientation is unambiguous. Move your fingers between passes. Click a completed thumbnail to reread only that side.
4. The preview follows position, apparent size, roll and tilt. During scanning its orientation can still change as new sides become visible. Once the scan passes, inspect the model against your cube. Drag or use arrow keys to inspect. Double-click, press Home or use **Reset view** to follow again. **Diagnostics** shows the original 54-sticker scan in six groups, the measured center RGB values, scan and validation times, and cadence.
5. Show a corner with white, green and red visible. Wait for **Ready** with your fingers already resting on the cube. Try an untimed R over about half a second, then pause. Check the untimed line and the model. Repeat for R′, U2 and a whole-cube regrip. Verify the model again before starting a trial.

For the first timed check, hold the cube in your usual grip for ten seconds after **Start trial**. Make one slow R with the moving strips visible and select **Finish**. Expect a single R and no gap. Repeat from the same state with the cube resting on the desk at the start. A failure only during pickup points to a different problem from a failure while still. Record the timestamp and reason in Diagnostics. Keep lighting, framing and browser the same between trials.

| Face | Center | Top edge when reading this face |
|---|---|---|
| U | White | Blue |
| R | Red | White |
| F | Green | White |
| D | Yellow | Green |
| L | Orange | White |
| B | Blue | White |

Letters stay attached to the original centers as the cube moves. R is clockwise looking directly at red. R′ is counterclockwise and R2 is 180°. Whole-cube rotations such as [y] appear separately. The log uses an ASCII apostrophe for prime. A slice or wide turn remains a challenge case.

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
| Ready never appears | Tip away from a dead-on view. Show some adjoining stickers and both centers. Compare the 54 stickers in Diagnostics to your known state. Restart if they differ. |
| Untimed preview paused | A turn could not be confirmed. Recheck all six sides with a new scan or an independently verified manual state. |

The default color frame is fixed. Lighting adaptation handles variations within these color families. Other center arrangements, very low contrast, hard clipping and persistent occlusion still need work. For a printed center, show the border around the ink. Oversized logos can cover every usable sample. A passed scan establishes reachability. Only an independent check can establish whether the read matches the physical puzzle.

## Clock, coverage and replay

**Start trial** begins a monotonic clock and a fresh event log from the current confirmed state. The test uses manual start and finish. To induce a gap, cover the cube, turn R R′ under cover, then reveal it. **Running** and **Tracking gap** should appear together. The model freezes. **Diagnostics → Simulate 500 ms stall** is a separate injected loss.

Choose **Rescan cube** during a gap. Verify the new six-face state and frame before **Resume trial**. The checkpoint cannot reconstruct hidden turns. A return to the same state still leaves a gap. You may **Finish** with a gap open. This closes the camera, preserves the full time and leaves finish verification pending. Use **Back** and **Next** to step through the log. Amber marks lost time and crossing a checkpoint shows a jump in either direction.

Use **Save log** before resetting. The JSON contains only elapsed time, initial state and ordered solve-relative events. Diagnostic metrics stay on the page. No video, account, persistent history or automated solved stop is involved.

### Manual comparison

**Manual entry** is beside Open camera when offline and in Diagnostics while live. **Manual checkpoint** serves the same purpose during a gap. Read each face head-on using the top edges in the table. Enter center letters left to right, row by row, in U R F D L B order. For a solved test the value is

```text
UUUUUUUUU RRRRRRRRR FFFFFFFFF DDDDDDDDD LLLLLLLLL BBBBBBBBB
```

Choose Up and Front for the current view, check Right and confirm the independent verification. The camera must also match the exposed stickers. Score manual starts and color corrections separately from fully automatic scans.
