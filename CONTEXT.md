# Hexapotamaus

A six-legged walking robot with three-joint legs, plus the simulation, calibration rig and tools used to develop it. Open source; servo hardware is interchangeable.

## Language

### Body and legs

**Leg**:
One of the six limbs, made of a coxa, a femur and a tibia joined by three joints.

**Coxa**:
The first leg segment, from the body to the femur joint.
_Avoid_: hip arm, motor 1 section

**Femur**:
The second leg segment, from the coxa to the tibia joint.
_Avoid_: upper leg, motor 2 section

**Tibia**:
The last leg segment, from the femur to the foot.
_Avoid_: lower leg, leg section

**Joint**:
A rotational axis of a leg, named after the segment it moves: coxa joint, femur joint, tibia joint.
_Avoid_: motor 1/2/3

**Foot**:
The tip of the tibia, the only part of a leg meant to touch the ground.
_Avoid_: toe, end effector

**Arm**:
A printed part fixed to a servo's output: it clamps the spline on one side and turns on the passive boss on the other. The horn is built into it. It is made of two flat side plates and a small base piece, bolted together (see ADR 0005).
_Avoid_: horn (Hiwonder's horn isn't used), U-bracket

**Bracket**:
A printed sleeve that grips a servo's case at its far end, so the segment can carry on outwards from it (see ADR 0005).
_Avoid_: servo holder, bottom cover (Hiwonder's metal part)

### Control

**Brain**:
The central computer (a Raspberry Pi) that decides what the whole robot does: gait, body motion, vision.
_Avoid_: main controller, master, host

**Leg controller**:
The microcontroller dedicated to one leg. It drives that leg's servos, reads its switches and enforces its joint limits.
_Avoid_: leg MCU, leg board, slave

**Joint setpoint**:
The joint angles the brain wants a leg at now, sent to that leg once per control tick (50 Hz) with a sequence number. The leg controller moves smoothly towards the newest one.
_Avoid_: command, target (on their own)

**Foot target**:
A point in a leg's frame where the brain is asked to put that leg's foot. The brain turns it into a joint setpoint by inverse kinematics, and refuses it with an explicit error if no joint angles within the joint ranges reach it.
_Avoid_: target (on its own), goal

**Commanded foot position**:
Where the newest joint setpoint puts the foot, by forward kinematics. Compared with the actual foot position, from the joint angles the leg reports.

**Hold**:
The leg controller's response to silence from the brain: stay at the last setpoint with torque on, until the brain explicitly says to resume.
_Avoid_: pause, freeze

**Fault**:
A condition that makes a leg controller turn its servos' torque off: a tripped limit switch, a servo over-temperature or stall error, a joint outside its allowed range, or an emergency stop.
_Avoid_: error (on its own)

**Chip ID**:
A leg controller's 48-bit factory MAC address, written as 12 hex digits. The leg reports it when it connects, and the brain uses it to find that leg's joint calibration.
_Avoid_: serial number, MAC (on its own)

**Leg session**:
The brain's side of one leg: it learns the leg's chip ID, uploads its joint calibration, resumes it from a hold, and starts its motion from the angles the leg reports, at the start-up speed.

**Start-up speed**:
The slow joint speed at which the brain ramps a leg from where it reports to the pose the brain wants, after power-on or a hold (ADR 0007).
_Avoid_: homing speed

**Emergency stop**:
The highest-priority CAN message, which faults every leg at once. A physical emergency-stop button separately cuts servo power.
_Avoid_: kill, halt

### Actuation

**Servo**:
The actuator that drives one joint. It may be a serial bus servo (LX-16A today) or a PWM servo.
_Avoid_: motor

**Joint angle**:
The angle of a joint in the robot's own geometry. This is what kinematics and gaits work in.
_Avoid_: position, motor angle

**Servo position**:
A value in a specific servo's own command units, such as 0–1000 on an LX-16A or a pulse width on a PWM servo.
_Avoid_: angle

**Joint calibration**:
The per-joint mapping between joint angle and servo position: offset, direction, scale, allowed range and the servo's bus ID. The brain keeps each leg's in a file named by its chip ID, and uploads it when the leg connects.
_Avoid_: offsets (on their own), trim

### Sensing and calibration

**Limit switch**:
A switch that trips a few degrees beyond the end of a joint's allowed range, on the side where over-travel causes damage. One per joint.
_Avoid_: end stop

**Read before move**:
The power-on rule that nothing commands a servo until every servo's actual position has been read. The first target is where each joint already is, and motion starts from there, slowly (ADR 0007).
_Avoid_: homing, going to the start pose

**Limit switch check**:
Moving a joint slowly until its limit switch trips, then comparing that angle with the joint calibration. Run at power-on to confirm the calibration still holds.
_Avoid_: homing

**Foot plunger**:
The sprung square plunger that is the foot's tip. It slides about 10 mm into the foot housing against a spring, to a hard stop that takes the load. A loose steel ball in a cross hole in the plunger rolls past the foot switches, so they never carry load.
_Avoid_: piston, foot slider

**Foot touch switch**:
The lower of the foot's two switches. The ball holds it pressed while the foot hangs free, and it lets go after about 1 mm of plunger travel, when the foot touches something. "Trips" means it lets go. The foot's position is defined as the tip at the moment this switch trips.
_Avoid_: foot contact switch, toe switch

**Foot loaded switch**:
The upper of the foot's two switches. It presses in the last few millimetres before the plunger's hard stop, when the foot is bearing nearly full load. Pressed while the touch switch is still pressed is impossible, so it means a switch or wiring fault.
_Avoid_: closed switch, bottom-out switch

**Calibration rig**:
A fixture with probe points at known positions, which a leg touches with its foot to measure where the foot really is.
_Avoid_: test grid

**Simulated leg**:
A software stand-in for a leg and its leg controller. It speaks the same CAN protocol on a virtual bus and carries deliberately injected errors, so calibration can be tested without hardware.
_Avoid_: mock leg, fake leg, digital twin

**Frame transport**:
The brain's and the simulated leg's only way onto a CAN bus: send a frame, receive other nodes' frames. It runs on the in-process bus, on the virtual CAN bus (`vcan0`) or on the real bus (`can0`).
_Avoid_: driver, CAN library

**Frame log**:
The file the brain writes on every run: every CAN frame it sent and received, timestamped, plus its leg session events and the foot targets it accepted. The viewer replays it. See `docs/frame-log.md`.
_Avoid_: trace, candump

**Conformance suite**:
The tests that drive a leg purely through CAN frames to check it follows the protocol spec. The same suite runs against the simulated leg and the real leg.

**Probe point**:
One known position on the calibration rig that the foot touches. Height is read with the foot touch switch; sideways touches use a switch on the rig.
