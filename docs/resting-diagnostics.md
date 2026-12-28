# Why a resting picture was accepted or rejected

The decoder needs one reliable camera pose at the resting end it starts from. `restingCamera` takes an optional fourth argument, a plain object to write the explanation into:

```js
const note = { atMs: pts, backward: true }
const camera = restingCamera(picture, state, colors, note)
// note: { atMs, backward, tried: [{ path: 'grids', reason: 'unclear' }, { path: 'shaded', reason: 'fit' }], reason: 'fit' }
```

The caller supplies the time and direction. Use a new note for each picture. Without a note nothing is recorded. With one, the checks, thresholds and returned camera are the same. A note holds names only, never pixels, cameras, colors or stickers. `acquire` accepts a note as its fifth argument and fills in `tried` alone.

The app does not collect notes. Nothing reaches the log, the timer or the statistics.

## Paths

`tried` lists the checks that had something to judge, in order: `grids` (two fitted sides), `silhouette` (a colored outline, live tracking only), `one-grid` (one fitted side and its neighbor) and `shaded` (the looser check of two fitted sides). A later `fit` wins over any earlier failure.

## Reasons

| Reason | Meaning | Kind |
| --- | --- | --- |
| `fit` | The cube was located. | success |
| `no-grid` | No sticker grid was detected. | missing measurement |
| `no-center` | A grid center was unread, or fewer than two centers were confirmed. | missing measurement |
| `few-stickers` | Too few stickers were read. | missing measurement |
| `weak-side` | The neighboring side lacks a confirmed center, enough stickers or visible sticker detail. | missing measurement |
| `bad-geometry` | The grids or outline do not fit one cube closely enough. | unsuitable geometry |
| `conflict` | At least one sticker was read clearly and disagrees with the given state. | contradiction |
| `ambiguous` | Another quarter turn of the same grid explains the picture about as well. | undecided |
| `unclear` | Too many pixels disagree, but no single sticker is contradicted. | unknown |

When every path fails, `reason` is `conflict` if any path found one. Otherwise it is the reason of the last path, so read `tried` for the first check that failed. A `conflict` cannot tell a wrong scan from a covering object whose color matches the palette.

The resting check has no time limit, so no reason stands for one. If a search ends before a picture is read, that picture has no note. Notes without a `fit` mean pictures were read and rejected.
