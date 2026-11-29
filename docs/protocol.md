# Leg CAN protocol

Version 0.3. This is the contract between the brain and the leg controllers. The TypeScript implementation is `packages/protocol`, and the leg controller firmware (C++) follows the same document. If the two disagree, this document is right and the code is wrong.

Version 0.3 adds the leg controller's states and the frames that drive them: emergency stop, fault reports, commands (resume, identify, set leg position, joint calibration upload) and command replies. It adds the setpoint clamped flag to the status frame. Version 0.2 split the foot's one switch bit into foot touch and foot loaded. Later versions add probe and limit switch check commands.

## Physical layer

- Classic CAN 2.0A: 11-bit standard IDs, data frames only. No extended IDs, no remote frames, no CAN FD. A node ignores any frame it doesn't recognise.
- **Bitrate: 1 Mbit/s**, sample point 87.5%.
- 120 Ω termination at the two ends of the bus only.

## Encoding rules

- **Byte order:** little-endian for every multi-byte field.
- **Joint angle:** a signed 16-bit integer in steps of 0.01°, so 1234 means 12.34°. The range is −327.67° to +327.67°. The raw value −32768 (`0x8000`) is reserved: a sender never sends it, and a receiver treats a frame containing it as malformed. A sender rounds to the nearest 0.01° and refuses (doesn't clamp) an angle outside the range.
- **Joint order:** always coxa, femur, tibia.
- **Joint angle convention:** the protocol only carries joint angles. Where zero is and which way is positive is defined by the `kinematics` package ([docs/kinematics.md](kinematics.md)), not here.
- **Reserved bits** are sent as 0 and ignored on receipt.
- **Malformed frames** (a known ID with the wrong data length, or a reserved value) are ignored by the receiver. They never change its state.

## CAN ID scheme

An 11-bit ID is a function code and a node number:

```
  bit  10 ......... 3   2 .. 0
       function code    node
  id = (function << 3) | node
```

- **Node 0** is broadcast. **Nodes 1–6** are the six legs, by leg position. Node 7 is reserved.
- On CAN the lowest ID wins arbitration, so the function code sets the priority. Within a function, leg 1 has the highest priority.
- The brain has no node number: every frame from the brain is addressed to a leg (or broadcast), and every frame from a leg comes from that leg's node.

| Function | Name | Direction | IDs | Defined in |
|---|---|---|---|---|
| `0x00` | **Emergency stop** | brain → all legs | `0x000` | 0.3 |
| `0x01` | **Fault report** | leg → brain | `0x009`–`0x00E` | 0.3 |
| `0x02` | **Joint setpoint** | brain → leg | `0x011`–`0x016` | 0.1 |
| `0x03` | **Status** | leg → brain | `0x019`–`0x01E` | 0.1 |
| `0x04` | **Command** | brain → leg, or all legs | `0x020`–`0x026` | 0.3 |
| `0x05` | **Command reply** | leg → brain | `0x029`–`0x02E` | 0.3 |
| `0x06`–`0xFF` | — | — | — | reserved |

Emergency stop has ID `0x000`, the lowest possible, so it wins arbitration against every other frame.

## Joint setpoint frame (function `0x02`)

Sent by the brain to one leg, once per control tick. Data length 8.

| Byte | Field | Type |
|---|---|---|
| 0–1 | Coxa joint angle | int16, 0.01° |
| 2–3 | Femur joint angle | int16, 0.01° |
| 4–5 | Tibia joint angle | int16, 0.01° |
| 6–7 | Sequence number | uint16 |

**Rate:** the brain sends one setpoint per leg every 20 ms (50 Hz).

**Only when Ready:** a leg follows setpoints only in the Ready state. Uncalibrated, holding or faulted, it ignores them (see [Leg controller states](#leg-controller-states)).

**Sequence number:** the brain adds 1 for every setpoint it sends to a leg, wrapping from 65535 to 0. The leg accepts a setpoint only if its sequence number is newer than the last one it accepted, using serial number arithmetic: `seq` is newer than `last` when `(seq − last) mod 65536` is between 1 and 32767. It ignores anything else as a duplicate or a stale frame. On becoming Ready (after its calibration arrives, or on a resume) the leg forgets the last sequence number and accepts the next setpoint whatever its number, so a restarted brain can start again from 0.

**Following:** the leg doesn't jump to a setpoint. It moves each joint smoothly from where it is towards the newest setpoint, arriving about one setpoint period (20 ms) later, and never faster than its maximum joint speed. A large step therefore becomes a ramp at the maximum joint speed. The maximum joint speed is a property of the leg controller and its servos, not of the protocol.

**Joint ranges:** the leg enforces each joint's allowed range itself. A setpoint angle outside a joint's range is **clamped** to the nearest end of the range, not refused, and the leg sets the setpoint clamped flag in its status for as long as it follows that setpoint. Clamping keeps the leg moving smoothly along the edge of its range when the brain's angle is just outside it (rounding at the edge of the inverse kinematics' joint ranges, say), where refusing would stop the leg dead and let it fall into Hold. The flag tells the brain and the viewer that the brain asked for something the leg won't do.

Example, leg 1, coxa 10.00°, femur 15.00°, tibia −20.00°, sequence 1, as `candump` shows it:

```
011   [8]  E8 03 DC 05 30 F8 01 00
```

## Status frame (function `0x03`)

Sent by each leg to the brain every 20 ms (50 Hz), whether or not it is receiving setpoints. Data length 8.

| Byte | Field | Type |
|---|---|---|
| 0–1 | Coxa joint angle | int16, 0.01° |
| 2–3 | Femur joint angle | int16, 0.01° |
| 4–5 | Tibia joint angle | int16, 0.01° |
| 6 | Leg controller state | uint8, see below |
| 7 | Switch states and flags | bit field, see below |

The joint angles are the leg's actual joint angles: where the joints are now, not where they were told to go.

**Leg controller state:**

| Value | State | Meaning |
|---|---|---|
| 0 | Uncalibrated | Holds still until its joint calibration arrives |
| 1 | Ready | Following setpoints |
| 2 | Hold | No setpoints for about 100 ms: torque on, waiting for an explicit resume |
| 3 | Fault | Torque off |
| 4–255 | — | Reserved. A receiver treats them as malformed |

While Uncalibrated the leg can't yet turn servo positions into joint angles. It reports its servos' angles through the identity mapping (direction 1, scale 1, offset 0), which aren't joint angles; the brain must not use them as such.

**Switch states and flags** (1 = set):

| Bit | Switch or flag | 1 means |
|---|---|---|
| 0 | Coxa joint limit switch | The joint is past its allowed range |
| 1 | Femur joint limit switch | The joint is past its allowed range |
| 2 | Tibia joint limit switch | The joint is past its allowed range |
| 3 | Foot touch switch | The foot is touching something (the plunger has moved about 1 mm) |
| 4 | Foot loaded switch | The foot is bearing nearly full load (the plunger is near its hard stop) |
| 5 | Setpoint clamped | The leg is following a setpoint it clamped into the joint ranges |
| 6–7 | Reserved | |

The foot bits report what the foot is doing, not the raw switch contacts. The foot touch switch is wired the other way round: it is pressed while the foot hangs free and lets go on touch, and the leg controller inverts it. A foot that is loaded must also be touching, so bit 4 without bit 3 means a foot switch or its wiring has failed.

Example, leg 1 at coxa 10.00°, femur 15.00°, tibia −20.00°, Ready, foot touching:

```
019   [8]  E8 03 DC 05 30 F8 01 08
```

## Leg controller states

```
            power-on: read every servo (ADR 0007)
                          │
                          ▼
                    Uncalibrated ── calibration puts a joint outside its range ──┐
                          │                                                     │
              last calibration command arrives                                  │
                          ▼                                                     ▼
        ┌───────────▶  Ready  ── 100 ms without an accepted setpoint ──▶ Hold   Fault
        │                                                              │      ▲
        └──────────────────────────── resume ──────────────────────────┘      │
                                                                               │
     any state: emergency stop, a limit switch trip, a servo over-temperature, │
     stall or no answer ───────────────────────────────────────────────────────┘
```

- **Power-on: read before move (ADR 0007).** Torque stays off until every servo's position, temperature and error flags have been read. A servo that doesn't answer faults the leg (ServoNotAnswering). The leg starts in Uncalibrated, reports what it read, and announces its chip ID with an identity reply.
- **Uncalibrated:** the leg ignores setpoints, and refuses resume (reply WrongState). It accepts the joint calibration commands. Once it holds a calibration and a range for all three joints it converts the angles it read with the calibration. If any joint is outside its allowed range it faults (JointOutOfRange, naming the joint): the calibration is wrong or a horn has slipped, and that needs a person, not a move. Otherwise it becomes Ready.
- **Ready:** on entering Ready each joint's target is where it is, so becoming Ready causes no motion. The leg follows setpoints as above.
- **Hold:** after 100 ms with no accepted setpoint (counted from the last accepted setpoint, or from entering Ready) the leg stops where it is, torque on. It ignores setpoints. Only a resume command takes it back to Ready, where it again waits, still, for the next setpoint.
- **Fault:** torque off, at once. The leg ignores setpoints, and refuses resume and calibration (reply WrongState). It sends a fault report on entering Fault and repeats it every second while faulted, so a brain that starts later still learns why. Only a power cycle (or reset) leaves Fault; the leg then starts again from power-on.
- **Causes of a fault:** an emergency stop; a limit switch trip (in an interrupt on the real leg, with no round trip to the brain); a servo over-temperature or stall error, from polling each servo's flags a few times a second; a joint outside its allowed range after calibration; a servo that doesn't answer. A leg already faulted keeps its first fault.

## Emergency stop frame (function `0x00`)

Sent by the brain to every leg. ID `0x000`, data length 0. It wins arbitration against every other frame.

Every leg faults on it, from any state, with fault EmergencyStop. Unlike every other frame, a leg never ignores it as malformed: any frame with ID `0x000` is an emergency stop, whatever its data length.

```
000   [0]
```

## Fault report frame (function `0x01`)

Sent by a leg when it faults, and every 1 s while it stays faulted. Data length 2.

| Byte | Field | Type |
|---|---|---|
| 0 | Fault | uint8, see below |
| 1 | Joint | uint8: 0 coxa, 1 femur, 2 tibia, `0xFF` none |

| Value | Fault | Joint |
|---|---|---|
| 1 | EmergencyStop | none |
| 2 | LimitSwitch | the joint whose switch tripped |
| 3 | OverTemperature | the joint whose servo is too hot |
| 4 | Stall | the joint whose servo stalled |
| 5 | JointOutOfRange | the joint outside its allowed range |
| 6 | ServoNotAnswering | the joint whose servo didn't answer |
| 0, 7–255 | — | Reserved. A receiver treats them as malformed |

Joint values 3–254 are reserved and malformed.

Example, leg 2, femur limit switch:

```
00A   [2]  02 01
```

## Command frame (function `0x04`)

Sent by the brain to one leg (nodes 1–6), or to every leg (node 0, ID `0x020`). Byte 0 is the command code; the rest depends on the command. A leg answers each command it acts on with a command reply from its own node.

| Code | Command | Length | To every leg? |
|---|---|---|---|
| `0x01` | Resume | 1 | yes |
| `0x02` | Set leg position | 8 | yes, and usually sent that way |
| `0x03` | Joint calibration | 8 | no: a leg ignores it sent to node 0 |
| `0x04` | Joint range | 6 | no: a leg ignores it sent to node 0 |
| `0x05` | Identify | 1 | yes |

A command with a reserved code, the wrong length or a reserved value is malformed and ignored, with no reply.

**Resume** (`0x01`): Hold → Ready. The leg stops where it is and waits for the next setpoint, which it accepts whatever its sequence number. Reply Ok if the leg is now Ready (a Ready leg stays Ready), WrongState if it is Uncalibrated or faulted.

```
021   [1]  01
```

**Identify** (`0x05`): the leg answers with an identity reply.

**Set leg position** (`0x02`): moves the leg controller with the given chip ID to a new leg position, which is also its CAN node. A leg whose chip ID doesn't match ignores the command, with no reply. The leg stores its position and keeps it across power cycles (the simulated leg keeps it until stopped). It replies Ok from its new node, and uses the new node for everything from then on. Its state doesn't change.

| Byte | Field | Type |
|---|---|---|
| 0 | `0x02` | |
| 1 | New leg position | uint8, 1–6 |
| 2–7 | Chip ID | 6 bytes, see Identity reply |

Example, to every leg: move chip `514d00000001` to leg 3:

```
020   [8]  02 03 51 4D 00 00 00 01
```

**Joint calibration upload.** A joint calibration is, per joint: its servo's bus ID, the mapping from joint angle to that servo's own angle, and the joint's allowed range. The mapping is

```
servo angle = direction × scale × joint angle + offset
```

in degrees. The servo driver then turns the servo angle into that servo's own units (0–1000 on an LX-16A), so the calibration stays servo-agnostic (ADR 0001). The brain sends two commands per joint, **joint calibration** and **joint range**, six in all. The leg accepts them only while Uncalibrated (otherwise WrongState) and replies to each. It becomes Ready (or faults, if a joint is out of range) when it holds both commands for all three joints.

Joint calibration (`0x03`), length 8:

| Byte | Field | Type |
|---|---|---|
| 0 | `0x03` | |
| 1 | Joint | uint8: 0 coxa, 1 femur, 2 tibia |
| 2 | Servo bus ID | uint8 |
| 3 | Direction | int8: 1 or −1 (`0xFF`); anything else is malformed |
| 4–5 | Offset | int16, 0.01° |
| 6–7 | Scale | uint16, steps of 0.0001; 0 is malformed |

Joint range (`0x04`), length 6:

| Byte | Field | Type |
|---|---|---|
| 0 | `0x04` | |
| 1 | Joint | uint8: 0 coxa, 1 femur, 2 tibia |
| 2–3 | Minimum joint angle | int16, 0.01° |
| 4–5 | Maximum joint angle | int16, 0.01° |

A range whose minimum is above its maximum gets the reply BadValue, and is not stored.

Example, leg 1, femur on servo 2, direction −1, offset 1.50°, scale 1, range −60° to 90°:

```
021   [8]  03 01 02 FF 96 00 10 27
021   [6]  04 01 90 E8 28 23
```

## Command reply frame (function `0x05`)

Sent by a leg in answer to a command, from its own node. Byte 0 is the code of the command it answers.

**Result**, for every command but identify, length 2:

| Byte | Field | Type |
|---|---|---|
| 0 | Command code | uint8 |
| 1 | Result | uint8: 0 Ok, 1 WrongState (not in a state that allows it), 2 BadValue; 3–255 malformed |

**Identity reply**, length 8: sent in answer to identify, and once, unprompted, at power-on.

| Byte | Field | Type |
|---|---|---|
| 0 | `0x05` | |
| 1–6 | Chip ID | 6 bytes: the leg controller's 48-bit factory MAC address, in the order it is written |
| 7 | Protocol version | uint8: the minor version, e.g. 3 for 0.3 |

A chip ID is written as 12 lowercase hex digits, e.g. `514d00000001`. The simulated leg's default chip ID is `514d` ("SM") followed by its starting leg position.

Example, leg 1, chip `514d00000001`, protocol 0.3:

```
029   [8]  05 51 4D 00 00 00 01 03
```

## The brain's side

The protocol constrains the brain too (ADR 0007):

- It never streams a fixed pose to a leg it hasn't heard from. It waits for the leg's status, and sends setpoints only once the leg reports Ready.
- On hearing from a leg, it asks for its chip ID (unless the leg announced it), looks up that chip's joint calibration, and uploads it. It reports a chip ID with no calibration, and refuses to upload a calibration made for another leg position, since a leg controller moved to another leg would drive servos it wasn't calibrated for.
- Its first setpoint to a Ready leg is the joint angles the leg reports. From there it ramps each joint to the pose it wants at a slow start-up speed (20°/s by default, against 180°/s for normal motion), and follows the wanted pose directly once a joint has reached it. It resumes a held leg the same way: resume, then the angles the leg reports, then the slow ramp.

## Bus load

A classic frame with 8 data bytes is 111 bits plus up to 24 stuff bits, about 135 bits at worst. Six legs at 50 Hz, each with one setpoint and one status frame, is 600 frames a second, about 81 kbit/s: around 8% of a 1 Mbit/s bus. Commands, replies and fault reports are occasional and add little.

## Conformance

`packages/conformance` drives a leg purely through these frames and checks that it behaves as this document says. Every test run runs it against the simulated leg on the in-process bus, and against the simulated leg as a separate process on `vcan0` when that interface is up ([docs/vcan.md](vcan.md)). Later slices run it against the real leg. A behaviour this document requires of a leg belongs in that suite. The faults that frames can't cause (a limit switch trip, a servo over-temperature or stall) are injected by the target: in software for the simulated leg, by a person at the bench for the real one. Each test starts with a leg that has just powered on.
