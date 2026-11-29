# 19 — Keyboard test target: a grid of switches for aiming, repeatability and touch timing

Status: ready-for-agent
Type: AFK (software, tested against the simulated leg), then HITL (bench run on the real leg)

## Parent

[Single-leg milestone spec](../spec.md)

## Why

The owner's idea (photo: `images/PXL_20261129_175828613.jpg`): the leg hangs from the test-rig frame over a keyboard. A keyboard is about 80 switches at known positions, so it is both a contact sensor and a ruler. Every tap the leg makes gives one of three answers: the right key, the wrong key, or nothing. Each answer has a timestamp. This gives cheap, repeatable tests of the IK and the joint calibration. It also measures how far the foot travels before the **foot touch switch** reports contact, which matters for stopping on contact.

It complements the calibration rig ([14](14-rig-cad.md)); it doesn't replace it. The rig's probe points stay the reference for the calibration fit, and the keyboard is an extra, denser set of checking points.

## Hardware (owner)

- **Use a cheap, spare USB keyboard, not a laptop's built-in one.** The servos can push the foot with roughly 1–1.5 kg, which is enough to crack a keycap. A separate keyboard also keeps any screen out of the leg's reach. If nothing else turns up, the owner's old Surface type cover will do: it is expendable.
- **The keyboard can't move relative to the frame.** Printed locating blocks or clamps on the beams hold it, so its key positions are fixed in the rig's coordinates. A cover lying loose on cloth slides about.
- **The host is the old Surface, or whichever machine runs the brain.** The keyboard plugs into that same machine (see "One clock" below).

## What to build

### 1. The keyboard layout file

A data file next to the rig layout file. It gives each key's physical code and its keycap centre and top height in rig coordinates. Use `KeyboardEvent.code` (e.g. `KeyG`), which names the physical position, not the character, so a UK layout doesn't matter.

- The file is generated from a small description: the row offsets, the key pitch (nominally 19.05 mm, but measured on the real keyboard) and the keycap size.
- It is placed in the rig by two **registration taps**: the foot is jogged onto the centres of two far-apart keys (e.g. `Escape` and the right arrow), and the brain records those two foot positions. Their midpoint and direction place and rotate the grid, and the measured distance between them checks the pitch.

### 2. Key events into the brain's log

- A **Keypad** page in the dashboard takes keyboard focus. It sends every `keydown` and `keyup` to the brain over the existing WebSocket and ignores auto-repeat (`event.repeat`). It shows the last keys pressed.
- The brain writes key events into the same message log as the CAN frames ([07](07-log-and-replay.md)), timestamped on receipt by the brain's clock. Replay shows them next to the switch states.
- **One clock:** the keyboard, the browser and the brain all run on one machine, so a key event reaches the brain within about a millisecond over localhost. If the keypad page must run on a different machine from the brain, the page estimates the clock offset from WebSocket round trips (as NTP does) and sends the corrected time; the log records which method was used and the round-trip spread.

### 3. The simulated keyboard

The simulated leg presses simulated keys from the layout file, the same way it trips simulated switches from the rig layout. A key goes down when the foot pad (`foot_pad_d`, Ø14) overlaps its keycap and the foot is below the key's actuation height. It comes up when the pad leaves. Keys act as switches with a configurable actuation depth (about 1.2 mm on laptop-style keys) and an injectable error. With this, every test below runs in the sim first.

### 4. Test routines in the brain

Each one writes a dated result to the repo, like the acceptance report ([18](18-endurance-and-acceptance.md)).

- **Aim:** tap a list of keys (all of them, or a set), and record right, wrong (which key) or missed for each.
- **Repeat:** tap one key N times (default 200) from varied start positions. Count misses and wrong keys, and report the spread of touch-switch heights.
- **Edge sweep:** for a key, step the foot across it in 0.5 mm steps along x, then along y, tapping at each step, and find where the key starts and stops registering. The middle of that window, compared with the layout file's key centre, gives the position error at that key to sub-millimetre resolution. A single tap only says hit or miss: with a Ø14 pad and keycaps around 16 mm on a 19 mm pitch, the foot can be off by roughly 3–4 mm before it touches a neighbour, so the sweep is what measures accuracy. Sweeping keys spread across the keyboard maps how the error changes over the workspace.
- **Touch timing:** come down onto a key at a fixed slow speed. Record whether the key or the foot touch switch fires first, and the gap between them. Gap × speed gives the travel difference in mm. It shows whether the touch switch trips before the foot presses harder than the key's own spring force (about 50–60 g).
- **Type:** type a given word (the demo).

### 5. Safety, for every routine

- **Workspace box:** the brain refuses foot targets outside a box over the keyboard. The box's floor is the key tops minus (key travel + 1 mm), so even if the stop-on-contact logic fails, the foot can't press further than that. This uses the brain's existing reachability refusal.
- Read before move (ADR 0007) and the start-up speed apply as everywhere else. Every tap ends on the touch switch or the floor, whichever comes first.

## Acceptance criteria

- [ ] The keyboard layout file has a documented format and is generated from its description; registration from two taps places it in the rig, checked by a test.
- [ ] Key events from the Keypad page appear in the brain's log with timestamps and replay alongside the frames.
- [ ] In the sim, the aim, repeat, edge sweep, touch timing and type routines run end to end and write their reports. An injected position error shows up in the edge sweep as the size that was injected (within 0.5 mm).
- [ ] The brain refuses a target outside the workspace box (test).
- [ ] **Bench (HITL):** the keyboard is fixed in the frame, registered, and all five routines have been run on the real leg. The reports are committed, and the results are compared with the checking-point targets in [16](16-calibrate-real-leg.md) (±3 mm accuracy, ±1.5 mm repeatability).

## Blocked by

- [04](04-viewer-tracer.md) (dashboard and WebSocket) and [07](07-log-and-replay.md) (message log) for the software.
- The bench run also needs the leg driven by the brain: [09](09-real-can.md) and [15](15-assemble-leg-on-rig.md). Running it after [16](16-calibrate-real-leg.md) makes it a check of the calibration; running it before gives a baseline for the uncalibrated leg.

## Comments
