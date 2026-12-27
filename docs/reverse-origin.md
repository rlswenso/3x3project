# Evidence at the end of a reverse search

[CUBE-4 · CT03](https://linear.app/cube-tracker/issue/CUBE-4/ct03-separate-the-backward-search-assumption-from-observed-end) · 26 December 2026 · [Earlier join diagnostics](chrome-joins.md)

## Reading the result

The coordinator and generated Chrome harness report two fields in `decoder.endEvidence` and `endEvidence` respectively. Direction summaries retain each full reverse attempt's own result. A span search starts from an interior checkpoint and has no end observation.

| Field | Values | Interpretation |
| --- | --- | --- |
| `origin` | `assumed-solved`, `forward`, `unknown` | The search started from the default solved state, a completed forward reading, or an unrecorded source. |
| `view` | `matched`, `conflict`, `not-located`, `unknown` | The visible stickers agreed, at least one contradicted the hypothesis, the worker failed to find a resting view, or there was too little information. |

The reverse reader fits a resting camera after the timed finish. It projects that pose onto a separate timed frame no more than 80 ms earlier. The check requires two centers and 13 readable stickers. A duplicate timestamp, stale pose or unreadable view yields unknown. A conflict persists across attempts with the same origin. A forward retry starts its own evidence record. The compatibility reader treats an old `solved` flag alone as unknown for both fields.

A visible match says nothing about stickers out of sight. The legacy `solved` flag still describes the search state. The last log event carries path verification. This change only reports evidence and leaves events and timing alone.

## Generated comparison

Isolated Node 26.3.1 and headless Chrome 159 on macOS, seed 801, 480×270 VP8, two exposure samples. Each run below started with the solved hypothesis and reported a visible match. Analysis excludes generation and encoding.

| Argument | Analysis | Verified | Outcome |
| --- | ---: | --- | --- |
| `visible-30` | 10.16 s | Yes | U2 R2, no gap |
| `covered-30` | 80.18 s | No | U2 R2, open gap |
| `visible-60` | 18.55 s | Yes | U2 R2, no gap |
| `covered-60` | 164.95 s | No | U2 R2, open gap |
| `1` | 30.96 s | No | Four visible moves, hidden inverse pair withheld, correct recovery at 2416 ms |

The four matched controls retained the same scores and all 18 validated events from CUBE-3, including 3267 ms elapsed in each. A temporary local comparison exposed only generated events. The inverse control retained one suggestion. Its visible match did not reveal the two hidden moves.

## Reproduce

Run each command separately. The decoder tests include a generated held-out view, an incompatible U turn, an opaque frame, missing evidence and an injected unsolved forward retry after a failed reverse location.

```sh
node --test --test-concurrency=1 tests/decoder.test.js tests/recovery.test.js
node bench/chrome.mjs visible-30
node bench/chrome.mjs covered-30
node bench/chrome.mjs visible-60
node bench/chrome.mjs covered-60
node bench/chrome.mjs 1
```

These observations apply to the CUBE-4 snapshot. They measure generated controls only.

## Scope and rollback

Requires CUBE-3. Review the reverse video reader, readings, coordinator, generated Chrome page and decoder tests together. Restore the earlier reporting and remove the held-out check together if needed. Compare the same four generated event arrays and clocks. Retain the CUBE-3 join diagnostics.
