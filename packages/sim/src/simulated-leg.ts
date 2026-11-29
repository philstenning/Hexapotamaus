import {
  CommandResult,
  FAULT_REPORT_PERIOD_MS,
  FaultCode,
  HOLD_AFTER_MS,
  JOINTS,
  LegState,
  PROTOCOL_VERSION,
  ProtocolError,
  SETPOINT_PERIOD_MS,
  STATUS_PERIOD_MS,
  BROADCAST_NODE,
  FunctionCode,
  decodeCommand,
  decodeJointSetpoint,
  encodeCommandReply,
  encodeFaultReport,
  encodeLegStatus,
  isEmergencyStop,
  isNewerSequence,
  parseCanId,
  type CanFrame,
  type ChipId,
  type Clock,
  type Command,
  type FrameTransport,
  type Joint,
  type JointAngles,
  type JointCalibration,
  type LegPosition,
} from "@hexapotamaus/protocol";

export interface SimulatedLegOptions {
  /** The leg's node on the bus. */
  transport: FrameTransport;
  clock: Clock;
  /** The leg position it starts at: its CAN node until a set leg position command moves it. */
  leg: LegPosition;
  /** The leg controller's chip ID. Default: {@link simulatedChipId} of `leg`. */
  chipId?: ChipId;
  /** Where the joints are at power-on. Default: all 0°. */
  initialAngles?: JointAngles;
  /** The fastest any joint moves. Default 180°/s, a little under an LX-16A at 7.4 V. */
  maxJointSpeedDegPerS?: number;
  /** How often the simulated leg controller updates its joints. Default 5 ms. */
  controlPeriodMs?: number;
  /** Plunger travel from rest at which the foot touch switch lets go. Default 1 mm. */
  footTouchTravelMm?: number;
  /** Plunger travel from rest at which the foot loaded switch presses. Default 6.4 mm. */
  footLoadedTravelMm?: number;
}

/** A servo error the simulated leg can be made to report. */
export type ServoError = "overTemperature" | "stall";

export interface SimulatedLeg {
  /** The leg position it is at now: its CAN node. */
  readonly leg: LegPosition;
  readonly chipId: ChipId;
  /**
   * Pushes the foot's plunger this far up from rest (0 to the full stroke, in mm),
   * as the ground would. The foot switches follow it in the next status report.
   */
  setFootTravel(travelMm: number): void;
  /** Trips (or releases) a joint's limit switch. Tripping one faults the leg at once. */
  setLimitSwitch(joint: Joint, tripped: boolean): void;
  /** Makes a joint's servo report an error, as a real servo polled for its flags would. Faults the leg. */
  injectServoError(joint: Joint, error: ServoError): void;
  /** Detaches the leg from the bus and stops its timers. */
  stop(): void;
}

export const DEFAULT_MAX_JOINT_SPEED_DEG_PER_S = 180;
/** The plunger's full stroke, rest to hard stop (hardware/cad/hexapotamaus-foot.sc). */
export const DEFAULT_FOOT_TRAVEL_MM = 10;
/** The foot touch switch lets go after this much travel (measured on the first print). */
export const DEFAULT_FOOT_TOUCH_TRAVEL_MM = 1;
/** The foot loaded switch presses after this much travel (estimated from the CAD). */
export const DEFAULT_FOOT_LOADED_TRAVEL_MM = 6.4;

/** The simulated leg's default chip ID: "514d" ("SM") then the leg position, e.g. 514d00000001. */
export function simulatedChipId(leg: LegPosition): ChipId {
  return `514d${leg.toString(16).padStart(8, "0")}`;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * A software stand-in for one leg and its leg controller, speaking the CAN
 * protocol in docs/protocol.md (version 0.3). It starts Uncalibrated, reporting
 * its actual joint angles, and moves only once its joint calibration has arrived.
 * Ready, it follows joint setpoints smoothly within each joint's allowed range;
 * after 100 ms without setpoints it holds until resumed; and a limit switch, a
 * servo error or an emergency stop faults it, torque off.
 *
 * It has no servos, so the calibration's mapping to servo angles changes nothing
 * here: only the allowed ranges matter.
 */
export function startSimulatedLeg(options: SimulatedLegOptions): SimulatedLeg {
  const { transport, clock } = options;
  const chipId = options.chipId ?? simulatedChipId(options.leg);
  const maxSpeed = (options.maxJointSpeedDegPerS ?? DEFAULT_MAX_JOINT_SPEED_DEG_PER_S) / 1000; // °/ms
  const controlPeriodMs = options.controlPeriodMs ?? 5;
  const footTouchTravel = options.footTouchTravelMm ?? DEFAULT_FOOT_TOUCH_TRAVEL_MM;
  const footLoadedTravel = options.footLoadedTravelMm ?? DEFAULT_FOOT_LOADED_TRAVEL_MM;

  let leg = options.leg;
  let state: LegState = LegState.Uncalibrated;
  let footTravel = 0;
  const limitSwitches: Record<Joint, boolean> = { coxa: false, femur: false, tibia: false };
  let stopFaultReports = () => {};

  // Read before move (ADR 0007): the first target is where the joints are.
  const angles: Mutable<JointAngles> = { coxa: 0, femur: 0, tibia: 0, ...options.initialAngles };
  const target: Mutable<JointAngles> = { ...angles };
  const speed: Record<Joint, number> = { coxa: 0, femur: 0, tibia: 0 };
  let setpointClamped = false;

  const calibration: Partial<Record<Joint, Omit<JointCalibration, "min" | "max">>> = {};
  const ranges: Partial<Record<Joint, { min: number; max: number }>> = {};

  let lastSequence: number | undefined;
  /** When the hold timer last restarted: an accepted setpoint, or entering Ready. */
  let lastSetpointAt = clock.now();
  let lastControlAt = clock.now();

  function stopHere(): void {
    for (const joint of JOINTS) {
      target[joint] = angles[joint];
      speed[joint] = 0;
    }
    setpointClamped = false;
  }

  /** Ready, following nothing yet: the next setpoint is taken whatever its sequence number. */
  function becomeReady(): void {
    state = LegState.Ready;
    stopHere();
    lastSequence = undefined;
    lastSetpointAt = clock.now();
  }

  function raiseFault(code: FaultCode, joint: Joint | undefined): void {
    if (state === LegState.Fault) return;
    state = LegState.Fault;
    stopHere(); // torque off: nothing drives the joints any more
    const report = () => transport.send(encodeFaultReport({ leg, fault: code, joint }));
    report();
    stopFaultReports = clock.setInterval(report, FAULT_REPORT_PERIOD_MS);
  }

  function reply(command: Exclude<Command["command"], "identify">, result: CommandResult): void {
    transport.send(encodeCommandReply({ leg, reply: "result", command, result }));
  }

  function sendIdentity(): void {
    transport.send(encodeCommandReply({ leg, reply: "identity", chipId, protocolVersion: PROTOCOL_VERSION }));
  }

  function onSetpoint(frame: CanFrame): void {
    let setpoint;
    try {
      setpoint = decodeJointSetpoint(frame);
    } catch (error) {
      if (error instanceof ProtocolError) return;
      throw error;
    }
    if (state !== LegState.Ready) return; // Uncalibrated, holding or faulted: never moves on a setpoint
    if (lastSequence !== undefined && !isNewerSequence(setpoint.sequence, lastSequence)) return;
    lastSequence = setpoint.sequence;
    lastSetpointAt = clock.now();
    setpointClamped = false;
    for (const joint of JOINTS) {
      const { min, max } = ranges[joint]!;
      const wanted = setpoint.angles[joint];
      target[joint] = Math.min(max, Math.max(min, wanted));
      if (target[joint] !== wanted) setpointClamped = true;
      // Arrive about one setpoint period from now, but never faster than the joint can go.
      speed[joint] = Math.min(maxSpeed, Math.abs(target[joint] - angles[joint]) / SETPOINT_PERIOD_MS);
    }
  }

  function onCommand(frame: CanFrame): void {
    let decoded;
    try {
      decoded = decodeCommand(frame);
    } catch (error) {
      if (error instanceof ProtocolError) return;
      throw error;
    }
    const { to, command } = decoded;
    if (to !== leg && to !== BROADCAST_NODE) return;
    switch (command.command) {
      case "identify":
        sendIdentity();
        return;
      case "resume":
        if (state === LegState.Hold) becomeReady();
        reply("resume", state === LegState.Ready ? CommandResult.Ok : CommandResult.WrongState);
        return;
      case "setLegPosition":
        if (command.chipId !== chipId) return;
        leg = command.newLeg;
        reply("setLegPosition", CommandResult.Ok);
        return;
      case "jointCalibration":
      case "jointRange": {
        if (to === BROADCAST_NODE) return; // a calibration is only ever for one leg
        if (state !== LegState.Uncalibrated) return reply(command.command, CommandResult.WrongState);
        if (command.command === "jointRange") {
          if (command.min > command.max) return reply(command.command, CommandResult.BadValue);
          ranges[command.joint] = { min: command.min, max: command.max };
        } else {
          const { servoId, direction, offset, scale } = command;
          calibration[command.joint] = { servoId, direction, offset, scale };
        }
        reply(command.command, CommandResult.Ok);
        if (JOINTS.every((j) => calibration[j] && ranges[j])) onCalibrated();
        return;
      }
    }
  }

  /** ADR 0007, rule 4: a joint the calibration puts outside its allowed range needs a person, not a move. */
  function onCalibrated(): void {
    const outside = JOINTS.find((j) => angles[j] < ranges[j]!.min || angles[j] > ranges[j]!.max);
    if (outside) raiseFault(FaultCode.JointOutOfRange, outside);
    else becomeReady();
  }

  function onFrame(frame: CanFrame): void {
    if (isEmergencyStop(frame)) return raiseFault(FaultCode.EmergencyStop, undefined);
    const { functionCode, node } = parseCanId(frame.id);
    if (functionCode === FunctionCode.JointSetpoint && node === leg) onSetpoint(frame);
    else if (functionCode === FunctionCode.Command) onCommand(frame);
  }

  function control(): void {
    const now = clock.now();
    const dt = now - lastControlAt;
    lastControlAt = now;
    if (state === LegState.Ready && now - lastSetpointAt >= HOLD_AFTER_MS) {
      state = LegState.Hold;
      stopHere();
    }
    for (const joint of JOINTS) {
      const remaining = target[joint] - angles[joint];
      const step = speed[joint] * dt;
      angles[joint] = Math.abs(remaining) <= step ? target[joint] : angles[joint] + Math.sign(remaining) * step;
    }
  }

  function reportStatus(): void {
    transport.send(
      encodeLegStatus({
        leg,
        angles,
        state,
        switches: {
          coxaLimit: limitSwitches.coxa,
          femurLimit: limitSwitches.femur,
          tibiaLimit: limitSwitches.tibia,
          footTouch: footTravel >= footTouchTravel,
          footLoaded: footTravel >= footLoadedTravel,
        },
        setpointClamped,
      }),
    );
  }

  const unsubscribe = transport.onFrame(onFrame);
  const stopControl = clock.setInterval(control, controlPeriodMs);
  const stopStatus = clock.setInterval(reportStatus, STATUS_PERIOD_MS);
  sendIdentity(); // announce the chip ID on connecting

  return {
    get leg() {
      return leg;
    },
    chipId,
    setFootTravel(travelMm) {
      if (!(travelMm >= 0 && travelMm <= DEFAULT_FOOT_TRAVEL_MM)) {
        throw new RangeError(`foot travel ${travelMm} mm is outside 0–${DEFAULT_FOOT_TRAVEL_MM} mm`);
      }
      footTravel = travelMm;
    },
    setLimitSwitch(joint, tripped) {
      limitSwitches[joint] = tripped;
      if (tripped) raiseFault(FaultCode.LimitSwitch, joint);
    },
    injectServoError(joint, error) {
      raiseFault(error === "overTemperature" ? FaultCode.OverTemperature : FaultCode.Stall, joint);
    },
    stop() {
      stopFaultReports();
      stopStatus();
      stopControl();
      unsubscribe();
      transport.close();
    },
  };
}
