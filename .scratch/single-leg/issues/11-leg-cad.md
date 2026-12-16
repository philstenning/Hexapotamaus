# 11 — Leg CAD in SolidCraft (owner track)

Status: ready-for-human
Type: HITL (owner's CAD work; the SolidCraft MCP can assist)

## Parent

[Single-leg milestone spec](../spec.md)

## What to build

Design the new leg in SolidCraft, following the modelling rules: every part from a fully constrained sketch, sizes as named parameters, extrudes, patterns.

- **Parameters:** `coxa_length` 50, `femur_length` 90, `tibia_length` 135 (straight line, joint to foot tip), `tibia_offset` 0°.
- **Servo reference:** Hiwonder's `LX-16A.STEP`, the only imported part.
- **Sprung plunger foot** (owner's design, `hardware/cad/hexapotamaus-foot.sc`; replaced the KW12 roller-switch foot on 2026-11-22):
  - A square plunger slides about 10 mm against a spring in a tube closed by a screw cap. Its shoulder hits a hard stop, so the load bypasses the switches.
  - A loose 6.3 mm steel ball in a cross hole in the plunger rolls past two 6 × 6 tactile switches.
  - The **foot touch switch** is held pressed while the foot hangs, and lets go after about 1 mm of travel. It defines the foot's position.
  - The **foot loaded switch** presses in the last few millimetres before the hard stop.
  - A replaceable tip screws into the plunger's M3 hole.
- **Limit switches:** a cam on each joint that trips its limit switch a few degrees beyond the allowed range, on the damaging side.
- **Wiring:** a route for the switch wires along the leg.
- **Old parts:** Fusion exports, if any, go in a reference folder only.

## Acceptance criteria

- [ ] SolidCraft sources are in the repo under `hardware/cad/`, with the four leg parameters named as above.
- [ ] Printable STLs are exported next to the sources.
- [ ] The plunger foot is printed and tested by hand: both switches trip reliably, and loading the foot bottoms out the plunger without stressing the switches.
- [ ] Each joint's cam position and limit switch trip angle are recorded, to feed the allowed ranges in the joint calibration.
- [ ] Optional: export the leg as URDF from SolidCraft, for the viewer to use later.

## Blocked by

None. Can start immediately.

## Comments

2026-11-20: Progress, and where to pick up.

Done in `hardware/cad/hexapotamaus.sc` (SolidCraft, connected from WSL with `--connect 127.0.0.1:27878`; Claude can't save to the `\\wsl.localhost` path, so the owner saves with Ctrl+S):

- `Leg` component with the four leg parameters, plus `stance_reach` 80 / `stance_drop` 110, `fit_clearance` 0.2, `grip_interference` 0.2, `m3_pilot_d` 2.8, `servo_screw_hole_d` 2.
- `LX-16A` reference part inside `Leg`: the real case shape (lips, top ridge, horn relief, bottom notch, panel, connector recess, mounting holes on the lips), all `servo_*` parameters. Sources and checks: `docs/hardware/lx-16a-dimensions.md`.
- `Leg skeleton` sketch: coxa, femur and tibia lines and the foot tip in the default stance, fully constrained.
- Old Fusion parts for reference: `hardware/cad/reference/fusion-v1/`.
- Design rules agreed: ADR 0005 (small flat-printed parts bolted together; arm = two side plates + base piece; brackets grip the servo; joiner for the 90° coxa-to-femur turn).

Next:

1. **Owner to answer:** in 2021, which way did the femur and tibia servo bodies point from their shafts (back to the body, out along the leg, up or down)? A STEP of the old leg assembly would settle it. This sets each segment's length budget.
2. Place three `LX-16A` occurrences on the skeleton (coxa shaft vertical; femur and tibia shafts horizontal along Y).
3. Design the side plate, base piece, bracket and joiner as flat sketches + extrudes, sized from the servo parameters.

2026-11-21: Progress, and where to pick up.

Built in `hardware/cad/hexapotamaus.sc` (all parts parametric, sketches at dof 0; see ADR 0005 for the design rules and the 2021 layout):

- Servos placed on the skeleton: coxa (`LX-16A:1`, case into the body), femur (`:2`) and tibia (`:3`), cases along their segments. Placements are fixed numeric transforms, not yet joints.
- `Arm` (drive plate, passive plate, base) on the coxa and femur servos; `Tibia arm` (long plates, `tibia_arm_reach` from `femur_length`, standard base) on the tibia servo.
- `Joiner` (cross shape, 90° turn, thickness from `coxa_length`).
- `Bracket` (one part, three copies) on the far end of each servo. Test print 1 did not fit: the servo has a T-shaped feature on its bottom (panel plus an end tab, one piece). Fixed in the model; owner is reprinting.
- `Hip mount` + `MakerBeam (reference)`: channel over the 10 × 10 beam, one M3 into a T-slot nut.
- `Tibia beam`, `Foot housing`, `Foot plunger`, `Foot tip` (TPU): KW12 roller switch in a pocket in the beam; 1 mm to the click, hard stop at 1.8 mm.
- Screws: arm bases always take the heads (Ø3.2); joiner, bracket end caps and beam take Ø2.8 pilots.

Next:

1. Owner: reprint the bracket and check the fit; measure the servo's bottom panel/tab height (model assumes 1 mm, bracket recess is 1.8).
2. Print and hand-test the foot (beam end, housing, plunger, TPU tip, KW12, spring).
3. Limit switch cams and KW12 mounts on each joint; a KW12 reference body and a wire route.
4. Real revolute joints, then find each joint's range.
5. Export STL/3MF of every part to `hardware/3d-parts/`.

2026-11-22: Bracket screws reversed; mating holes to investigate.

- All printed-part screws are M3 countersunk with 5.6 mm heads (`m3_csk_head_d`), except the passive-side boss screw, the servo screws and the MakerBeam screw.
- The bracket end-cap screws now go in from inside the bracket: Ø3.2 clearance holes (`m3_clear_d`) with a Ø6.0 countersink (`m3_csk_d`) on the inside face, and the end cap is 3.6 mm thick (`bracket_end_t`, was 2.8). Test print pending.
- **To investigate:** the parts these screws go into (hip mount, tibia arm base, tibia beam) still have Ø3.2 clearance holes, not Ø2.8 pilots. The owner screws straight into the printed part and finds it holds: the screw cuts its own thread on the first fitting, and it doesn't work loose or rattle. Decide whether to keep that, or change the mating holes to pilots. The arm base is shared with the joiner joint, where the screws go the other way. ADR 0005 still says the arm bases take the heads.
- The tibia beam's screw holes to the tibia bracket aren't in the model yet.
- Every printable part has a print face, and the 3MFs in `hardware/3d-parts/` export laid flat (`lay_on_print_faces`).

2026-11-27: Foot redesign tested; arm base split in two; fresh exports and a print list.

- **Foot** (`hexapotamaus-foot.sc`, see "What to build"):
  - The first print works after light sanding. The touch switch lets go after about 1 mm.
  - The M16 × 2 screw cap fitted first time. Its male thread is pushed in by `thread_push` 0.2.
  - The loaded switch's pocket and clip are modelled (`switch_spacing`, `switch_window`, `touch_travel`), but the switch isn't fitted yet.
  - Next: compare plunger friction in a new print orientation and in PETG, then design how the foot fixes to the tibia beam. The tibia beam still has the old KW12 pocket.
- **Arm base split** (ADR 0005 updated):
  - The coxa and femur arms keep the `Arm base`, with Ø3.2 holes. Screws thread into the joiner's Ø2.8 pilots.
  - The new `Tibia arm base` component has Ø2.8 pilots and 0.2 mm nut recesses for the femur bracket joint.
- **Exports:**
  - Every leg part was re-exported to `hardware/3d-parts/`. The print faces had been lost and are set again.
  - `hardware/3d-parts/print-list.md` lists the files and quantities for one leg.
  - The old foot 3MFs are marked "don't print".

2026-12-04 to 12-11: foot v2, limit switches, cable clips, hub holes swapped.

- **Foot v2** (`hexapotamaus-footv2.sc`, linked into `hexapotamaus.sc`): a slim 12 × 12 housing with no ears. Both tactile switches sit on one screwed bar (`Switch holder`). The spring cap is gone: the M3 cross screw is the spring stop.
- **Limit switches:** KW12 lever switches linked from `limit-switch.sc`. Two sit in the Joiner and two in the Foot mount, in a holder (`Body21`, from `limitswitch-holder.sc`). They aren't in the protocol yet (only the two foot switch bits are), and issue 17 needs them.
- **Cable clips:** an open hook with a split snap peg, one in a slot on each passive plate (coxa, femur, tibia). Three per leg, PETG preferred.
- **Hub holes swapped** to the fit that works by hand: the drive plate takes a 5.6 mm bore on the 6 mm spline; the passive plate takes a 6.2 mm socket on the boss, with the pivot screw head recess.
- The CAD is now edited from `F:\making\SolidCraft-Agent\hexapotamaus\cad\` and copied back with `hardware/cad/sync-cad.sh` (SolidCraft 0.61.0 blocks agent access on `\\wsl.localhost`).
- Exports and `hardware/3d-parts/print-list.md` are up to date, except the limit switch holder's quantity.

Still to do: real revolute joints and each joint's range (the limit switch positions follow from these).
