# 06 — Leg controller behaviour in the simulated leg

Status: ready-for-agent
Type: AFK

## Parent

[Single-leg milestone spec](../spec.md)

## What to build

Give the simulated leg the full leg controller behaviour, and extend the protocol and conformance suite to match.

- **States:** Uncalibrated, Ready/following, Hold, Fault.
- **Read before move (ADR 0007):** at start-up the leg reports its actual joint angles, and becoming Ready causes no motion: each joint's first target is where it is.
- **The brain starts from the reported angles (ADR 0007):** the brain waits for a leg's status, takes its reported angles as the first setpoint, and ramps to the wanted pose at a slow, named start-up speed. It never streams a fixed pose to a leg it hasn't heard from. Today's CLI does stream from the first tick, so change it here.
- **Calibration:** the leg refuses to move until it receives its joint calibration upload (offset, direction, scale, allowed range, servo ID per joint).
- **Joint ranges:** the leg enforces each joint's allowed range itself.
- **Hold:** after about 100 ms without setpoints the leg holds, and it continues only on an explicit resume.
- **Faults and emergency stop:** emergency stop is the lowest CAN ID and faults the leg. Simulated faults (limit switch trip, over-temperature, stall) can be triggered from tests.
- **Leg identity:** the leg reports its chip ID on connect. Its leg position is set by command and kept.
- **The brain's leg session:** on connect, the brain looks up the joint calibration by chip ID (from a JSON file), uploads it, and flags a mismatch.

## Acceptance criteria

- [ ] The protocol spec defines frames for calibration upload, resume, emergency stop, fault reporting, chip ID and setting the leg position.
- [ ] The conformance suite covers each of these, and passes against the simulated leg:
  - no motion before calibration
  - no motion on becoming Ready: the reported angles don't change until setpoints arrive
  - out-of-range setpoints refused or clamped and reported (chosen behaviour documented)
  - hold after silence
  - no motion after silence until resume
  - emergency stop faults the leg
  - each fault type turns torque off and is reported
- [ ] The brain's first setpoints to a leg are that leg's reported angles, followed by a slow ramp. A test shows a leg starting far from the wanted pose moving at the start-up speed, never jumping.
- [ ] The brain uploads calibration on connect and reports a chip ID with no calibration file.
- [ ] The viewer shows the state and faults.

## Blocked by

- [02](02-protocol-tracer.md)
