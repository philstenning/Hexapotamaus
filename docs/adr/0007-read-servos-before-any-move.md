# At power-on, read every servo before anything moves

When a leg powers on, nothing may command a servo to a position until that servo's actual position has been read. The first target is where the joint already is, and motion starts from there, slowly.

The 2021 robot broke parts this way. At power-on it drove the servos to a fixed pose. The calibration was wrong, so the "known" pose wasn't where the joints really were, and the servos slammed into the frame at full speed. A move straight to a fixed pose, with no readback first, is never allowed, whether it comes from the brain, the leg controller, a test script or a console command.

## Rules

1. **Torque stays off until the servos have been read.** At power-on, and after any reset or reconnect, the leg controller reads every servo's position (and its temperature and error flags) before sending a single move or torque-on command.
2. **The first target is the actual position.** On entering Ready, each joint's target is the angle just read, so becoming Ready causes no motion.
3. **The brain starts from the reported angles.** The brain never streams a fixed pose to a leg it hasn't heard from. It waits for the leg's status frames, takes the reported joint angles as the starting setpoint, and ramps to the pose it wants at a slow start-up speed.
4. **A bad reading stops the leg.** The leg faults, with torque off, and reports which joint failed, when any of these happen:
   - a servo doesn't answer;
   - a reading is implausible;
   - a reading, converted with the joint calibration, is outside the joint's allowed range.

   A position outside the allowed range means the calibration is wrong or a horn has slipped. It needs a human, not a move.
5. **The power-on limit switch check comes after this.** Its creep towards each limit switch also starts from the angles read.

## Consequences

- **ADR 0001 relies on this.** ADR 0001 says position readback is optional, so that PWM servos stay possible. At power-on it isn't optional: rules 1 and 2 need it. A servo type with no readback has no safe way to start yet. Such a servo would jump at full speed on its first pulse. One possible fix is to place the leg by hand in a parking pose that a switch confirms. That is an open decision for whenever PWM servos are considered.
- **The simulated leg behaves the same way.** It starts at its configured initial angles and reports them, and it doesn't move until setpoints arrive. The conformance suite checks rule 2: becoming Ready causes no motion.
- **The brain changes.** The brain's leg sessions (`packages/brain/src/leg-session.ts`) follow rule 3: no setpoint until the leg reports Ready, the reported angles first, then a slow ramp. They do the same when resuming a held leg.
- **Rule 3 limits the first move.** The start-up ramp speed is a named setting, `DEFAULT_STARTUP_SPEED_DEG_PER_S` (20°/s, against the simulated leg's 180°/s), and `pnpm brain --startup-speed` changes it.
