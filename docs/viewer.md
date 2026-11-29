# Leg viewer

The viewer (`packages/dashboard`) is a browser app that draws the leg live in 3D from the joint angles the leg reports, and shows the leg controller's state, its switches and the foot position. It gets everything from the brain's WebSocket feed, so it works the same with the simulated leg and the real one: it never knows which it is watching.

## Running it

In three terminals (see [vcan.md](vcan.md) to set up `vcan0`):

```sh
pnpm sim          # the simulated leg on vcan0
pnpm brain        # streams setpoints and serves the viewer feed on ws://127.0.0.1:8787
pnpm dashboard    # the viewer, on http://localhost:5173
```

Open http://localhost:5173. From Windows, WSL forwards `localhost`, so the same address works there.

- The viewer reconnects by itself when the brain restarts, so you can stop and start `pnpm brain` freely.
- If the brain's feed is elsewhere, add `?feed=ws://host:port` to the viewer's address. To let other machines watch, start the brain with `--feed-host 0.0.0.0`.
- Every brain run writes a frame log to `logs/`, which the viewer can replay ([frame-log.md](frame-log.md)).
- `pnpm brain --feed-port 9000` moves the feed; `--geometry file.json` draws the leg with other segment lengths.

## What it shows

- The leg, coloured by state: green Ready, amber Hold, red Fault, violet Uncalibrated. A tripped limit switch turns its joint red; the foot turns cyan when it touches and blue when it is loaded.
- Why a faulted leg faulted (emergency stop, a limit switch, a servo over-temperature or stall, a joint out of range, a servo not answering) and which joint, from the leg's fault report.
- A warning while the leg is following a setpoint it clamped into the joint ranges.
- The leg controller's chip ID, and why the brain won't drive the leg, if it won't: no calibration file for that chip, a calibration made for another leg position, or one it can't read.
- Grey when the brain is away or the leg has sent no status for 200 ms. The panel says which.
- With more than one leg reporting, buttons choose which to draw.
- The commanded foot: a yellow wireframe ball where the brain's newest setpoint puts the foot, through forward kinematics. On the error-free simulated leg, the foot sits inside it. The panel lists the actual and commanded foot positions and how far apart they are.
- A foot target form. **Move foot** asks the brain to move the shown leg's foot to x, y, z in the leg frame ([kinematics.md](kinematics.md)). The brain solves inverse kinematics and streams the joint angles, replacing the sweep or pose it started with. If the target is unreachable, the panel shows why, and the leg stays where it was.

- **Open log…** replays a run of the brain from its frame log, with play, pause, scrub and speed controls: see [frame-log.md](frame-log.md).

`pnpm brain --foot=130,0,-110` starts with a foot target instead of the sweep. An unreachable `--foot` stops the brain before it sends anything. `--joint-ranges file.json` changes the joint ranges inverse kinematics keeps to.

## The feed

The brain listens on a WebSocket (default port 8787, `127.0.0.1` only). Each WebSocket message is one JSON object. The types are in `packages/brain/src/viewer-feed-messages.ts`.

On connecting, the viewer receives a `hello` with the leg geometry to draw with ([kinematics.md](kinematics.md)):

```json
{ "type": "hello", "geometry": { "coxa": 50, "femur": 90, "tibia": 135, "tibiaOffset": 0 } }
```

Then one `legStatus` for every status frame the brain receives, about 50 a second per leg:

```json
{
  "type": "legStatus",
  "leg": 1,
  "angles": { "coxa": 2.56, "femur": 13.44, "tibia": 110.28 },
  "state": "Ready",
  "switches": { "coxaLimit": false, "femurLimit": false, "tibiaLimit": false, "footTouch": false, "footLoaded": false },
  "setpointClamped": false
}
```

A `legSession` whenever what the brain knows about a leg changes, and one per known leg as soon as a viewer connects: the leg controller's chip ID once it has said, a `problem` if the brain won't drive the leg (`noCalibration`, `legMismatch` or `badCalibration`, with a `message`), and the `fault` from the leg's fault report. The fault stays in the message after the leg leaves Fault (only by restarting), so the viewer shows it only while the leg reports Fault.

```json
{ "type": "legSession", "leg": 1, "chipId": "514d00000001", "fault": { "fault": "LimitSwitch", "joint": "femur" } }
```

And one `legSetpoint` for every joint setpoint the brain sends: the commanded joint angles, at full precision.

```json
{ "type": "legSetpoint", "leg": 1, "angles": { "coxa": 7.4127, "femur": 21.0384, "tibia": 104.3319 } }
```

A viewer can ask for a foot target:

```json
{ "type": "setFootTarget", "leg": 1, "target": { "x": 130, "y": 0, "z": -110 } }
```

If the brain accepts it, every viewer gets a `footTarget` with the target and its joint angles. If not, only the viewer that asked gets a `footTargetRejected` with a `reason` (an inverse kinematics error, `invalidRequest` or `notTakingTargets`) and a `message`, and nothing is sent to the leg.
