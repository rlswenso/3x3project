# Local 3×3 scanner and solve recorder

Scan all six faces in Chrome, inspect the starting state and record a timed solve. After set-down the app analyzes the video locally. Review the moves beside a 3D replay and export the event log. Both automatic timing and reconstruction are experimental. A reachable scan can still be wrong, and a covered turn can leave a gap.

## Run locally

Use Node.js 22 or newer. From this folder run

```sh
node server.js
```

Open [localhost:4173](http://localhost:4173) in desktop Chrome. Reload after restarting an older server. No build, install, internet connection or account is required for the app. Control-C stops a foreground server.

1. **Open camera** and allow video. Choose the MacBook or iPhone in **Camera** below the picture. The phone uses [Continuity Camera](https://support.apple.com/en-us/102546). Switching cameras restarts the scan. For original iPhone files see [Open video](docs/usage.md#original-phone-video).
2. Show the cube anywhere in the frame, about 30–45 cm away. Turn the whole cube slowly with the layers fixed. Inspect all 54 stickers after **Scan passed**. A thumbnail retries one face. If a layer moved, restart.
3. **Prepare solve**. Put the cube on a dark mat with two adjacent faces clear. Rest a hand on each side, separated from the cube. Wait for **Recording** and **Ready**. Lift both hands visibly, pick up the cube and solve. The model stays out of the way.
4. Return the cube near the same spot and move both hands clear. Wait for local analysis. The camera stays on. If detection misses a boundary, use **Finish manually**, **Stop and mark time** or **Adjust timing** as appropriate.
5. Play or step through the replay. Check gaps against the clip. If **Possible turns** appears, verify each suggestion against the video. **Review moves** applies manual corrections. **Save log** downloads JSON. **Save video** optionally keeps a local copy for testing. Confirm the downloads you need, then **Remove video** releases the temporary clip. **Open log or recording** replays the saved log alone or [reanalyzes a local video with its diagnostics](docs/usage.md#reopen-a-recording).

For the first test try a known scramble and one slow visible turn. For a missed pickup or turn, **Save video** and **Diagnostics → Save diagnostics**, during analysis or at Review, preserve a matched pair for local investigation. The [Chrome guide](docs/usage.md) covers scanner checks, phone setup, timing fallbacks, notation, checkpoints and a physical test sequence.

## Privacy and limits

Camera recording is video-only and bounded to five minutes including preparation or 512 MiB of chunks, whichever limit is reached first. Keep the tab visible. The loopback server only serves the app and bundled dependencies. No recording is sent to the server. Temporary video is held by Chrome. Reload, navigation or discarding an attempt can lose unsaved work. The app never deletes an imported original. **Close camera** releases the stream.

The [verification record](docs/verification.md) distinguishes generated inputs, the supplied screen recording and pending physical trials. A gap means the camera could not establish the path. Set-down alone cannot verify a solved state. No physical accuracy or processing-time guarantee has been established.

## Development

- [Contributor guide](CONTRIBUTING.md) and [technical strategy](docs/reconstruction.md)
- [Recorder and decoder](docs/media.md), [local hand model](docs/hands.md), [timing rules](docs/timing.md) and [offline engine](docs/engine.md)
- [Observer scripts](operator/scripts.md) and [scoring guidance](operator/README.md)
- The old [live experiment](docs/experiment.md) is available for comparison. Open [localhost:4173/#live](http://localhost:4173/#live) and reload. Return to the base URL and reload for recording.
