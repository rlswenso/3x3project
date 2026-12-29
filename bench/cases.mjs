// Index is the Slurm task ID. Fixed scripts stay on the observer side.
const scripts = {
  visible: "R U F' D2",
  inverse: "R U ( B B' ) F' D2",
  single: "R U ( B ) F' D2",
  empty: "R U ( ) F' D2",
  slice: "R U M2 U M' F'",
  mixed: "L' U2 r U R' U' r' F R F'",
}

export const cases = [801, 802, 803, 804].flatMap((seed) =>
  Object.entries(scripts).map(([kind, moves]) => ({
    kind,
    seed,
    moves,
    width: 480,
    height: 270,
    fps: 45,
    samples: 2,
  })),
)

export const settings = { states: 700, width: 60, cameras: 32 }

// A stickerless cube whose pieces touch, as seen from close by. The look is
// matched to what the decoder measures on one public clip of such a cube, not
// to any score. See the README for both sets of numbers.
const weakLook = {
  seams: {
    width: 0.014,
    shade: 0.9,
    hole: 0.1,
    dark: [60, 50, 48],
    ambient: 0.85,
    palette: [
      [230, 224, 226],
      [232, 62, 72],
      [18, 200, 114],
      [216, 220, 60],
      [250, 112, 52],
      [34, 122, 212],
    ],
  },
  stickerless: true,
  noise: 1.5,
  width: 640,
  height: 480,
  scale: 66,
  fps: 30,
  samples: 2,
  // Quick turns with a pause before each, about 1.5 turns a second.
  speed: 1,
  restMs: 420,
}
const weakTen = { ...weakLook, kind: 'weak', seed: 831, moves: "R U F' D' L U2 R F' D R2" }
const weakForty = { ...weakLook, kind: 'weak', seed: 841, turns: 40, maxFrames: 1200, minutes: 60 }

// Named cases, apart from the numbered pilot. Each patch case differs from its
// partner only by the fingers that lie over a few stickers for a moment.
export const weakCases = {
  'weak-10': weakTen,
  'weak-10-patch': {
    ...weakTen,
    patches: [
      { step: 1, during: 'rest', ms: 100, side: 'front' },
      { step: 3, during: 'rest', ms: 400, side: 'top' },
      { step: 5, during: 'turn', ms: 300, side: 'front' },
      { step: 8, during: 'turn', ms: 600, side: 'top' },
    ],
  },
  'weak-40': weakForty,
  'weak-40-patch': {
    ...weakForty,
    patches: [
      { step: 4, during: 'rest', ms: 300, side: 'top' },
      { step: 10, during: 'turn', ms: 200, side: 'front' },
      { step: 16, during: 'rest', ms: 400, side: 'front' },
      { step: 22, during: 'turn', ms: 600, side: 'top' },
      { step: 28, during: 'rest', ms: 100, side: 'top' },
      { step: 34, during: 'turn', ms: 400, side: 'front' },
    ],
  },
}
