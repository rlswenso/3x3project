# Experimental desk timing

Automatic timing estimates lift and set-down from a single fixed camera. Two-dimensional video cannot establish pressure, depth, the exact moment of contact or even hand identity with certainty. The automatic path needs physical testing. A set-down can end an attempt in any puzzle state.

## Try it in Chrome

1. Put a dark neutral mat under the cube and both hands. Use diffuse light and a **fixed elevated oblique view** that shows the desk, two adjacent cube faces, both hands and room above the cube for pickup. Avoid a directly overhead angle. A straight lift must move up in the image. Keep bright objects, warm wood, clothing and faces clear of the working area if possible.
2. Scan, check the starting state, then put the cube down without turning a layer. Rest bare hands on either side with a visible gap between each hand and the cube. Leave room to move up and in. Both hands should contrast with the background. Stay still through recorder startup and wait for Ready.
3. Pick the cube up with both hands and keep it up. Nothing starts before the cube itself has left the desk and stayed off it for about 0.6 s. Until then the clock runs dimmed from the moment the cube came up, and it goes back to zero if the cube is put back. The start is that moment, not the confirmation. Time spent gripping the cube on the desk does not count. Return the cube to approximately the same depth on the desk, release promptly, then move both hands clear while keeping them visible for a moment. Expect a brief confirmation delay. The timer uses the candidate contact time, so the display can settle at an earlier value.
4. If the system misses an endpoint, use the manual controls. Record whether each endpoint was automatic or manual and repeat for an unassisted measurement. An interruption cannot establish an endpoint. Keep the original time if video analysis fails.

Try the same setup with the laptop camera and a securely mounted phone. Keep zoom, crop and framing fixed throughout each trial. A camera or resolution change requires a new reference. Inconsistent lighting, gloves, hand color or shadows, a bright desktop and connected foreground or background regions can all defeat the color masks. If the hands never register, adjust the view or use manual timing.

## Rules and limitations

[DeskTimer](../src/offline/timing.js) receives local RGBA frames, analysis dimensions, monotonic milliseconds and a recently matched projected cube center and edge size from [the session](../src/offline/session.js). A [local worker](../src/offline/hands-worker.js) runs the bundled MediaPipe hand model. [One frame at a time](../src/offline/hands.js) travels with its own timestamp. While inference runs, the most recent waiting image replaces any older pending image.

The [region pass](../src/offline/desk-regions.js) measures the cube silhouette and checks 21 normalized landmarks per hand. At least 15 must project inside the image, including the index, middle and ring knuckles. The little-finger knuckle can project up to 0.15 cube edge beyond a side boundary only if it agrees within 0.15 edge with the line extrapolated from the two neighboring knuckles. All four estimates always define the palm center. A wrist moving in and out of frame cannot shift this measurement. Only in-frame landmarks count toward contact. Keeping the whole hand visible is still preferable.

The first match uses the scanned colors, projected sticker positions and visible structure. Before lift, a stationary cube can keep the same projection if the **current image** confirms at least two centers and 13 stickers, with no known conflicts and less than 10.5% sampling error. An additional check for uneven exposure is described below. A failed recheck or stale projection triggers a full search. This check can reduce repeated geometric fits and the time they consume. The session delays conflicting setup hints for 160 ms within a phase. Phase changes themselves are immediate.

For a [strongly lit desk face](../src/offline/desk-match.js), a second check requires a two-grid pose with residual below 0.06 sticker widths. Both centers must agree, allowing independent perimeter evidence on a printed center. Require at least four supported stickers per visible side and at most five missing across the cube. Reject unexplained patches, strong conflicts and any view whose supported positions could hide a single outer turn. Clipped whites supply zero support. With well-separated references for white, yellow and orange, an independently measured bright yellow on the same plane can distinguish vivid amber and pale yellow using four agreeing samples out of five. This rule never changes the scanner palette. The exported counter `desk.exposureChecks` records accepted additional checks.

An existing Ready state tolerates up to 250 ms since the last desk match during a reach. **Entering** Ready requires a match within 125 ms so a nearly expired reference cannot flash Ready for one frame. A rejected pair with a knuckle outside the picture now prompts the user to move the camera back. A pair can still be lost with the cube in full view.

An empty landmark result means no pair. The timer never fills missing hands from color or a previous frame. Only when the landmark input is absent altogether, as after a worker failure during preparation, can the coarse region pass use warm color patches as a fallback. This fallback is vulnerable to warm backgrounds and needs a contrasting mat. Switching methods clears pending evidence. An interruption to the hand worker during a solve requires manual finish. Distances below are fractions of the apparent cube edge, and all thresholds are provisional.

| Phase | Required evidence |
|---|---|
| Prepare | A matched cube, a visible silhouette and distinct hands on opposite sides. Palm centers must be more than one edge to either side of the cube center with in-frame landmarks clear of the silhouette box expanded by 0.10 edge. The color fallback requires a horizontal gap over 0.24 edge on both sides. Keep them stable for 150 ms before requesting recording. A missing match can be bridged for up to 250 ms while the regions remain visible. |
| Ready | The recorder must acknowledge startup with `arm(nowMs)`. Wait 300 ms from the later of that acknowledgement and the current stable rest. A missing pair or silhouette may preserve an established Ready for 140 ms from the last observation. |
| Lift | The cube leaves its rest with both hands on it and stays off it: 600 ms more than 0.30 edge up the picture, or 1,200 ms if it is lower or comes toward the camera. The timestamp is when the cube left its place. The steps are below. |
| Pickup | A confirmed lift is also the pickup. After a manual start, both hands must appear close to the cube. Its lower contour must rise over 0.30 edge and its center over 0.22 for at least 30 ms. A cube crossing the top boundary can still show its lower edge. After an elevated two-hand grip, the next observation 30–120 ms later may confirm pickup with one measured hand remaining on the object if the clipped contour moves another 0.15 edge up with similar position and area. This cannot qualify a start, placement or release. |
| Placement | After pickup, look near the original desk height with a visible grip at or immediately before contact. Require a lower contour within 0.28 edge with landmarks or 0.17 in the color fallback, a center height within 0.28 and subsequent position changes within 0.09 edge. A bounce or lost silhouette cancels the candidate. A brief missing pair can preserve a stationary candidate for 140 ms but restarts the release dwell. |
| Finish | Require at least 200 ms of stable placement and a visible release. Normally both hands must remain clear for 130 ms. For fast withdrawals the landmark path can confirm sooner if both palms move outward over 0.15 edge and both gaps grow over 0.15 to exceed 0.40 edge across clear observations. Only then look for a sticker lattice with at least five observed positions on the object, at most five checks per second. Save the initial qualifying placement timestamp. The recorder also captures the confirmation delay. |

### The automatic start, step by step

A start is the **cube** leaving the desk in both hands. Hand movement neither starts the clock nor sets its time. Rises and heights are up the picture.

- **Reference.** A match older than 250 ms ends preparation, except during a reach. A match that moved or changed size by more than 0.12 starts the rest again.
- **Ready** needs one silhouette within 0.30 of the match, both hands clear and low beside it, and both palms within 0.10 of the first picture of the rest. The rest must last 150 ms to ask for recording and 300 ms after the recorder answers.
- **Ready ends** when the cube moves by more than 0.10 with the hands at rest or clear of it, when a landmark stays on the cube for 300 ms with the palms at rest, or when the pair or the silhouette is missing for 140 ms.
- **A reach** begins when the hands leave their rest, and ends Ready only after 10 s, or after 600 ms in which no hand was at the cube and the pair was not in view. A cube that leaves its place before the 10 s are over has 3 more seconds to be confirmed. Hands that stay still and clear for 150 ms have a new resting place and keep Ready. Hands may wait on the cube.
- **A new resting place.** Hands often shift the cube a little as they grip it. A cube that keeps its height within 0.08 for 250 ms, no higher than a push along the desk by one cubie can bring it, rests there. Every lift is judged and timed from the latest resting place, so a shift neither starts the clock nor dates the start back. That height is 0.22 to 0.30, depending on how steeply the camera looks down. Sideways movement never counts.
- **Both hands on the cube** means each came from its rest to within 0.20 of the cube, or within half its resting distance, no more than 1,000 ms before the cube left its place, or later. Once the cube is 0.22 up, a visible hand must touch it or have gone up with it by at least 0.4 of its rise. So a hand that only rests beside the cube does not count, and one hand alone does not start, as before. A hand seen farther away than that again, by more than 0.35, does not count. Hands may be hidden in between, and one may arrive late, while the cube is up.
- **The cube is up** by the smaller rise of its top and its bottom. Fingers can hide the lower edge and a tilt can raise the upper one, so one edge is not enough. Separate pieces of the silhouette count together.
- **Toward the camera** the cube rises little but grows. Only width beyond the diagonal of a resting cube counts, so a turn on the desk adds nothing. It is converted to a distance with a usual webcam focal length, half of which makes up for the drop in the picture.
- **Start** needs 600 ms with the cube more than 0.30 up in both hands, or 1,200 ms more than 0.22 up or 0.15 by growth. What one hand did alone does not count, so a second hand that comes late delays the confirmation and not the time. Both add up, and time lower than that counts back down at the rate of the faster one. The cube back within 0.08 of its rest in two pictures running starts over, so a cube raised for a moment and put back is not a start, and the next lift has its own time.
- **A hidden cube** neither adds to a lift nor ends it. When it shows again in its place, or after a rise of more than 0.30 both hands were seen back at the height where they held it on the desk, the lift before that is dropped and the next one has its own time.
- **A pause in the pictures** of up to 600 ms keeps the lift but adds at most 100 ms to it. It can delay a start, not confirm one.
- **The time** is halfway between the last picture with the cube in its place and the first with it more than 0.08 off it. Time spent moving low counts for at most 1,000 ms.
- **The opening pose** is the last one matched before the hands left their rest, since the cube can be turned in the hands before the start is confirmed. If the reach ends without a start, matching sets it again. A manual start takes the latest match.

The clock on the page runs dimmed from that time once the cube has been more than 0.30 up with both hands on it. The status then reads "Starting…" instead of "Ready", and the clock's label says that the start is not confirmed yet. Nothing else happens before the start is confirmed. If the cube is hidden after that and both hands are seen back at the height where they held it on the desk, the clock goes back to zero at once, before the cube shows again.

#### Known limits

- Lifting the cube in both hands to inspect it, for more than about half a second, looks the same as a start. Use Finish, New solve and scan again.
- Pushing the cube about 1.5 cubies or more away from the camera in one go and holding it there can start the clock, since one camera cannot tell it from a lift. Sometimes a cube held tilted with an edge off the desk for over a second is enough.
- For the same reason a cube raised by less than about 1.5 cubies and held still there can count as resting on the desk. In generated views, 17 of 40 lifts of 1 to 1.5 cubies held still were missed. The start comes once the cube is raised further, and is then usually timed from that second rise: up to 1.2 s late when a cube raised by 0.5 to 1 cubie waits there for 1 s.
- With both hands on the cube, a hand that is hidden for more than 1 s before the lift and never seen again loses the start. If the hand shows again once the cube is up, the start is found, with the right time.
- A cube shifted and lifted within about 250 ms of the shift can be timed from the shift, up to half a second early.
- A cube turned on the desk by the hands that then lift it keeps the pose from before the turn. If one layer is turned there, the cube no longer matches the scan: the analysis reports "Starting view not verified" and gives no moves.
- A solve done on the desk without lifting the cube does not start. It looks the same as handling the cube before a solve. Start manually.
- A lift toward a camera that looks steeply down may not be seen.
- If the pictures stop for 250 to 500 ms from just before the hands move, or just as they do, the lift is not found. Ready is lost and has to come back.
- A slow, steady lift can be taken for a cube at rest. In generated views, lifts to 1.8 cubies that took 2 to 3 s were missed (19 of 20). Lifts to 4 cubies were found up to about 2 s late when they took 3 s, and later still or not at all (4 of 20) when they took 4.5 to 6 s. A cube raised in steps of 0.6 cubie with pauses of 250 ms is timed about 1.2 s late, and later with longer pauses.
- A cube pulled 3 cubies nearer on the desk and then lifted by 1.8 cubies was found in 5 of 10 generated views.
- A blue patch that appears beside the gripped cube can join its outline and start the clock. An outline that turns 6 to 15% wider just as a shifted cube comes to rest can date the start up to 0.7 s early. Both were seen only with the simplified test pictures.
- A lift of less than 0.30 edge or toward the camera starts without showing "Starting…" first.
- A hand may join a cube that the other hand raised up to 3 s before. The start is then the moment the first hand raised it.
- A raised cube that is put down and raised again while both it and the hands are hidden keeps its first time.
- A raised cube that is put down while both it and the hands are hidden keeps showing "Starting…" until the cube or the hands are seen again, for at most 13 s after the hands left their rest. This concerns the display only.
- Hands that stay in view 0.2 to 0.4 edge from the cube, moving, keep Ready for 10 s. Ending it after 600 ms would lose slow reaches.
- Hands that reach for the cube more than 10 s before the lift lose the start. In generated views, lifts after 12 s were all missed. Rest both hands beside the cube again and wait for Ready.

During descent, the worker may report only one hand. After a confirmed pickup, this hand can provide contact evidence only if it overlaps the raised silhouette and stays on the same side through a measured descent. The lower edge must come down at least 0.20 cube edge and the center at least 0.15. The last elevated overlap may precede desk contact by up to 750 ms. Gaps in the observed hand trajectory may not exceed 100 ms. A stable contact requires repeated overlaps spanning at least 30 ms. Within 250 ms of the last overlap the observed hand must move out at least 0.15 edge with a gap over 0.20, and **both** hands must return and stay clear for 130 ms. The normal stationary placement and sticker lattice checks still apply. A lone hand cannot supply either timing endpoint by itself.

After affirmative bilateral release, both hands may leave the image during the remaining placement dwell. The cube must remain visible, stationary and structurally verified, within 140 ms of the last pair. Losing a hand cannot establish release. A renewed grip cancels release evidence.

A frame interval over 180 ms clears pending rest, pickup or landing evidence. A reach or lift from Ready survives up to 600 ms. It cannot erase a previously confirmed pickup or change the elapsed-time origin. An explicit camera interruption also invalidates the desk reference. The manual `start(nowMs)` can use a previously measured desk height for automatic finish. Without that reference or after a resolution change, use manual finish.

A desk-height hover followed by release, a low drop, or a mid-solve set-down with both hands withdrawn may look identical to an intentional finish. Holding the cube still near the desk before releasing can bias the time early. A partial grip can also obscure the lower contour and bias the time late. The clock excludes pre-lift footage. Neither the last turn nor a solved color pattern supplies either endpoint.

## Local Chrome replay

With Chrome and the project's development dependencies installed, run `node operator/timing.mjs "$clip" "$plan"`. The first argument is a local video. The second is a local JSON plan. Keep both files private. [The harness](../operator/timing.mjs) uses a temporary loopback server, permits local GET requests only, and passes the video to Chrome via a file input. The video stays off the server. The command prints aggregate counts and timestamps, without video, images or landmarks.

For a screen capture, replace the illustrative values below with the actual scanned state, interval and camera preview rectangles. Each crop is `[atMs, left, top, width, height]` in displayed video pixels from the top left. Include each layout change and start the first crop at or before `fromMs`.

```json
{
  "state": "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB",
  "fromMs": 1000,
  "toMs": 28000,
  "intervalMs": 24,
  "startupMs": 45,
  "delegate": "CPU",
  "crops": [[0, 80, 100, 960, 540], [4500, 120, 80, 1280, 720]]
}
```

- All times are milliseconds from the first displayed video frame. The start is inclusive and the end exclusive. Use a legal 54-letter state in URFDLB order. Supply `colors` as six RGB triplets in the same order for the actual scanned palette. Omitting them uses the default palette.
- For an original camera file, use its diagnostics JSON without `crops`. This replays the entire image and clip, reporting the supplied lift and end marks for comparison. A recording may begin too late to repeat the full preparation dwell. For a separate screen interval that started manually, set `manualStartMs` explicitly and include enough prior footage to verify the stationary cube. This simulates an active recorder and manual click, never an automatic lift.
- `intervalMs` is a minimum separation between selected presentation timestamps, defaulting to zero. Duplicate timestamps are skipped. `startupMs` simulates the recording acknowledgement delay, defaulting to 45. The worker uses the CPU by default. Selecting `"GPU"` runs the local GPU probe and fails if unavailable. Keep the delegate and input constant for comparisons.
- The sequential replay awaits each selected image, runs hand inference and calls the production session observer. It stops on automatic placement confirmation or at the interval end. It does not run the camera, live inference queue, recorder or a real-time watchdog. For a separate paced experiment use [the scheduling harness](../operator/pace.mjs).
- `readyEntries` and `readyLosses` count transitions. `heldReady` counts briefly missing observations bridged at rest. `matchMisses`, `cubeMisses` and `handMisses` describe preparation only, as far as each check was reached. `gaps` counts long intervals, tracking method changes and explicit interruptions. `landingResets` counts rejected provisional contacts, including motion during a solve. None is a camera frame-drop count.

## Evidence

Run `node --test tests/timing.test.js` for the generated checks. The fixtures use ray-cast cubes, ellipse-shaped hand patches and synthetic landmark sets at 640×360. They test delayed recorder acknowledgement, real grid detection, short and long observation losses, invalid hand movement, pickup, placement, release, a bounce, a drop, occlusion, a plain colored prop and manual timing. Empty, malformed, duplicate and missing landmarks are negative controls. Sizes, projected locations, lighting noise, hand colors and solved versus mixed endpoints vary across cases. These deliberately simplified hands exercise the rules and do not establish hand detection accuracy.

### Earlier screen replay before the knuckle change

One supplied screen recording gave 257 sampled views from 17.0 s up to 26.0 s. The cropped, resampled preview contains overlays. Local checks used the same window at 640×360 with different decoding paths and simulated recorder startup.

| Local software replay | Result in that window |
|---|---|
| Color fallback | 257/257 matching poses with nearby cube silhouettes. No qualifying hand rest. Broad warm regions connected to background or frame boundaries. |
| Apple Vision diagnostic, separate from the app | 257/257 pairs with at least five landmarks per hand at confidence ≥0.30. Mapping all joints to the timer with an immediate simulated startup acknowledgement yielded 160 Ready samples. |
| Chrome with bundled MediaPipe model | 257/257 pairs, 176 Ready samples with a simulated 45 ms acknowledgement. |

**Neither landmark replay confirmed an automatic lift** through the subsequent interval checked, ending at 28.0 s for Vision and 28.4 s for Chrome. These are correlated samples from a single clip used during development. They lack independent hand and timing annotations. They cannot establish physical rest, lift accuracy, correctness of the scan or a success rate on either camera. No new footage was captured.

### USB phone screen replay

The supplied USB phone screen recording showed a specific preparation failure. In 117 of 117 samples from 21 s up to 25 s the local model found two hands and the camera matched the cube, yet at least one estimated wrist fell outside the image. The former rule discarded every pair. Using the four knuckles recovered the resting palms. On its own this change also produced a premature lift at 22.792 s when the hands repositioned. Requiring both hands to approach the cube prevented that start. The final placement appeared about 0.24 edge higher than the original desk reference, outside the prior 0.17 allowance. Both hands moved clear and then rapidly left the frame.

The table gives seconds from the beginning of the screen recording. The same cropped 640×360 preview was replayed with its presentation timestamps in local Chrome. The replay used the scan checked against the on-screen thumbnails, real hand inference and a simulated recorder acknowledgement 45 ms after the request. Processing was sequential without real-time frame drops. Frames were selected at least 23 ms apart from 19.250 s, or 41 ms apart from 19.258 s for the slower check. Each pass ended at automatic confirmation or the end of the available camera view.

| Software pass | Frames | Record request | First Ready | Lift | Placement | Confirmed |
|---|---:|---:|---:|---:|---:|---:|
| Previous, about 30/s | 992 | 25.508 | 26.017 | 28.592 | — | — |
| Revised, about 30/s | 951 | 20.725 | 21.092 | 28.558 | 49.750 | 50.617 |
| Revised, about 20/s | 633 | 20.708 | 21.058 | 28.575 | 49.750 | 50.617 |

Ready occupied 148 of the first 278 samples in the revised 30/s replay and 77 of 278 before the change. The revised result had four Ready stretches as the hands repositioned. The final stretch ran from 25.675 s to 28.592 s. A first Ready signal does not guarantee an uninterrupted lock. The original run ended with a manual stop. Neither automatic placement estimate has an independent contact reference. These are development measurements from one screen capture under repeated sampling. They cannot establish physical accuracy or real-time throughput.

The tests exercise clipped wrists, bad knuckles, too few visible points, hands repositioned without pickup, deeper placements, one-sided release, fast withdrawal and disappearance during release. A model can still predict landmarks on obscured fingers. These checks do not establish the timing of real pressure changes or solve completion.

### Repeated pickup attempts in a later screen recording

The earlier timer lost Ready eight times over a 16.500–78.500 s sequential replay and detected no lift. The first loss occurred while the cube still matched and two hands were visible. Both palms rose, then one rotated edge-on. Its projected knuckle span fell to about 57% of its resting value while its fingers closed in. The old rule required about 74% of resting span even during a reach. It rejected the motion before the other hand reached the cube. The top of the cube then crossed the image boundary. For roughly half a second the silhouette filter discarded the whole object even though its lower contour was visible. Faster inference alone would not fix these two failures.

The first apparent pickup and return were replayed separately from 16.500 s to 22.200 s in Chrome 159 with CPU MediaPipe, a 640×360 cropped preview, the scanned palette and state checked against the thumbnails, and a simulated 45 ms acknowledgement. The earlier timer produced **no start at any of the three sample spacings**. The revised timer gave one uninterrupted Ready ending in a lift in each of these passes. All times below are screen recording seconds.

| Minimum sample spacing | Ready | Lift | Placement | Confirmed |
|---|---:|---:|---:|---:|
| 24 ms | 18.525 | 20.342 | 21.395 | 21.712 |
| 50 ms | 18.592 | 20.367 | 21.528 | 21.728 |
| 65 ms | 18.592 | 20.367 | 21.395 | 21.728 |

Moving the replay start forward by 17 and 37 ms at both 50 and 65 ms spacing gave the same endpoint times. These selections can converge to the same samples after a gap. Additional 45, 55 and 60 ms spacings also produced both endpoints. At 70 ms the first observed simultaneous grip came after the cube had begun to rise. The intermediate revision still reset Ready, despite two prior observations of both hands rising. Checking that both hands grip an already rising cube recovered lift at 20.367 s, placement at 21.562 s and confirmation at 21.812 s. Across these tests placement shifted by up to **167 ms** with sample selection. The generated controls reject sideways slides, downward motion, missing contact, a single rise and one missing hand in this case.

In the 24 ms replay one full geometry search and 121 positive image rechecks supplied the 122 pre-start matches. The first attempt ended before the longer solve began. To assess that later finish independently, a separate 47.900–78.500 s pass used an explicit manual start at 48.760 s and 24 ms minimum spacing. It rejected 25 provisional contacts, estimated placement at 78.162 s and confirmed at 78.453 s. The original interface displayed a 29.381 s result after manual start. Screen timing, resampling and the unknown physical contact instant preclude interpreting this as an accuracy measurement.

The previous USB clip was checked again from 19.250 s to 31 s at 23 ms minimum spacing. The revised path still started at 28.558 s, avoiding the earlier repositioning trigger at 22.792 s. It held Ready across four missing observations and still showed four separate Ready stretches. Longer knuckle loss, substantial hand repositioning and raised hands away from the cube continued to disarm it.

These are development replays of supplied screen captures with repeated samples and no independent annotations. They do not establish physical timing error, live throughput, missed camera frame counts or reliability across devices. Generated negative controls cover isolated rises, shrinking palms, an approach without a lift, missing hand evidence, loss before release, a bounce after release and explicit interruptions.

### Original camera file with a 76.649 s lift mark

The supplied 1280×720 camera recording has an automatic lift mark at 76.649 s and a manual finish mark at 82.629 s. Preparation had already begun before the saved video started. The diagnostics cover a longer period than the file. The original preview reported 6,960 hand observations, no observation interval above 180 ms and a 34 ms 95th percentile decision age. The original timer lost Ready three times. See the [full sequential and paced replays](verification.md#first-paired-camera-original) for the integrated changes to desk matching and timing. Those counters alone cannot establish whether a hand was correctly located.

Focused Chrome 159 replays used the recorded state and palette, the full image at 640×360, CPU or GPU MediaPipe as indicated and a simulated 45 ms recorder acknowledgement. To repeat a window with the timing harness, use a copy of the local diagnostics plan with `crops` set to `[[0, 0, 0, 1280, 720]]` and set the interval explicitly. This selects a time range within the original. No crop or copy of the footage is needed.

**Preparation.** With the earlier desk matcher, the first four seconds had two valid palms on 240 of 240 GPU samples but only six matches to the scanned state. In a separate 51.500–73.000 s GPU window using 26 ms minimum spacing, the hand model returned two hands on 597 of 645 samples. The matcher succeeded on 480. Many rejected pairs had one little-finger knuckle just outside the left edge. Keeping the matcher fixed, the bounded exception for that knuckle reduced rejected hand observations from 328 to 170. Ready increased from 92 to 209 samples across four windows instead of two. The first Ready moved from 67.008 s to 56.671 s. Neither replay started the solve in that window. This comparison measures availability of Ready. It does not demonstrate continuous readiness or physical rest.

**Lift and set-down.** In an isolated replay from 73.000 s to the end, the original GPU rules missed lift even though the live app started. At 76.680 s both palms had risen and both landmark gaps were under 0.20 edge, yet one palm center moved about 0.14 edge outward as the projected knuckle span shortened. Its displacement exceeded the old limit of 0.10. Later a raised two-hand grip was visible from 79.563 to 79.681 s. During the descent only one hand was reported. That hand visibly overlapped the descending silhouette and moved away before both hands appeared clear at 81.016 s. The old placement rule required a pair near the first contact and discarded every single-hand observation.

After accounting for palm rotation and the single visible grip, CPU and GPU replays at every distinct presentation timestamp estimated lift at 76.664 s and stable placement at 80.780 s. Confirmation came at 81.131 and 81.149 s respectively. Both still missed lift at 28 ms minimum spacing. At that spacing a GPU replay saw rises of 0.05 and 0.15 edge at 76.647 s, then 0.22 and 0.27 at 76.680 s. By 76.714 s only one palm qualified. The additional check for one leading hand recovered both endpoints at 28 ms minimum spacing on CPU and GPU. Both gave lift at 76.647 s, placement at 80.780 s and confirmation at 81.149 s.

The placement estimate precedes the manual button press by about 1.85 s. There is no independent physical set-down timestamp. These sequential checks used the clip that informed the changes. Results may depend on hand tracking history, compression, sampling and delegate. Synthetic controls include one stationary hand, two hands moving outward, a clipped but inconsistent knuckle, a single overlap, a side switch during descent, an obscured withdrawal, a missing grid and a bounce.

## Physical validation

For physical verification, record 20 paired starts and stops against the physical timer on a common timeline. Report missed, spurious and manual events separately. For qualified pairs report signed and absolute errors at lift and set-down, elapsed-time error, and uncertainty from frame cadence and display refresh. Measure the pad-contact versus cube-contact offset separately. With only elapsed totals, leave endpoint errors unverified. Include a stationary hold, one hand lifting, a hover, a bounce, an obscured release, a drop and a mid-solve rest as controls. Repeat at matched framing with each camera source. Keep all footage local.
