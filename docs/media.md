# Local capture and decoding

[Capture and decode](../src/offline/media.js) run in Chrome. No camera access is needed to run `npm run media:chrome` after development setup. The [test](../tests/media-browser.mjs) generates the clips in browser memory and uses a local module worker. It does not write video files.

## Recording boundaries

`Capture` borrows one live video track from the original preview stream. It constructs a video-only stream for [MediaRecorder](https://www.w3.org/TR/mediastream-recording/) and requests VP8 WebM at 12 Mb/s, falling back to VP9 WebM then MP4 if unsupported. Negotiated frame size, cadence, codec availability and encoding load depend on the machine. The recorder receives the source track independently of preview callbacks, overlays and the analysis canvas. A skipped preview callback alone cannot establish a hole in the recording.

- Await the recorder's start event before arming. Its timestamp estimates where the clip begins on the page's monotonic clock. Use `liftMs - epochMs` for the estimated video-relative lift. Preserve the independently timed solve duration. Device buffering and encoder delay still require physical measurement.
- Stop requests wait for final [data delivery](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/dataavailable_event) and the stop event. Half-second chunks are a buffering request. The clock and reconstruction never count chunks as frames. Startup and finalization each time out after five seconds.
- The app accepts up to 512 MiB of chunks and sets a five-minute timeout including lead-in. The encoder can have additional data in flight. JavaScript timers may be delayed. On failure, discard pending chunks, keep the solve clock independent and surface the error. Stop and discard leave the preview track live. Camera close owns track shutdown.
- Capture releases its chunk references on stop, failure or cancellation. The caller owns the resulting Blob and any object URLs. On explicit removal, discard or page exit, terminate analysis, detach media, revoke URLs and drop references. Chrome manages when it reclaims Blob backing storage. No upload or automatic persistent video store is used.
- **Save video** is optional for in-app captures. It is offered as soon as the recorder has stopped, also during analysis. It requests a local download of the recorded Blob with the recorded WebM or MP4 extension. The copy includes the lead-in and release confirmation, with no overlays, trimming, sound or transcoding. The page cannot remove downloaded copies or imported originals.

## Decoding and import

The only input is a local Blob or File. [Mediabunny](https://mediabunny.dev/guide/reading-media-files) checks WebM, MP4 and QuickTime containers and the primary video track. The [sample iterator](https://mediabunny.dev/guide/media-sinks) uses WebCodecs, orders pictures for presentation and limits prefetch. The decoder awaits each analysis callback and closes the VideoFrame and backing sample even if the callback throws. Draw using `frame.displayWidth` and `frame.displayHeight`. The callback receives the display orientation, including the track's rotation.

`inspect` returns track duration, first timestamp, dimensions, rotation and codec. The `decode` callback gets the presentation time relative to the first displayed picture of the original clip in milliseconds and the overall video duration. The underlying [VideoFrame timestamp](https://developer.mozilla.org/en-US/docs/Web/API/VideoFrame/timestamp) is in microseconds. Negative preroll is skipped. A nonzero origin remains available as `firstPtsMs`. For a WebM with no final sample duration the end can equal the last timestamp. Decreasing timestamps and a missing final picture relative to the container are errors. A missing interval inside the file stays missing. A complete-looking shortened file or a duplicate picture may be indistinguishable from valid input without an independent reference.

### Long waits before the start

`decode(blob, onFrame, startMs = 0)` accepts the start of the analysis interval on the original clip clock. For a start beyond eight seconds and no later than the last picture, it can seek to the picture covering `startMs - 1000` and continue through the end. This includes the 450 ms of lead-in used by the recognizer. The decoder may need earlier keyframes internally. It requires both a zero track origin and a verified picture at zero. Shifted timelines, uncertain origins, failed seeks and seeks that miss the requested lead-in use full sequential decoding. Once a callback has run, errors propagate without replaying previously delivered frames.

`decodedFromMs` gives the first delivered picture's position on the original clip clock, zero for a full decode. `durationMs`, `lastMs` and callback times remain on that clock. Only delivered pictures contribute to `frames`, `fps`, `maxGapMs` and `duplicatePts`. A partial decode cannot audit cadence during the skipped wait.

For phone imports prefer unedited originals. The pinned demuxer emits a warning for unsupported multi-edit and non-unit-rate timelines. The reader rejects those inputs. A rendered slow-motion export can already have retimed samples without an edit list. Treat playback timing as unverified until compared against a clock in the scene. No assumed slowdown is applied. Use SDR for the first comparisons. HDR color handling, mirrored captures and device-specific files still need tests.

## Evidence on 25 December 2026

Chrome 159.0.8154.113, synthetic 320×180 input. The worker decoded variable 33,333 / 16,667 / 8,333 µs intervals, a duplicate image, an initial 1,234 ms offset and a deliberate 500 ms hole. The observer checked each ID in the decoded pixels. Mux and demux used the same library, so this is an interoperability test against the input manifest and Chrome codecs, with no independent container implementation.

| Generated container | Correct IDs | Max absolute relative PTS error | Largest interval |
|---|---:|---:|---:|
| WebM VP8 | 24/24 | 0.335 ms | 500 ms |
| MP4 AVC | 24/24 | 0.002 ms | 500 ms |
| MOV HEVC, 90° rotation | 24/24 | 0.002 ms | 500 ms |

A separate run with the real Chrome recorder and a generated 20 Hz canvas returned 23 decoded pictures over 1,100 ms between the first and last timestamps. The largest interval was 51 ms. The start event arrived 54.6 ms after the request. Paint times were 2.2–3.3 ms earlier than estimated by the event time plus relative PTS. These numbers vary with scheduling. There was no display loop or real camera. The original track remained live.

The harness also checked malformed input, a truncated header, an unsupported edit rate and early callback failure. A simulated recorder drove delayed start, late final chunk, cancellation during startup and finalization, excess bytes, unexpected stop and an encoder abort. No MacBook camera, Continuity Camera, iPhone original, physical timer or hardware performance is verified by these checks.

### Seeking checks

The same Chrome worker compared complete and partial reads of 128 generated pictures per container. For a requested 9,675.5 ms start it delivered the last 38 pictures, beginning at 8,647 ms in VP8 WebM and 8,646.649 ms in AVC MP4 and rotated HEVC MOV. Every decoded ID, timestamp and duration in the suffix matched the corresponding complete read. The largest measured interval fell from 950 ms to 310 ms because the earlier gap was outside the window. The tests also check a shifted origin, the eight-second threshold, simulated empty, late and throwing seeks, and cancellation during the first callback.

One local comparison used an 82.632 s original 1280×720 VP8 recording with a start near 76.649 s. Chrome delivered 4,954 pictures in 10.65 s for a full read and 420 pictures from 75.646 s onward in 1.79 s for the partial read. All 386 pictures from 450 ms before the selected start through the end had matching times, durations and weighted RGB sums on 64×36 samples. These checks can miss pixel differences. Times include demux, decode and sampled pixel comparisons on one machine. They exclude reconstruction and cannot predict end-to-end latency or verify the timing marks.

## Third-party software

[Local browser module](../vendor/mediabunny.js) is the unmodified `dist/bundles/mediabunny.min.mjs` in Mediabunny 1.66.8, renamed for the static server. Copyright © 2026-present Vanilagy and contributors. Distributed under the [Mozilla Public License 2.0](../vendor/mediabunny.LICENSE). The corresponding source code is available under `package/src` in the [exact npm source archive](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz). No package download is needed at runtime.

Archive integrity `sha512-/1FZuI/nWLOxvDSNTyTh5dYaVenQvAzfBm3c+jkVCiaPeuR1rSoEKS5plM8l8cJxp2TLD3BhNNtYVp4lHkh4Og==`

Local bundle SHA-256 `e3792bdb58f6ea8de3d74a30b380057661a7621447a54df21090a0b3c8da8d8b`

On upgrade check both the archive and copied bytes, review the demuxer's edit-list handling and rerun the generated media suite. The server exposes this module and four explicitly listed [hand model assets](hands.md).
