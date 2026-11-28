# 10 — Firmware safety parity with the simulated leg

Status: ready-for-human
Type: HITL (bench hardware, switches wired loose on the bench)

## Parent

[Single-leg milestone spec](../spec.md)

## What to build

Bring the real leg controller to full behavioural parity with the simulated leg from slice 06:

- the states, and refusing to move while uncalibrated
- read before move (ADR 0007): torque stays off until every servo has been read; the first target is the angle read; a servo that doesn't answer, or reads outside its allowed range, faults the leg
- calibration upload, with joint calibration held in RAM
- joint range enforcement, and writing the servos' own stored angle limits
- hold after silence, and resume
- emergency stop
- chip ID reporting, and the leg position stored on the controller

Wire three limit switches and the two foot switches (touch and loaded) (loose microswitches on the bench for now). A limit switch trip faults the leg (torque off) at once, in an interrupt, with no round trip to the brain. The controller polls servo temperature and error flags at a few Hz, and faults on over-temperature or stall.

## Acceptance criteria

- [ ] The full conformance suite passes against the real leg controller on `can0`, using the same suite as against the simulated leg.
- [ ] Pressing a limit switch by hand during motion turns torque off. Measured latency from switch to torque off is recorded.
- [ ] The foot touch, foot loaded and limit switch states are reported and shown in the viewer.
- [ ] Power-on with a joint pushed by hand outside its allowed range faults the leg with torque off and names the joint. Power-on with a servo unplugged does the same.
- [ ] Servo stored angle limits are written from the joint calibration and checked by reading them back.
- [ ] The state machine and the limit logic are host-tested.

## Blocked by

- [09](09-real-can.md)
