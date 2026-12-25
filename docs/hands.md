# Local hand landmarks

The [hand worker](../src/offline/hands-worker.js) uses Google's [MediaPipe Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web) for [desk timing](timing.md). It runs in Chrome with local WebAssembly and either a GPU or CPU delegate. The runtime uses video mode, the default confidence thresholds of 0.5 and a maximum of two hands. The model detects hands and estimates keypoints. These observations alone cannot establish contact, lift or hand identity across frames.

### Startup and scheduling

Opening the camera in recording mode starts one speculative GPU worker. During scanning it receives **no camera frames**. It runs two generated blank images to compile shaders and screen for a slow second inference (over 35 ms). If it has failed, has timed out after 10 s or is still loading at Prepare, the session terminates it and starts the CPU model immediately. It never waits for both. Closing the camera or page also releases the spare worker. An attempt owns its detector until recording stops, the user cancels or the detector fails.

If a GPU job fails before lift, the session clears motion evidence and retries on CPU while retaining any active recording. Failure on CPU before lift enables the labeled color fallback. A detector failure during the solve preserves the clock and requires manual finish. A 2 s response timeout catches a hung worker. These are availability measures. Hardware acceleration and performance vary with Chrome and the device.

The worker has one outstanding inference and the page can keep **one newer waiting image**. A fresher preview replaces the waiting image. On a response, dispatch the newest pending image before performing the desk check, provided its presentation is no more than 40 ms old. A slow worker cannot build up a queue of old landmarks. Recorder input is independent of this scheduling. Check the [paced replay measurements](verification.md#second-cabled-phone-attempt) for discarded previews.

[HandFrames](../src/offline/hands.js) accepts `{ data, width, height, atMs }` with a transferable RGBA buffer and strictly increasing monotonic milliseconds after `{ ready: true }`. The response returns the same pixels and time alongside `hands`, an array with zero to two sets of 21 landmarks. Each landmark has normalized image coordinates `x`, `y` and relative depth `z` with the wrist as origin. Depth is an estimate in model coordinates. The consumer must handle missing hands and changes in list order. Failure returns `{ error }`. Answers older than 180 ms cannot trigger a timing endpoint. Six consecutive late results count as detector failure.

## Offline operation

The [loopback server](../server.js) exposes only the four runtime assets listed below from this package. The worker's content security policy allows same-origin scripts and connections and permits WebAssembly compilation. A worker-local fetch guard is in place before importing MediaPipe. It permits only GET requests for the bundled WASM binary and model and rejects redirects. This also blocks the upstream metrics sender described in the [original NOTICE](../vendor/mediapipe/NOTICE). The app supplies explicit local paths to avoid default CDN resolution. No model download, analytics endpoint or remote inference service is needed at runtime.

## Pinned files and provenance

[MediaPipe Tasks Vision 1.5.0](https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-1.5.0.tgz) was checked against the [npm registry metadata](https://registry.npmjs.org/@mediapipe%2ftasks-vision/1.5.0) before extracting the module files. The archive integrity value is `sha512-xO/MMBsBGxJAdFMWOh4B95tPC4sP1p7qIYL3M3Is69r/h7/Vc0dfYAj4+MQRXQDG8TwwPzflgldiH/2FGrX6EQ==`. The [Apache 2.0 license](../vendor/mediapipe/LICENSE) and NOTICE accompany the unmodified distribution files. The ECMAScript bundle was renamed from `vision_bundle.mjs` to `vision_bundle.js`.

The [FP16 version 1 model](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) comes from Google's MediaPipe storage. Its byte count and SHA-256 match the [Apache 2.0 model card](https://huggingface.co/litert-community/MediaPipe-HandLandmarker-Full) linked from Google's Hand Landmarker documentation. The model contains both palm detection and landmark estimation.

| File in `vendor/mediapipe/` | Bytes | SHA-256 |
|---|---:|---|
| `vision_bundle.js` | 168229 | `841243fae6e875aabc14ee1578edb8ca3eb718aaa2914685dedb9ad198a5e43e` |
| `vision_wasm_module_internal.js` | 345266 | `359a23ccd39f2f4184bc5938d5788c859eff7f0760c36dc29b5facc3522210c8` |
| `vision_wasm_module_internal.wasm` | 13793942 | `9551169cf8ba633aef26ce709ec4fc9084540b119706440f66ce8f967418cf1a` |
| `hand_landmarker.task` | 7819105 | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |

## Verification

Run `node tests/hand-browser.mjs` after development setup. On 25 December 2026 Chrome 159.0.8154.113 loaded the local model, returned no hands on five generated 640×360 black frames, returned their original buffers unchanged and preserved fractional millisecond timestamps. The [test](../tests/hand-browser.mjs) rejects unexpected non-local requests and checks that a backwards timestamp and a missing local model produce errors. One run took 108.5 ms to initialize, 73.8 ms for the first exchange and 16.9–18.0 ms for the remaining four. These timings include message transfer. They describe blank frames only. Physical hand detection accuracy, frame cadence and endpoint errors require separate measurements.
