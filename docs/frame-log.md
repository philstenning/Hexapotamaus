# Frame log

Every run of the brain (`pnpm brain`) writes a frame log: every CAN frame it sends and receives, with timestamps, plus what its leg sessions did and the foot targets it accepted. Open one in the viewer to replay the run and see why the leg did what it did.

The log is written where the brain meets the bus, by wrapping its frame transport, so a run with the simulated leg and a run with the real leg give logs of exactly the same kind, and replay the same way.

## Where logs go

`logs/brain-<start time in UTC>.jsonl` at the repository root, e.g. `logs/brain-2026-11-29T18-32-28-796Z.jsonl`. `--log-dir dir` puts them elsewhere. The directory is made if missing, and is ignored by git. The brain prints the file's path when it starts, and refuses to run if it can't create it. A run that stops before opening the bus (bad arguments, an unreachable `--foot`, no such interface) sends nothing and writes no log. If writing fails part-way (a full disk), the brain says so once and carries on driving the legs without logging.

Logs grow by about 7 kB a second for each driven leg (50 status frames and 50 setpoints a second, about 70 bytes each), so about 25 MB an hour. Delete old ones by hand.

## Replaying a log

In the viewer (`pnpm dashboard`, see [viewer.md](viewer.md)), **Open log…** and choose a log file. The viewer stops showing the live feed (it stays connected in the background) and shows the log instead, exactly as the live view showed it: the leg's pose, its state, switch states, fault and chip ID, the commanded foot, the foot target, and why the brain wouldn't drive a leg. The bar at the bottom plays and pauses, scrubs to any moment, and sets the speed (0.1× to 4×). The panel lists the brain's newest session events up to that moment. **Back to live** returns to the live feed.

A leg is drawn grey when it had sent no status for 200 ms at that moment of the log, as it would have been live.

## Format

JSON Lines: one JSON object per line, in the order written, so in time order. The first line is the header; every later line has a `type` and a time `t`, in milliseconds since the run started (to the microsecond). The types are in `packages/brain/src/frame-log-format.ts`, which also reads and writes them.

The header:

```json
{ "type": "header", "format": "hexapotamaus-frame-log", "version": 1, "startedAt": "2026-11-29T18:32:28.796Z", "source": "vcan0",
  "geometry": { "coxa": 50, "femur": 90, "tibia": 135, "tibiaOffset": 0 } }
```

`source` is the CAN interface. `geometry` is the leg geometry the brain gave the viewer.

### `frame`

One CAN frame. `dir` is `tx` for a frame the brain sent and `rx` for one it received from another node. `id` is the 11-bit CAN ID and `data` the 0–8 data bytes, both in lower-case hex, as in [protocol.md](protocol.md).

```json
{ "type": "frame", "t": 10.035, "dir": "rx", "id": "02a", "data": "05514d0000000203" }
{ "type": "frame", "t": 3991.87, "dir": "tx", "id": "011", "data": "a0fea706de1ec500" }
```

A received frame is logged before the brain reacts to it, and a sent frame once it is on the bus; a frame the transport refuses to send is not logged. Malformed frames are logged as they arrived.

### `sessionEvent`

Something that happened to one of the brain's leg sessions, as it printed it: `identified`, `noCalibration`, `legMismatch`, `badCalibration`, `calibrationUploaded`, `commandRefused`, `resumed` or `fault`.

```json
{ "type": "sessionEvent", "t": 10.982, "leg": 2, "kind": "noCalibration", "chipId": "514d00000002",
  "message": "leg 2: no joint calibration for leg controller 514d00000002: it stays Uncalibrated" }
```

### `footTarget`

A foot target the brain accepted, from `--foot` (at time 0) or a viewer, and the joint angles inverse kinematics found for it. Refused targets aren't logged: nothing was sent for them. A replay shows a `--foot` target in the panel, which the live viewer doesn't (the feed only announces viewers' targets).

```json
{ "type": "footTarget", "t": 1520.4, "leg": 1, "target": { "x": 130, "y": 0, "z": -110 }, "angles": { "coxa": 0, "femur": 16.12, "tibia": 108.73 } }
```

### Reading a log

A reader skips lines of a type it doesn't know, so later versions can add types without breaking older viewers; a change to an existing type raises `version`. A last line cut short (the brain was killed mid-write) is skipped.

The replay rebuilds what the brain's viewer feed sent from the frames: leg status from `rx` status frames, the commanded angles from `tx` joint setpoints (at the protocol's 0.01°, where the live feed has full precision), chip IDs from identity replies and faults from fault reports. Only why the brain wouldn't drive a leg (no calibration, a calibration for another leg position, one it couldn't read) comes from session events, because it never appears on the bus.
