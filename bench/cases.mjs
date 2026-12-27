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
