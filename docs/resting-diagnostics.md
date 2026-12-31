# Why a resting picture was accepted or rejected

The decoder needs one reliable camera pose at the resting end it starts from. `restingCamera` takes an optional fourth argument, a plain object to write the explanation into:

```js
const note = { atMs: pts, backward: true }
const camera = restingCamera(picture, state, colors, note)
// note: { atMs, backward, tried: [{ path: 'grids', reason: 'unclear' }, { path: 'shaded', reason: 'fit' }], reason: 'fit' }
```

The caller supplies the time and direction. Pass a plain, extensible object and use a new one for each picture. Anything that cannot be written to, such as a frozen object, `true`, a string or an object whose `tried` or `reason` is read-only or computed, is ignored. Without a note nothing is recorded. With one, the checks, thresholds and returned camera are the same. A note holds names only, never pixels, cameras, colors or stickers. `acquire` accepts a note as its fifth argument and fills in `tried` alone.

The app does not collect notes. Nothing reaches the log, the timer or the statistics.

## Paths

`tried` lists the checks that had something to judge, in order: `grids` (two fitted sides), `silhouette` (a colored outline, live tracking only), `one-grid` (one fitted side and its neighbor) and `shaded` (the looser check of two fitted sides). A later `fit` wins over any earlier failure.

## Reasons

| Reason | Meaning | Kind |
| --- | --- | --- |
| `fit` | The cube was located. | success |
| `no-grid` | No sticker grid was detected. | missing measurement |
| `no-center` | A grid center was unread, or fewer than two centers were confirmed. For `one-grid`, the grid's own center was not confirmed. | missing measurement |
| `few-stickers` | Too few stickers were read. | missing measurement |
| `weak-side` | The neighboring side lacks a confirmed center, enough stickers or visible sticker detail. | missing measurement |
| `bad-geometry` | The grids or outline do not fit one cube closely enough. | unsuitable geometry |
| `conflict` | At least one sticker was read clearly where the pose puts it and disagrees with the given state. The pose itself may be wrong, see below. | contradiction |
| `ambiguous` | Another quarter turn of the same grid explains the picture about as well. | undecided |
| `unclear` | Too many pixels disagree, but no single sticker is contradicted. | unknown |

When every path fails, `reason` is `bad-geometry` if any path measured it, otherwise `conflict` if any path found one, otherwise the reason of the last path. Read `tried` for the first check that failed.

A `conflict` does not prove a wrong scan. It can also mean a covering object whose color matches the palette, or a badly fitted pose that looks for stickers in the wrong place. Two grids measure their fit, so a conflict on a pose with an error of 0.06 or more is reported as `bad-geometry` instead, even if the state is wrong as well. The error alone does not reject a pose in the `grids` check: an accepted one says `fit`, and one that fails without a conflict keeps its own reason, such as `unclear`. One grid cannot tell: its own nine stickers can fit while the neighboring side is misplaced. On generated clips with the right state, `one-grid` conflicts were usually this misfit. Compare with a nearby picture that has a `fit` before blaming the scan.

## Limits

Two labels can be misleading. Both were seen only with measurements altered by hand:

- A wrong state can be labeled `bad-geometry` on a pose the decoder would accept with the right state, because `grids` accepts errors of 0.06 or more. This took grids shifted by hand. With unshifted grids on generated pictures, covered ones included, it happened in none of 5,094 checks of a wrong state on an accepted pose.
- A loosely fitted outline can turn the overall `reason` into `bad-geometry` although another path found a conflict on a well fitted pose, because `bad-geometry` comes first. This took a hand-made outline. The decoder's own call passes no outline.

In both cases `tried` still lists every path. The labels never change the returned camera.

The resting check has no time limit, so no reason stands for one. If a search ends before a picture is read, that picture has no note. Notes without a `fit` mean pictures were read and rejected.
