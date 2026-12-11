# Print list: one leg

Every file here is one part, already laid flat on its print face. Load it as it is; don't rotate it. Print the quantity shown for one leg. A whole robot needs six times as many.

Exported from `hardware/cad/hexapotamaus.sc` on 2026-11-27 (hip clamp: 2026-11-28).

| File | Qty | Where it goes |
| --- | --- | --- |
| `Hip clamp.3mf` | 1 | U clamp round the MakerBeam: screws to the coxa bracket (Ø2.8 pilots), plus one M3 through its back wall into a T-slot nut |
| `Bracket.3mf` | 3 | Grips the far end of each servo case: coxa, femur and tibia |
| `Arm drive plate.3mf` | 2 | Coxa arm and femur arm: the plate on the servo's spline |
| `Arm passive plate.3mf` | 2 | Coxa arm and femur arm: the plate on the servo's bottom boss. **Out of date:** the CAD now has a 2.6 × 3.0 cable clip slot between hub and arm base, off the centre line, and the P moved to the other side; re-export before printing |
| `Arm base.3mf` | 2 | Coxa arm and femur arm: bolts to the joiner (Ø3.2 holes; the screws thread into the joiner) |
| `Joiner.3mf` | 1 | The 90° turn between the coxa arm and the femur arm; carries two KW12 lever limit switches (re-exported 2026-12-04) |
| `Limit switch holder.3mf` | ? (not in total) | Holds a KW12 lever limit switch (from `limitswitch-holder.sc`) |
| `Tibia arm drive plate.3mf` | 1 | Long arm on the tibia servo's spline (sets the femur length) |
| `Tibia arm passive plate.3mf` | 1 | Long arm on the tibia servo's bottom boss. **Out of date:** the CAD now has a 2.6 × 3.0 slot for the cable clip; re-export before printing |
| `Tibia arm base.3mf` | 1 | Bolts to the femur bracket (Ø2.8 pilots, plus a recess for an optional nut) |
| `Tibia beam.3mf` | 1 | The tibia, from its bracket down to the foot |
| **Total** | **15** | |

**Out of date (2026-12-11):** all four arm plates (`Arm drive plate`, `Arm passive plate`, `Tibia arm drive plate`, `Tibia arm passive plate`) need re-exporting. The hub holes were the wrong way round. The fit that works in practice is now the design: the drive hub has the 5.6 mm bore that grips the 6 mm spline, and a plain outer face. The passive hub has a 6.2 mm socket over the boss, and the pivot screw's head recess (Ø7.6) is in its outer face. Until you reprint, fit the old prints swapped: the plate with the head recess goes on the passive side.

The passive plates have a small **P** engraved on the face that is uppermost on the bed (next to the hub); the drive plates have no mark.

The hip clamp replaces the hip mount, which sat on one T-slot and wobbled. Fit it with the beam against the coxa bracket's end face: two countersunk M3 × 12 from inside the bracket into its lugs, then the T-slot screw from inside the body.

The arm base and the tibia arm base look alike but are not interchangeable: the arm base has clearance holes, and the tibia arm base has pilot holes with nut recesses.

## Foot (v2)

The foot is `hardware/cad/hexapotamaus-footv2.sc`: a slim 12 × 12 housing, a ball-cam plunger and two tactile switches on one screwed bar. It joins the tibia bracket through the foot mount, which also carries two KW12 lever limit switches.

| File | Qty | Where it goes |
| --- | --- | --- |
| `foot/Foot mount.3mf` | 1 | Joins the foot to the tibia bracket (replaces the Tibia beam), with the limit-switch mounts. Two countersunk M3 × 12 from inside the bracket into its Ø2.8 pilots; one M3 across through the socket and housing. Exported 2026-12-04 |
| `foot/Foot housing.3mf` | 1 | Slim v2 housing; lies flat; needs no supports. Exported 2026-12-04 |
| `foot/Switch holder.3mf` | 1 | Bar holding both tactile switches, screwed to the housing. Exported 2026-12-04 |
| `foot/Foot plunger.3mf` | 1 | Square plunger that carries the 6.3 mm ball in its cross hole; lies flat |
| `foot/Plunger cap.3mf` | 1 | Disc on top of the plunger, under the spring |
| `foot/Foot pad.3mf` | 1 | Ø14 × 3 disc on the plunger tip, held by one M3 countersunk screw (M3 × 10). Countersink faces up on the bed |
| `foot/Foot grip.dxf` | 1 | Not printed: laser cut from 3 mm self-adhesive foam (Ø14 circle, mm units) and stuck under the foot pad |

The M3 cross screw through the housing is the spring stop; v2 has no spring cap.

Print the plunger and the housing lying flat on the bed, not upright. The layer lines then run along the direction the plunger slides, so it slides with no noticeable friction.

Material: PLA works for every foot part. The plunger is printed in PETG because it holds the screw thread going into it a little better.

Don't print `Foot housing.3mf`, `Foot plunger.3mf` or `Foot tip.3mf` in this folder (not `foot/`). They are the old KW12 roller-switch foot.

## Cable clip

The removable cable clip (`Cable clip` in `hexapotamaus.sc`) is an open hook, so wires with terminals slide in from the side: pull its free end off the plate. Its fixed leg snaps into a slot in each passive plate: the tibia arm passive plate and both arm passive plates (coxa and femur). **Qty 3 per leg.** It isn't exported yet. Print it lying flat on its outline, preferably in PETG.
