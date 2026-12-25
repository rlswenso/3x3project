# 3x3project

A local browser experiment for scanning a physical 3×3 cube, following its orientation and recording the turns a single webcam can confirm. The timer keeps running if tracking fails. Replay marks gaps and jumps to verified checkpoints without filling in unseen moves.

**Experimental.** Scans can mistake stickers across a seam for a face. Center logos and glare can interfere with color readings. A missed video callback can open a gap even before the first turn. Reliable live solves have yet to be demonstrated. See [known limitations and test results](docs/verification.md).

## Run locally

Open Terminal in the project folder with Node.js 22 or newer installed.

```sh
node server.js
```

Open [localhost:4173](http://localhost:4173) in Safari or Chrome. Select **Open camera** and allow video. Use Control-C in Terminal to stop the server. The app runs without a build or package install.

1. Start with a solved cube about 30–45 cm from the camera. Keep it anywhere in view with individual sticker seams visible.
2. Rotate the whole cube slowly to show all six centers. Keep the layers fixed until the scan passes. Compare the model to your cube.
3. Show two adjacent faces. Once **Ready** appears, try a slow outer turn. Check that the correct layer and direction appear in the log.
4. For a timed test, select **Start trial**. Cover the cube to induce a gap. Rescan and verify a checkpoint to resume, or **Finish** with the gap open. Step through the replay with **Back** and **Next**.

The [camera guide](docs/usage.md) covers center colors, manual entry, diagnostics, scan retries and recovery.

## Privacy

Video stays on the device. The app processes frames in memory and discards them. **Close camera** releases the stream. Refreshing clears the session. **Save log** downloads elapsed time, the initial cube state and timestamped events. Keep exported logs and completed score sheets local.

## Testing and development

- [Observer protocol](operator/README.md) with [randomized scripts](operator/scripts.md), a [scorecard](operator/scorecard.md) and a [blank sheet](operator/trials.csv). Record deviations before inspecting the output.
- [Evidence and replay rules](docs/experiment.md) explain when a move can be confirmed.
- [Contributor guide](CONTRIBUTING.md) covers the source layout, automated tests and how to reproduce a failure.
