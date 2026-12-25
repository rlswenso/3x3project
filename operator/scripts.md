# Observer’s scripts

Keep this sheet out of the camera view. Begin every row with a fresh camera scan of an independently checked solved cube. Rotate the whole cube to show all six faces in any order, keeping the layers fixed. Inspect the model, then start with white U on top, green F toward the camera and red R on camera-right. Keep the moving strip visible as the cube moves and tilts. Label manual starts separately.

Shield tracker decisions and the log from the solver and execution judge. **Call the view column only.** After the regrip, continue naming positions from the camera’s unmirrored viewpoint. A prime reverses a quarter turn. A 2 is one half turn. Lowercase x, y and z rotate the entire cube like R, U and F. See [the protocol](README.md) before starting.

Compare the event log with the center column only **after** marking execution and any deviations. Its uppercase letters follow the original centers. The lowercase token marks where the pose change belongs. The last column shows the original centers now occupying camera up, front and right, in that order.

## About one turn per second

| Trial | Call in view positions | Score in center names | End U F R |
|---|---|---|---|
| A01 | `B L2 z B' F' D' F' R` | `B L2 z B' F' R' F' U` | `LFU` |
| A02 | `L2 D' R2 F2 z' R2 B R` | `L2 D' R2 F2 z' D2 B D` | `RFD` |
| A03 | `D2 R B' x U' B2 D U` | `D2 R B' x F' U2 B F` | `FDR` |
| A04 | `D2 L U' L F2 y2 F2 U2` | `D2 L U' L F2 y2 B2 U2` | `UBL` |
| A05 | `B2 F L F2 y F2 B2 L'` | `B2 F L F2 y R2 L2 F'` | `URB` |
| A06 | `U2 L U' F' z2 L' U L` | `U2 L U' F' z2 R' D R` | `DFL` |
| A07 | `R B' R' x' F2 D2 B' D'` | `R B' R' x' U2 F2 D' F'` | `BUR` |
| A08 | `D' B x R' U2 L2 R F'` | `D' B x R' F2 L2 R D'` | `FDR` |
| A09 | `L2 B' L2 U R x2 U' D` | `L2 B' L2 U R x2 D' U` | `DBR` |
| A10 | `R2 F U' y' D2 B R D'` | `R2 F U' y' D2 R F D'` | `ULF` |

## About two turns per second

| Trial | Call in view positions | Score in center names | End U F R |
|---|---|---|---|
| B01 | `F L2 D L R' z L2 F` | `F L2 D L R' z D2 F` | `LFU` |
| B02 | `U D' R2 x' F' B' R2 B2` | `U D' R2 x' U' D' R2 D2` | `BUR` |
| B03 | `U' D2 B R' x2 D' B2 U2` | `U' D2 B R' x2 U' F2 D2` | `DBR` |
| B04 | `R D F' y B U2 L F2` | `R D F' y L U2 F R2` | `URB` |
| B05 | `F' D L2 D' z' F D2 R2` | `F' D L2 D' z' F L2 D2` | `RFD` |
| B06 | `B U y2 R' B' L U2 F` | `B U y2 L' F' R U2 B` | `UBL` |
| B07 | `D2 L2 y' L U B2 U F` | `D2 L2 y' B U R2 U L` | `ULF` |
| B08 | `R2 U2 R' B' R' x L' D` | `R2 U2 R' B' R' x L' B` | `FDR` |
| B09 | `U' B2 U B2 y' D' B' U'` | `U' B2 U B2 y' D' R' U'` | `ULF` |
| B10 | `R2 D F' z2 L' F L' F2` | `R2 D F' z2 R' F R' F2` | `DFL` |

## Natural speed

| Trial | Call in view positions | Score in center names | End U F R |
|---|---|---|---|
| C01 | `L' R2 U L' x U D R2` | `L' R2 U L' x F B R2` | `FDR` |
| C02 | `L2 B' F2 D2 F' z' L' R'` | `L2 B' F2 D2 F' z' U' D'` | `RFD` |
| C03 | `B2 R2 L2 x2 D R' F' R'` | `B2 R2 L2 x2 U R' B' R'` | `DBR` |
| C04 | `D' F' D U2 y' R D' L'` | `D' F' D U2 y' F D' B'` | `ULF` |
| C05 | `R D2 z2 L2 U L U2 R` | `R D2 z2 R2 D R D2 L` | `DFL` |
| C06 | `U2 F D B2 L x' U2 B2` | `U2 F D B2 L x' B2 D2` | `BUR` |
| C07 | `F2 D F z B' U' F B2` | `F2 D F z B' L' F B2` | `LFU` |
| C08 | `D' U' B' z2 F U B2 L2` | `D' U' B' z2 F D B2 R2` | `DFL` |
| C09 | `L R' y R' F2 L B R'` | `L R' y B' R2 F L B'` | `URB` |
| C10 | `B' F2 D' U' y2 B2 U D` | `B' F2 D' U' y2 F2 U D` | `UBL` |
