# Four short camera trials

Start with **visible**. Each row is a separate attempt with a fresh scan. Work on the Mac and keep the video, log, diagnostics and observer notes together outside the project. The prepared JSON files are blank observer forms. The tracker never reads them.

## Set up the cube

Start solved with white up, green facing you and red on your right. Keep this grip. Read a clockwise move while looking directly at that face. A prime reverses it and a 2 means a half turn. B refers to the blue back face.

| Trial | Setup from solved | Perform after the timer starts |
| --- | --- | --- |
| visible | `L' D F' U2 R D' L2 F U' R'` | `R U F' L2 D R' U2 F D' L` |
| inverse | `L' D F' U2 R D' L2 F U' R'` | `R U F' L2 D ( B B' ) R' U2 F D' L` |
| single | `L' D F' U2 R B' D' L2 F U' R'` | `R U F' L2 D ( B ) R' U2 F D' L` |
| empty | `L' D F' U2 R D' L2 F U' R'` | `R U F' L2 D ( ) R' U2 F D' L` |

## Record

1. Use the Mac camera for the app. Use a separate side view, for example a phone recording locally, to see the turns even behind the card. Include a physical timer if available. A helper can move the card for you. Keep the solve area, hands and cube visible to the main camera.
2. In Chrome choose **Open camera**, scan all six faces and check the accepted stickers against the key's `start`. If they disagree, retain that as a scan miss and rescan. Select **Prepare solve**, set down the cube with two faces visible, and rest both hands beside it.
3. At **Ready**, lift both hands and pick up the cube. Pause briefly, then make the listed turns at a comfortable pace with clear pauses. At `(` cover the entire cube from the Mac camera for one to two seconds. Make only the enclosed turns and uncover at `)`. In the empty trial hold still under the card. Pause briefly in clear view before continuing.
4. Put the solved cube down and move your hands clear. Have the observer record what actually happened before anyone looks at the app's moves. A misturn or an obscured reference view means this planned trial needs a repeat. Keep the attempt separate.
5. At **Review**, save the unedited **Save log**, **Save video** and **Diagnostics → Save diagnostics** files before starting another attempt. Keep the original video including the lead-in. Keep the side recording separate. No uploads are needed.

## Score against the independent view

Work from a copy of the JSON form for this trial. Use the side recording to verify the executed sequence. Align the two views using the same visible pickup or a shared timer. The log clock starts at the diagnostics file's `fromMs` on the primary recording. Express all intervals as milliseconds from that point. Never derive the expected moves or their times from the app's move events.

- Fill in the observer video's frame rate in `fps`. Put the independent elapsed time in `seconds` if measured. Otherwise leave it null.
- In each `turns` row fill in motion onset and completion, for example `["R", 610, 810]`. Include hidden turns. Use distinct, sequential motions.
- Set `coverMs` to the first intrusion through the last exit of the card in the primary view. Include both transitions. Leave it null for visible.
- Set `observed` to true only after verifying the scan, actual moves, solved endpoint and alignment. If a turn cannot be judged, keep it unverified.

From the project folder, substitute the three local file paths in this order.

```sh
node operator/recording.mjs score "$LOG" "$DIAGNOSTICS" "$OBSERVER_KEY"
```

A visible pass needs every move correct with no gaps. A covered pass needs all visible moves, no hidden confirmations, one gap spanning the entire cover, a correct recovered state and an unverified finish. Each confirmed time must match a distinct motion within two observer frame periods. A missed move inside a gap is incomplete. A wrong confirmation, silent omission, wrong recovery or early closure fails. A recovery during motion checks the last completed sticker state only. Inspect pose separately. Timer error is reported separately and does not decide the sequence result.

To prepare another set, use a new folder name. Existing folders are never overwritten.

```sh
node operator/recording.mjs prepare "$HOME/Cube Trials 2"
```
