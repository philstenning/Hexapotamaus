import type { CanFrame } from "./frame.ts";
import { FunctionCode, assertLegPosition, canId, isLegPosition, parseCanId, BROADCAST_NODE, type LegPosition } from "./ids.ts";
import {
  decodeCommand,
  decodeCommandReply,
  decodeFaultReport,
  type CommandReply,
  type DecodedCommand,
  type FaultReport,
} from "./commands.ts";
import { ProtocolError, expectLegFrame, readAngles, viewOf, writeAngles, type JointAngles } from "./wire.ts";

export { ProtocolError, JOINTS, MAX_JOINT_ANGLE_DEG, type Joint, type JointAngles } from "./wire.ts";

export interface JointSetpoint {
  readonly leg: LegPosition;
  readonly angles: JointAngles;
  /** 0–65535, wrapping. */
  readonly sequence: number;
}

export const LegState = {
  Uncalibrated: 0,
  Ready: 1,
  Hold: 2,
  Fault: 3,
} as const;
export type LegState = (typeof LegState)[keyof typeof LegState];
export type LegStateName = keyof typeof LegState;

/** The leg state's name, e.g. "Ready". */
export function legStateName(state: LegState): LegStateName {
  const entry = Object.entries(LegState).find(([, value]) => value === state);
  if (!entry) throw new RangeError(`leg state ${state} is not defined`);
  return entry[0] as LegStateName;
}

export interface SwitchStates {
  readonly coxaLimit: boolean;
  readonly femurLimit: boolean;
  readonly tibiaLimit: boolean;
  /** The foot is touching something: its touch switch has let go. Defines the foot's position. */
  readonly footTouch: boolean;
  /** The foot is bearing nearly full load: its plunger is close to the hard stop. */
  readonly footLoaded: boolean;
}

export interface LegStatus {
  readonly leg: LegPosition;
  /** The leg's actual joint angles. */
  readonly angles: JointAngles;
  readonly state: LegState;
  readonly switches: SwitchStates;
  /** The leg is following a setpoint it clamped into the joints' allowed ranges. */
  readonly setpointClamped: boolean;
}

export type Message =
  | { kind: "emergencyStop" }
  | ({ kind: "faultReport" } & FaultReport)
  | ({ kind: "jointSetpoint" } & JointSetpoint)
  | ({ kind: "legStatus" } & LegStatus)
  | ({ kind: "command" } & DecodedCommand)
  | ({ kind: "commandReply" } & CommandReply);

export const SEQUENCE_MODULUS = 0x1_0000;
const FRAME_LENGTH = 8;

export function jointSetpointId(leg: LegPosition): number {
  assertLegPosition(leg);
  return canId(FunctionCode.JointSetpoint, leg);
}

export function statusId(leg: LegPosition): number {
  assertLegPosition(leg);
  return canId(FunctionCode.Status, leg);
}

export function nextSequence(sequence: number): number {
  return (sequence + 1) % SEQUENCE_MODULUS;
}

/** Serial number arithmetic: true when `candidate` is 1–32767 steps after `last`, modulo 65536. */
export function isNewerSequence(candidate: number, last: number): boolean {
  const diff = (candidate - last + SEQUENCE_MODULUS) % SEQUENCE_MODULUS;
  return diff >= 1 && diff < SEQUENCE_MODULUS / 2;
}

export function encodeJointSetpoint(setpoint: JointSetpoint): CanFrame {
  const { sequence } = setpoint;
  if (!Number.isInteger(sequence) || sequence < 0 || sequence >= SEQUENCE_MODULUS) {
    throw new RangeError(`sequence number ${sequence} is not 0–65535`);
  }
  const data = new Uint8Array(FRAME_LENGTH);
  const view = new DataView(data.buffer);
  writeAngles(view, setpoint.angles);
  view.setUint16(6, sequence, true);
  return { id: jointSetpointId(setpoint.leg), data };
}

export function decodeJointSetpoint(frame: CanFrame): JointSetpoint {
  const leg = expectLegFrame(frame, FunctionCode.JointSetpoint, "joint setpoint", FRAME_LENGTH);
  const view = viewOf(frame);
  return { leg, angles: readAngles(view), sequence: view.getUint16(6, true) };
}

export function encodeLegStatus(status: LegStatus): CanFrame {
  const data = new Uint8Array(FRAME_LENGTH);
  const view = new DataView(data.buffer);
  writeAngles(view, status.angles);
  if (!isLegState(status.state)) throw new RangeError(`leg state ${status.state} is not defined`);
  view.setUint8(6, status.state);
  const { coxaLimit, femurLimit, tibiaLimit, footTouch, footLoaded } = status.switches;
  view.setUint8(
    7,
    (+coxaLimit << 0) |
      (+femurLimit << 1) |
      (+tibiaLimit << 2) |
      (+footTouch << 3) |
      (+footLoaded << 4) |
      (+status.setpointClamped << 5),
  );
  return { id: statusId(status.leg), data };
}

export function decodeLegStatus(frame: CanFrame): LegStatus {
  const leg = expectLegFrame(frame, FunctionCode.Status, "status", FRAME_LENGTH);
  const view = viewOf(frame);
  const state = view.getUint8(6);
  if (!isLegState(state)) throw new ProtocolError(`status frame has reserved leg state ${state}`);
  const bits = view.getUint8(7);
  return {
    leg,
    angles: readAngles(view),
    state,
    switches: {
      coxaLimit: (bits & 0b0001) !== 0,
      femurLimit: (bits & 0b0010) !== 0,
      tibiaLimit: (bits & 0b0100) !== 0,
      footTouch: (bits & 0b0_1000) !== 0,
      footLoaded: (bits & 0b1_0000) !== 0,
    },
    setpointClamped: (bits & 0b10_0000) !== 0,
  };
}

/**
 * Decodes any frame this protocol version defines. Returns undefined for IDs
 * it doesn't define, and throws ProtocolError for a malformed frame with a
 * known ID.
 */
export function decodeFrame(frame: CanFrame): Message | undefined {
  const { functionCode, node } = parseCanId(frame.id);
  if (functionCode === FunctionCode.EmergencyStop) return node === BROADCAST_NODE ? { kind: "emergencyStop" } : undefined;
  if (functionCode === FunctionCode.Command && node === BROADCAST_NODE) return { kind: "command", ...decodeCommand(frame) };
  if (!isLegPosition(node)) return undefined;
  switch (functionCode) {
    case FunctionCode.FaultReport:
      return { kind: "faultReport", ...decodeFaultReport(frame) };
    case FunctionCode.JointSetpoint:
      return { kind: "jointSetpoint", ...decodeJointSetpoint(frame) };
    case FunctionCode.Status:
      return { kind: "legStatus", ...decodeLegStatus(frame) };
    case FunctionCode.Command:
      return { kind: "command", ...decodeCommand(frame) };
    case FunctionCode.CommandReply:
      return { kind: "commandReply", ...decodeCommandReply(frame) };
    default:
      return undefined;
  }
}

function isLegState(value: number): value is LegState {
  return Number.isInteger(value) && value >= LegState.Uncalibrated && value <= LegState.Fault;
}
