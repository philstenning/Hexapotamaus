# Leg segments are small printed parts bolted together

Each leg segment is built from small printed parts screwed together, not printed as one piece. This follows the 2021 build:

- an **arm** fits over a servo's output: its built-in horn clamps the spline at one side, and it turns on the passive boss at the other. It is itself three parts: two flat side plates (one on the spline, one on the boss) and a small base piece bolted between them;
- a **bracket** is a sleeve that grips a servo's case at its far end;
- the arm and the bracket are bolted together with M3 screws into Ø2.8 pilot holes, which the screw threads itself (normal slicer wall settings were enough). No inserts or nuts. Where two joint axes are at 90° (coxa to femur), a joiner sits between the arm and the bracket;
- brackets fix to the servo with the factory self-tapping screws through Ø2 holes in all four corners.

The 2021 layout, from the body outwards: `[body]-[ __o]--[o__]--[o__]>` (`o` is a servo's shaft). The coxa servo's case sits in the body with its shaft outboard; the femur and tibia servos have their shafts inboard and their cases pointing out along their own segment. So:

- **coxa** = arm on the coxa servo + joiner (90° turn) + arm on the femur servo. No servo case in it, so it is light and short;
- **femur** = femur servo case + bracket on its far end + link + arm on the tibia servo;
- **tibia** = tibia servo case + bracket on its far end + the tibia beam to the foot (now a short foot mount to the foot housing; see Consequences).

Photos of a 2021 leg laid flat: `images/PXL_20261121_160544336.jpg`, `PXL_20261121_160552934.jpg`, `PXL_20261121_160601335.jpg`. They also show:

- the coxa servo is held by a bracket on its far end, and that bracket mounts the leg to the body, a frame of 10 × 10 mm MakerBeam profile (`images/PXL_20261121_170135529.jpg`, `PXL_20261121_170338000.jpg`). The version that worked best (`images/PXL_20261121_170722932.jpg`): the end cap carries a block with a 10 mm channel that sits over the beam, and one M3 machine screw through its middle into a nut in the beam's T-slot clamps it tight. The leg can be slid along the beam before tightening;
- the femur bracket bolts straight to the base of the tibia arm (two screws), with no joiner, because those two axes are parallel;
- the tibia beam has its bracket sleeve printed into it, with lightening holes and a rubber tip at the foot.

We chose this because the parts are awkward to print in one piece. Every part is designed to **print flat**:

- the load runs along the layers, so parts don't snap across the grain (a one-piece U arm breaks across the layers whichever way it is printed);
- holes and hubs lie flat on the bed, so they print round (vertical circles come out squashed);
- few or no supports, so a part prints in about 5 minutes.

Small parts can each be printed in their strongest orientation. A broken or stripped part is a short reprint, not a long print of the whole segment. Fits can be tuned (`fit_clearance`, `grip_interference`) by reprinting one small part.

Once the design has settled, with the limit switches in place to prevent breakages, a final build may merge parts or use a stronger plastic.

## Consequences

- **Parts are interchangeable where possible.** The same side plate, base piece or joiner serves several joints, so one spare covers many breakages.
- **Every part has a flat print orientation**, chosen when it is designed: no part needs a vertical circle or a load across its layers.
- **Every arm and bracket has a bolted interface** that has to stay the same across reprints and versions. The CAD defines it once, as parameters, and both parts use it.
- **Screw holes are pilot holes sized for screws to self-tap into PLA.** Re-threading a hole means reprinting that part.
- **The arm's base piece comes in two kinds** (changed 2026-11-27; the two holes stay 26 mm apart in both):
  - The **arm base** (coxa and femur arms) bolts to the joiner. Its holes are M3 clearance. M3 button-head screws (10–12 mm) go from inside the arm, before the servo and side plates are fitted, into Ø2.8 pilots in the joiner. Heat inserts in the joiner are the fallback if those threads wear.
  - The **tibia arm base** bolts to the femur bracket. Its holes are Ø2.8 pilots. Countersunk screws go from inside the bracket and thread into the base. A 0.2 mm hex recess on its inside face (`m3_nut_af` 5.4) takes an optional M3 nut, which stops the screw working loose.
  - The **hip mount** (2026-11-28) also has Ø2.8 pilots: the coxa bracket's countersunk screws go from inside the bracket and thread into it.
  - The hip mount became the **hip clamp** (2026-11-28). The first hip mount held the beam by one T-slot, with 5 mm rails over it, and it wobbled. One screw rocking on the aluminium slot lips would wear them out in the end. The clamp is the 2021 U again (`images/PXL_20261128_160844152.jpg`):
    - the beam sits straight on the coxa bracket's end face (`hip_beam_gap` 0);
    - the U closes round the other three sides, so the beam is boxed in on all four;
    - the bracket screws thread into Ø2.8 pilots in its two lugs;
    - one M3 screw through its back wall into a T-slot nut is tightened from inside the body, which lets the leg slide along the beam before tightening;
    - `hip_channel_clearance` sets the gap above and below the beam, so the fit can be tightened by reprinting the clamp alone.
    - At 0.2 the printed clamp rocked on the beam, so `hip_channel_clearance` is now 0: line-to-line, a tight push fit (2026-11-29).
  - The **foot mount** (2026-11-29) replaces the tibia beam for the ball-cam foot (`hardware/cad/hexapotamaus-foot.sc`):
    - its top is a flange on the tibia bracket's end face, with Ø2.8 pilots for the bracket's countersunk screws, as on the hip clamp;
    - its bottom is a square socket over the foot housing's spring tube, with no clearance (`foot_socket_clear` 0);
    - one M3 screw goes right across through the socket and the housing. It is a pin, not a clamp, so its hole is a pilot all the way through. It also stops the spring;
    - `tibia_length` is unchanged, and `foot_tube_to_tip` (tube top to the foot tip when the touch switch lets go) sets where the socket sits.
  - So in every joint exactly one part has the pilot holes. Two pilots in a row would stop the screw pulling the parts together.
- **The femur's length is set by a long tibia arm** (`tibia_arm_reach`, derived from `femur_length`), whose base bolts straight to the femur bracket, instead of a separate link. Its base piece is the tibia arm base (see above); its two side plates are longer.
- **Segment lengths come from the arm and bracket together.** Changing `femur_length` changes the arm, the bracket or a spacer between them, not one big part.
- **Screw heads sit below the surface.** Countersinks are `m3_csk_d` = head + 2 × `fit_clearance` + 2 × `m3_csk_sink`, with `m3_csk_sink` 0.3, because the first prints left the heads proud. The factory servo screws sit in Ø3.6 counterbores in the bracket walls, leaving `servo_screw_floor` 1.0 mm under the head (as the 2021 bracket did), so they reach further into the servo.
