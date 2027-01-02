# Working on the camera experiment

Read the [quick start](README.md), [evidence rules](docs/experiment.md) and [verification record](docs/verification.md). Read [HANDOFF](HANDOFF.md) for the recording-first direction. The current priority is an accurate scan of a freely moving cube. Keep live tracking as a comparison until the [offline experiments](docs/reconstruction.md) establish a replacement. Follow the [unbranded interface guidelines](docs/design.md). Recording, timing, decoding and move reconstruction run behind the default UI. Keep automatic endpoints and reconstruction confidence independent. History and hosting remain deferred.

## Develop locally

Use Node 22 or newer. Runtime uses built-in Node modules, browser APIs and pinned local [demuxer](docs/media.md) and [landmark](docs/hands.md) files. Install development tools to run the checks.

```sh
npm ci
npm run check
npm run scan:print
npm run framing:chrome
npm run media:chrome
npm run hands:chrome
npm run phone:chrome
npm run offline:chrome
npm run offline:sweep
npm run join:sweep
node tests/gap-sweep.mjs
npm run chrome
CADENCE=20 npm run chrome
```

The check command runs lint, formatting checks and the Node test suite. The legacy Chrome test starts an ephemeral loopback server, injects a synthetic stream at the permission boundary and closes its browser afterward. The cadence option adds a moving preview for 20 seconds. To run the cross-browser suite, use `npx playwright install webkit` followed by `npm run browser`. A Safari hardware trial is separate.

Use ESLint's recommended rules and the repository Prettier settings. Run `npm run format` after edits. Use named functions for decisions, keep hot loops small, document units and thresholds, and isolate renderer interpolation from recognition. Synthetic fixtures live only in tests. Keep reference states, expected sequences, scores and observer decisions out of src.

## Source layout

The entry point is [src/app.js](src/app.js). Preview frames supply scanning, desk matching and lightweight timing observations. MediaRecorder borrows the original video track. A separate worker decodes and analyzes the finished clip in timestamp order. The legacy tracker is behind `#live`. Rendering consumes the resulting state. Display interpolation never supplies evidence to the recognizer.

| Location | Responsibility |
|---|---|
| [src/](src/) | Session coordination, camera ownership, frame timing, cube permutations, geometry and the trial event log. |
| [src/vision/](src/vision/) | `detect.js` combines regions, projected lattices, sticker samples and faint junctions. Color and lighting modules classify measurements. |
| [src/scan/](src/scan/) | `model.js` checks face geometry and maps visible stickers to cubie coordinates. The scanner combines repeated readings, resolves face orientations and checks reachability. |
| [src/offline/](src/offline/) | Solve lifecycle, local hands and desk timing, recorder, decode worker, trajectory hypotheses, gap and checkpoint rules, validated log import and corrections. |
| [src/tracking/](src/tracking/) | Estimate pose, acquire a known state, compare layer trajectories and run untimed practice. `seams.js` checks sticker detail on projected faces. `continuity.js` checks the evidence around skipped callbacks. Sparse flow only affects the display. |
| [src/view/](src/view/) | Project and animate the 3D cube, filter the displayed pose and handle inspection. |
| [src/ui/](src/ui/) | Browser controls, camera annotations, scan progress, manual entry, diagnostics and replay navigation. |
| [tests/](tests/) | Node regressions, browser integration and synthetic sweeps. `fixtures/` contains generated inputs. `fixed/` preserves the retired fixed-guide baseline for comparison tests. |
| [operator/](operator/) | Independent action scripts, blank score sheets, local scorer and [video replay tools](docs/verification.md#second-cabled-phone-attempt). The server excludes this directory and the tests. |

## Regression workflow

1. Reproduce with a fixed seed or a synthetic fixture before editing thresholds. First isolate missing geometry, unclear color, pose ambiguity and inadequate motion samples. Collect numbers only. Never commit camera images, video, frame buffers or private logs.
2. Add a positive case and a negative control. A failure to commit is different from a wrong commitment. Score initial scan accuracy, full sequence accuracy and false recoveries separately. Repeat with a different seed to avoid tuning exclusively to one fixture.
3. Run the relevant scripts in [the verification record](docs/verification.md). For timings, run the cadence test alone. Record versions, lighting, cube, achieved speed, number of attempts and failures. Preserve unmeasured fields as pending.
4. Keep the synchronous callback free of retained images. Temporary masks must be cleared even on error. A late stream must be released after close. No view estimate can update the puzzle state. Never animate across unknown coverage.
5. Update the verification record when evidence or behavior changes. A later integration decision requires observer-scored physical trials. The blank CSV is a template.

For low-contrast changes, run `node --test tests/detect-camera.test.js tests/surfaces.test.js tests/view-filter.test.js`. Include a translating layer turn and an actual whole-cube regrip. A change that reduces false turns by suppressing every layer onset can slip past a pose-only test. Keep the browser path in the loop. Sampling a recording at different offsets can change which adjacent views survive.

## Next physical comparison

Use a solved cube and one known mixed state in both light setups. First test unassisted scanning. Leave the camera in place, repeat with the other cube, then adjust a single factor. On a miss, record the center RGB triplets if available, missing thumbnail positions, erroneous center names, browser, distance, processed rate, skips and p95. For misreads, compare the displayed starting scan to the transcription. For turn losses, note which adjacent strip was actually visible. This allows contributors to design a numerical fixture without collecting footage.
