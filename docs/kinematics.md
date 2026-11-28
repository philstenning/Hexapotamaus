# Leg kinematics conventions

The `kinematics` package (`packages/kinematics`) is the one implementation of the leg's geometry. Today the brain and the viewer use it; the simulated leg's rig and the calibration fit will use it too. This page defines the frame and the joint angle convention it uses. The [CAN protocol](protocol.md) carries joint angles in this convention.

## Leg geometry

The geometry is configuration, not code. The nominal values for the new leg are in [config/leg-geometry.json](../config/leg-geometry.json) and match the named parameters in the SolidCraft leg model:

| Field | Value | Meaning |
|---|---|---|
| `coxa` | 50 mm | Coxa joint axis to femur joint axis |
| `femur` | 90 mm | Femur joint axis to tibia joint axis |
| `tibia` | 135 mm | Tibia joint axis to the foot tip, in a straight line |
| `tibiaOffset` | 0° | How far the straight tibia-joint-to-foot line sits below the tibia's zero line. 0 for a straight tibia |

The foot tip is where the foot is at the moment the foot touch switch trips (lets go).

## The leg frame

Each leg has its own right-handed frame, in millimetres:

- **Origin:** on the coxa joint axis, at the height of the femur joint axis.
- **z:** up.
- **x:** out along the coxa when the coxa joint is at 0°.
- **y:** completes the frame, so +y is 90° anticlockwise from +x seen from above.

## Joint angles

Degrees, with every joint at 0° laying the leg straight out along +x:

| Joint | 0° | Positive |
|---|---|---|
| Coxa | Coxa along +x | Turns the leg anticlockwise seen from above |
| Femur | Femur horizontal | Raises the femur (its angle above horizontal) |
| Tibia | Tibia straight on from the femur | Bends the foot down |

The tibia offset adds to the tibia angle: the foot's direction is the femur's angle minus (tibia angle + tibia offset) below horizontal.

For example, the spec's default stance (the foot about 80 mm out from the femur joint and 110 mm below it) is about coxa 0°, femur 16°, tibia 109°.

## Joint ranges

Each joint's allowed range of joint angles is configuration too, in [config/joint-ranges.json](../config/joint-ranges.json). Inverse kinematics only returns angles inside these ranges:

| Joint | Range | Why |
|---|---|---|
| Coxa | −60° to 60° | Keeps clear of the neighbouring legs |
| Femur | −60° to 90° | From well below horizontal to straight up |
| Tibia | 0° to 150° | From straight on to folded; never bent the wrong way |

These are first guesses. The printed parts and the limit switch cams will set the real ones. The leg controller will also hold each joint's allowed range in its joint calibration and enforce it itself; this file is the brain's copy, so the brain never asks for an angle the leg would refuse. Keep the two the same.

## Forward kinematics

`forwardKinematics(geometry, angles)` returns where the coxa, femur and tibia joints and the foot are in the leg frame. It is a pure function.

## Inverse kinematics

`inverseKinematics(geometry, ranges, target)` returns the joint angles that put the foot at `target`, or an explicit error. It never substitutes a nearby or "safe" angle. It is a pure function.

- **Solutions.** Most points have up to four: the coxa pointing at the target or away from it, each with the knee bent down or up. It prefers the coxa pointing at the target with the knee bent down, and returns the first solution inside the joint ranges.
- **Errors.** `tooFar` (beyond the straightened leg), `tooClose` (inside the folded leg), `onCoxaAxis` (every coxa angle would do), `outsideJointRange` (reachable only with a joint out of range; it names the joint) and `notFinite`. When no solution works, the error describes the preferred one's problem. A target inside the tibia's fold limit but outside the fully folded leg (45–73 mm from the femur joint for the new leg) comes back as `outsideJointRange` on the tibia, not `tooClose`.
- **Precision.** The angles are full floating-point precision. They are rounded to the protocol's 0.01° only when a setpoint frame is encoded.
- **Tibia offset.** It is subtracted from the knee bend, so a bent tibia needs no special handling elsewhere.

Property-based tests (fast-check) check that inverse then forward kinematics returns to the original point within 0.01 mm across the workspace, with a zero and a non-zero tibia offset.
