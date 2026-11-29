# Print list: one leg

Every file here is one part, already laid flat on its print face. Load it as it is; don't rotate it. Print the quantity shown for one leg. A whole robot needs six times as many.

Exported from `hardware/cad/hexapotamaus.sc` on 2026-11-27 (hip clamp: 2026-11-28).

| File | Qty | Where it goes |
| --- | --- | --- |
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

## Foot: test prints

The foot is being redesigned in `hardware/cad/hexapotamaus-foot.sc`: a ball-cam plunger and two tactile switches. How it fixes to the tibia beam isn't designed yet. The parts in `foot/` (exported 2026-11-28) are for bench testing it on its own:

| File | Qty | Where it goes |
| --- | --- | --- |
| `foot/Foot mount.3mf` | 1 | Joins the foot to the tibia bracket (replaces the Tibia beam). Two countersunk M3 × 12 from inside the bracket into its Ø2.8 pilots. The square socket goes over the housing's spring tube, held by one countersunk M3 × 20 across through the socket and housing. Prints bracket face down, socket up. From `hexapotamaus.sc` |
| `foot/Foot housing.3mf` | 1 | Body of the foot; lies flat with the switch side down; needs no supports |
| `foot/Foot plunger.3mf` | 1 | Square plunger that carries the 6.3 mm ball in its cross hole; lies flat |
| `foot/Plunger cap.3mf` | 1 | Disc on top of the plunger, under the spring |
| `foot/Foot pad.3mf` | 1 | Prototype foot: a Ø14 × 3 disc on the plunger tip, held by one M3 countersunk screw (M3 × 10) into the plunger's centre hole. The foot grip sticks under it, over the screw head. Countersink faces up on the bed |
| `foot/Foot grip.dxf` | 1 | Not printed: laser cut from 3 mm self-adhesive foam (Ø14 circle, mm units) and stuck under the foot pad |
| `foot/Switch clip.3mf` | 2 | Holds a 6 × 6 tactile switch in its pocket |
| `foot/Spring cap.3mf` | 1 | Test cap over the top of the spring tube, held by one M3 screw across through the cap and housing. The spring must stop below that screw. Probably not needed in the final design, where the screw alone can be the spring stop |

Print the plunger and the housing lying flat on the bed, not upright. The layer lines then run along the direction the plunger slides, so it slides in and out with no noticeable friction. Printed upright, the layer edges catch. The spring cap fits better this way too.

Material (tested 2026-11-28): PLA works as well as PETG for every foot part, and it gave the best prototype so far. The one exception is the plunger, which is still printed in PETG because it holds the screw thread going into it a little better. Threading into a PLA plunger needs looking at.

Don't print `Foot housing.3mf`, `Foot plunger.3mf` or `Foot tip.3mf` in this folder. They are the old KW12 roller-switch foot.
