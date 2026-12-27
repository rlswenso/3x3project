# Profiling a synthetic search

The optional `--profile` flag records totals for each worker in the Chrome benchmark. Run cases sequentially. Keep the case ID fixed when comparing instrumentation overhead.

```sh
node bench/chrome.mjs warmup-30
node bench/chrome.mjs warmup-30 --profile
node bench/chrome.mjs covered-30
node bench/chrome.mjs covered-30 --profile
```

For local code, set `options.profileSearch` to `true` on the analysis request. Each `stats.decoder.runs` entry with a reported snapshot has its own `profile`. An interrupted worker may finish more steps after its last report. Missing snapshots mean no measurements were reported. Retry stages, directions and short spans never share counters. No profiling data enters the replay log.

## Reading the totals

- `steps` counts completed scoring steps. `held` counts pictures that did not advance the search. Held pictures add no candidates or comparisons.
- `candidates` and `retained` sum state rows before and after pruning. `cameras` sums fitted views. `comparisons` sums candidates times cameras **within each step**. One comparison scores the active slots of one state against one camera.
- `fitMs` includes camera fitting. `prepareMs` covers travel penalties and projected evidence. `expandMs`, `scoreMs` and `pruneMs` cover state expansion, comparisons and retention including history updates.
- `mediaWaitMs` measures elapsed time outside the synchronous picture callbacks up to the latest callback, including demux, decoding and scheduling waits. It cannot isolate codec CPU time. Canvas reads, adaptation and other work outside these phases also contribute to worker wall time.
- `renderMs` is Node rendering time. `inputMs` includes obtaining and encoding those frames. Compare `analysisMs` separately. Worker lifetimes overlap, so summing their durations can exceed total analysis time.

The Node runner also returns the search totals when given `profileSearch: true`. Its already-rendered input has no media wait. The separate detailed Node diagnostic retains its existing per-step samples.

Use generated inputs for shared comparisons. Camera data and all associated measurements stay local.
