# Print list: one leg

Every file here is one part, already laid flat on its print face. Load it as it is; don't rotate it. Print the quantity shown for one leg. A whole robot needs six times as many.

Exported from `hardware/cad/hexapotamaus.sc` on 2026-11-27 (hip clamp: 2026-11-28).

| File | Qty | Where it goes |
|---|---|---|
| `Hip clamp.3mf` | 1 | U clamp round the MakerBeam: screws to the coxa bracket (Ø2.8 pilots), plus one M3 through its back wall into a T-slot nut |
| `Bracket.3mf` | 3 | Grips the far end of each servo case: coxa, femur and tibia |
| `Arm drive plate.3mf` | 2 | Coxa arm and femur arm: the plate on the servo's spline |
| `Arm passive plate.3mf` | 2 | Coxa arm and femur arm: the plate on the servo's bottom boss |
| `Arm base.3mf` | 2 | Coxa arm and femur arm: bolts to the joiner (Ø3.2 holes; the screws thread into the joiner) |
| `Joiner.3mf` | 1 | The 90° turn between the coxa arm and the femur arm |
| `Tibia arm drive plate.3mf` | 1 | Long arm on the tibia servo's spline (sets the femur length) |
| `Tibia arm passive plate.3mf` | 1 | Long arm on the tibia servo's bottom boss |
| `Tibia arm base.3mf` | 1 | Bolts to the femur bracket (Ø2.8 pilots, plus a recess for an optional nut) |
| `Tibia beam.3mf` | 1 | The tibia, from its bracket down to the foot |
| **Total** | **15** | |

The passive plates have a small **P** engraved on the face that is uppermost on the bed (next to the hub); the drive plates have no mark.

The hip clamp replaces the hip mount, which sat on one T-slot and wobbled. Fit it with the beam against the coxa bracket's end face: two countersunk M3 × 12 from inside the bracket into its lugs, then the T-slot screw from inside the body.

The arm base and the tibia arm base look alike but are not interchangeable: the arm base has clearance holes, and the tibia arm base has pilot holes with nut recesses.

## Foot: not ready yet

The foot is being redesigned in `hardware/cad/hexapotamaus-foot.sc`: a ball-cam plunger, two tactile switches and a screw cap. How it fixes to the tibia beam isn't designed yet. Its parts will be added here once it is.

Don't print `Foot housing.3mf`, `Foot plunger.3mf` or `Foot tip.3mf`. They are the old KW12 roller-switch foot.
