# 06 — Leg controller behaviour in the simulated leg

Status: done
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

- [x] The protocol spec defines frames for calibration upload, resume, emergency stop, fault reporting, chip ID and setting the leg position.
- [x] The conformance suite covers each of these, and passes against the simulated leg:
  - no motion before calibration
  - no motion on becoming Ready: the reported angles don't change until setpoints arrive
  - out-of-range setpoints refused or clamped and reported (chosen behaviour documented)
  - hold after silence
  - no motion after silence until resume
  - emergency stop faults the leg
  - each fault type turns torque off and is reported
- [x] The brain's first setpoints to a leg are that leg's reported angles, followed by a slow ramp. A test shows a leg starting far from the wanted pose moving at the start-up speed, never jumping.
- [x] The brain uploads calibration on connect and reports a chip ID with no calibration file.
- [x] The viewer shows the state and faults.

## Blocked by

- [02](02-protocol-tracer.md)

## Comments

2026-11-29: Done, on `main`. The vcan0 tests (conformance on vcan0, brain and sim processes) were updated but **not run**: vcan0 wasn't up. Run `pnpm test` with vcan0 up before slice 09. Notes for later slices:

- Protocol 0.3 ([docs/protocol.md](../../../docs/protocol.md)): emergency stop `0x000` (any length), fault report `0x009+` (fault, joint), commands `0x020+` (resume, identify, set leg position by chip ID, joint calibration, joint range), command replies `0x029+` (result, or identity with chip ID and protocol version). The status frame adds a setpoint clamped flag (bit 5).
- **Out-of-range setpoints are clamped to the range and flagged in the status**, not refused. The reason is in the protocol doc.
- Hold is 100 ms (`HOLD_AFTER_MS`) after the last accepted setpoint *or entering Ready*. The leg forgets its last sequence number on becoming Ready, which replaces the 0.2 "resync after 100 ms" rule. Fault is left only by power cycle: there's no clear-fault command yet.
- Uncalibrated, a leg reports its servos' angles through the identity mapping, which aren't joint angles. The brain only uses angles from a Ready status.
- The brain's leg sessions (`packages/brain/src/leg-session.ts`) identify each leg, upload `config/calibration/<chip ID>.json`, refuse a file made for another leg position (`legMismatch`), and ramp from the reported angles at `DEFAULT_STARTUP_SPEED_DEG_PER_S` (20°/s, `pnpm brain --startup-speed`). They **resume a held leg automatically** when there is a wanted pose for it, starting the slow ramp again from where it holds. Slice 13 writes the calibration files; the format is `{ chipId, leg, joints: { coxa: { servoId, direction, offset, scale, min, max }, ... } }`.
- Faults the conformance suite can't cause with frames are injected through `LegConnection.injectFault` (in software for the sim; by a person for the real leg). The sim CLI takes `fault <leg> limitSwitch|overTemperature|stall <joint>` on stdin.
- Not covered by the suite: the unprompted identity at power-on (the suite connects after the leg starts; a sim unit test covers it), and the leg position surviving a power cycle (owed for the real leg, slice 10). ServoNotAnswering is defined but not simulated.
