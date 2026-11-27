# 05 — IK: foot targets, reachability, commanded vs actual

Status: done
Type: AFK

## Parent

[Single-leg milestone spec](../spec.md)

## What to build

Add inverse kinematics to the `kinematics` package, and let the brain accept foot position targets. The brain converts each target to joint angles, rejecting unreachable targets with an explicit error and never substituting a "safe" angle. The viewer shows the commanded foot position against the actual one, from the reported joint angles through forward kinematics. It also lets you set a foot target.

## Acceptance criteria

- [x] Property-based tests: across the workspace, IK followed by forward kinematics returns to the original point within 0.01 mm.
- [x] Unreachable targets (too far, too close, outside joint ranges) return an explicit error, and the brain sends nothing.
- [x] The tibia offset angle is handled and tested with a non-zero value.
- [x] Angles stay full-precision until encoding; no truncation to whole degrees.
- [x] In the viewer, a foot target moves the simulated leg there, and commanded and actual markers coincide on the error-free simulated leg.

## Blocked by

- [04](04-viewer-tracer.md)

## Comments

2026-11-27: Done, on `main`. Notes for later slices:

- `inverseKinematics(geometry, ranges, target)` in `packages/kinematics` returns `{ ok: true, angles }` or `{ ok: false, reason, joint?, message }` with reasons `tooFar`, `tooClose`, `onCoxaAxis`, `outsideJointRange`, `notFinite`. See [docs/kinematics.md](../../../docs/kinematics.md).
- Joint ranges are configuration in `config/joint-ranges.json` (first guesses: coxa ±60°, femur −60°…90°, tibia 0°…150°). The leg controller's joint calibration will also hold allowed ranges (slice 06/13); keep the two the same, or make one the source of the other.
- The brain's `createFootTargets` turns foot targets into setpoints and throws `UnreachableTargetError`, changing nothing, for unreachable ones. `pnpm brain --foot=x,y,z` starts with a target; an unreachable one exits before sending anything.
- The viewer feed is now two-way: `legSetpoint` (commanded angles), `footTarget`, `footTargetRejected`, and the viewer's `setFootTarget` request ([docs/viewer.md](../../../docs/viewer.md)). The viewer draws the commanded foot as a yellow wireframe ball.
- URDF export from SolidCraft (spec "Further notes") wasn't explored.
