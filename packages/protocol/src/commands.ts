// Emergency stop, fault reports, commands and command replies (docs/protocol.md, version 0.3).

import type { CanFrame } from "./frame.ts";
import { BROADCAST_NODE, FunctionCode, assertLegPosition, canId, isLegPosition, parseCanId, type LegPosition } from "./ids.ts";
import { PROTOCOL_VERSION } from "./timing.ts";
import {
  JOINTS,
  ProtocolError,
  expectLegFrame,
  expectLength,
  jointAt,
  jointIndex,
  readAngle,
  viewOf,
  writeAngle,
  type Joint,
} from "./wire.ts";

// ---------------------------------------------------------------- chip ID

/**
 * A leg controller's chip ID: its 48-bit factory MAC address, as 12 lowercase hex
 * digits, e.g. "514d00000001". On the wire, its six bytes in the order written.
 */
export type ChipId = string;

export function isChipId(value: unknown): value is ChipId {
  return typeof value === "string" && /^[0-9a-f]{12}$/.test(value);
}

function writeChipId(data: Uint8Array, offset: number, chipId: ChipId): void {
  if (!isChipId(chipId)) throw new RangeError(`chip ID ${JSON.stringify(chipId)} is not 12 lowercase hex digits`);
  for (let i = 0; i < 6; i++) data[offset + i] = Number.parseInt(chipId.slice(2 * i, 2 * i + 2), 16);
}

function readChipId(data: Uint8Array, offset: number): ChipId {
  return [...data.subarray(offset, offset + 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------- emergency stop

const EMERGENCY_STOP_ID = canId(FunctionCode.EmergencyStop, BROADCAST_NODE);

/** The emergency stop: ID 0x000, no data. Every leg faults on it. */
export function encodeEmergencyStop(): CanFrame {
  return { id: EMERGENCY_STOP_ID, data: new Uint8Array(0) };
}

/** True for any frame with the emergency stop's ID, whatever its data: a stop is never ignored as malformed. */
export function isEmergencyStop(frame: CanFrame): boolean {
  return frame.id === EMERGENCY_STOP_ID;
}

// ---------------------------------------------------------------- fault reports

export const FaultCode = {
  EmergencyStop: 1,
  LimitSwitch: 2,
  OverTemperature: 3,
  Stall: 4,
  JointOutOfRange: 5,
  ServoNotAnswering: 6,
} as const;
export type FaultCode = (typeof FaultCode)[keyof typeof FaultCode];
export type FaultName = keyof typeof FaultCode;

export function faultName(fault: FaultCode): FaultName {
  const entry = Object.entries(FaultCode).find(([, value]) => value === fault);
  if (!entry) throw new RangeError(`fault ${fault} is not defined`);
  return entry[0] as FaultName;
}

function isFaultCode(value: number): value is FaultCode {
  return Object.values(FaultCode).includes(value as FaultCode);
}

export interface FaultReport {
  readonly leg: LegPosition;
  readonly fault: FaultCode;
  /** The joint at fault, or undefined for a fault of the whole leg (an emergency stop). */
  readonly joint: Joint | undefined;
}

const NO_JOINT = 0xff;

export function faultReportId(leg: LegPosition): number {
  assertLegPosition(leg);
  return canId(FunctionCode.FaultReport, leg);
}

export function encodeFaultReport(report: FaultReport): CanFrame {
  if (!isFaultCode(report.fault)) throw new RangeError(`fault ${report.fault} is not defined`);
  const joint = report.joint === undefined ? NO_JOINT : jointIndex(report.joint);
  return { id: faultReportId(report.leg), data: Uint8Array.of(report.fault, joint) };
}

export function decodeFaultReport(frame: CanFrame): FaultReport {
  const leg = expectLegFrame(frame, FunctionCode.FaultReport, "fault report", 2);
  const [fault, jointByte] = frame.data as unknown as [number, number];
  if (!isFaultCode(fault)) throw new ProtocolError(`fault report has reserved fault ${fault}`);
  const joint = jointByte === NO_JOINT ? undefined : jointAt(jointByte);
  if (jointByte !== NO_JOINT && joint === undefined) throw new ProtocolError(`fault report has reserved joint ${jointByte}`);
  return { leg, fault, joint };
}

// ---------------------------------------------------------------- commands

export const CommandCode = {
  Resume: 0x01,
  SetLegPosition: 0x02,
  JointCalibration: 0x03,
  JointRange: 0x04,
  Identify: 0x05,
} as const;
export type CommandCode = (typeof CommandCode)[keyof typeof CommandCode];

export type Command =
  /** Hold → Ready: follow setpoints again, starting from where the leg is. */
  | { readonly command: "resume" }
  /** Asks for an identity reply. */
  | { readonly command: "identify" }
  /** Moves the leg with this chip ID to `newLeg` (its CAN node), and stores it. */
  | { readonly command: "setLegPosition"; readonly newLeg: LegPosition; readonly chipId: ChipId }
  /** One joint's mapping to its servo: servo angle = direction × scale × joint angle + offset. */
  | {
      readonly command: "jointCalibration";
      readonly joint: Joint;
      readonly servoId: number;
      readonly direction: 1 | -1;
      /** Degrees. */
      readonly offset: number;
      readonly scale: number;
    }
  /** One joint's allowed range, in degrees, inclusive. */
  | { readonly command: "jointRange"; readonly joint: Joint; readonly min: number; readonly max: number };

export type CommandName = Command["command"];

const COMMAND_CODES: Record<CommandName, CommandCode> = {
  resume: CommandCode.Resume,
  setLegPosition: CommandCode.SetLegPosition,
  jointCalibration: CommandCode.JointCalibration,
  jointRange: CommandCode.JointRange,
  identify: CommandCode.Identify,
};

function commandNameOf(code: number): CommandName | undefined {
  return (Object.keys(COMMAND_CODES) as CommandName[]).find((name) => COMMAND_CODES[name] === code);
}

/** A command and where it was sent: a leg, or 0 for every leg. */
export interface DecodedCommand {
  readonly to: LegPosition | typeof BROADCAST_NODE;
  readonly command: Command;
}

const SCALE_STEPS = 10_000;

export function commandId(to: LegPosition | typeof BROADCAST_NODE): number {
  if (to !== BROADCAST_NODE) assertLegPosition(to);
  return canId(FunctionCode.Command, to);
}

export function encodeCommand(to: LegPosition | typeof BROADCAST_NODE, command: Command): CanFrame {
  const id = commandId(to);
  const code = COMMAND_CODES[command.command];
  switch (command.command) {
    case "resume":
    case "identify":
      return { id, data: Uint8Array.of(code) };
    case "setLegPosition": {
      assertLegPosition(command.newLeg);
      const data = Uint8Array.of(code, command.newLeg, 0, 0, 0, 0, 0, 0);
      writeChipId(data, 2, command.chipId);
      return { id, data };
    }
    case "jointCalibration": {
      const { servoId, direction, offset, scale } = command;
      if (!Number.isInteger(servoId) || servoId < 0 || servoId > 0xff) throw new RangeError(`servo ID ${servoId} is not 0–255`);
      if (direction !== 1 && direction !== -1) throw new RangeError(`direction ${direction} is not 1 or −1`);
      const rawScale = Math.round(scale * SCALE_STEPS);
      if (!(rawScale >= 1 && rawScale <= 0xffff)) throw new RangeError(`scale ${scale} is not 0.0001–6.5535`);
      const data = new Uint8Array(8);
      const view = new DataView(data.buffer);
      view.setUint8(0, code);
      view.setUint8(1, jointIndex(command.joint));
      view.setUint8(2, servoId);
      view.setInt8(3, direction);
      writeAngle(view, 4, "offset", offset);
      view.setUint16(6, rawScale, true);
      return { id, data };
    }
    case "jointRange": {
      const data = new Uint8Array(6);
      const view = new DataView(data.buffer);
      view.setUint8(0, code);
      view.setUint8(1, jointIndex(command.joint));
      writeAngle(view, 2, "range min", command.min);
      writeAngle(view, 4, "range max", command.max);
      return { id, data };
    }
  }
}

export function decodeCommand(frame: CanFrame): DecodedCommand {
  const { functionCode, node } = parseCanId(frame.id);
  if (functionCode !== FunctionCode.Command || !(node === BROADCAST_NODE || isLegPosition(node))) {
    throw new ProtocolError(`ID 0x${frame.id.toString(16).padStart(3, "0")} is not a command frame`);
  }
  if (frame.data.length === 0) throw new ProtocolError("command frame has no command code");
  const name = commandNameOf(frame.data[0]!);
  const view = viewOf(frame);
  const to = node;
  switch (name) {
    case "resume":
    case "identify":
      expectLength(frame, name, 1);
      return { to, command: { command: name } };
    case "setLegPosition": {
      expectLength(frame, name, 8);
      const newLeg = view.getUint8(1);
      if (!isLegPosition(newLeg)) throw new ProtocolError(`set leg position has reserved leg position ${newLeg}`);
      return { to, command: { command: name, newLeg, chipId: readChipId(frame.data, 2) } };
    }
    case "jointCalibration": {
      expectLength(frame, name, 8);
      const joint = readJoint(view);
      const direction = view.getInt8(3);
      if (direction !== 1 && direction !== -1) throw new ProtocolError(`joint calibration has reserved direction ${direction}`);
      const rawScale = view.getUint16(6, true);
      if (rawScale === 0) throw new ProtocolError("joint calibration has the reserved scale 0");
      return {
        to,
        command: { command: name, joint, servoId: view.getUint8(2), direction, offset: readAngle(view, 4, "offset"), scale: rawScale / SCALE_STEPS },
      };
    }
    case "jointRange": {
      expectLength(frame, name, 6);
      return { to, command: { command: name, joint: readJoint(view), min: readAngle(view, 2, "range min"), max: readAngle(view, 4, "range max") } };
    }
    default:
      throw new ProtocolError(`command frame has reserved command code ${frame.data[0]}`);
  }
}

function readJoint(view: DataView): Joint {
  const joint = jointAt(view.getUint8(1));
  if (!joint) throw new ProtocolError(`command has reserved joint ${view.getUint8(1)}`);
  return joint;
}

// ---------------------------------------------------------------- joint calibration

/** One joint's calibration: its servo, the mapping to that servo's angle, and its allowed range. */
export interface JointCalibration {
  readonly servoId: number;
  readonly direction: 1 | -1;
  /** Degrees: servo angle = direction × scale × joint angle + offset. */
  readonly offset: number;
  readonly scale: number;
  /** The joint's allowed range, in degrees, inclusive. */
  readonly min: number;
  readonly max: number;
}

export type LegCalibration = Readonly<Record<Joint, JointCalibration>>;

/** The commands that upload a joint calibration: per joint, its calibration then its range. */
export function calibrationCommands(calibration: LegCalibration): Command[] {
  return JOINTS.flatMap((joint): Command[] => {
    const { servoId, direction, offset, scale, min, max } = calibration[joint];
    return [
      { command: "jointCalibration", joint, servoId, direction, offset, scale },
      { command: "jointRange", joint, min, max },
    ];
  });
}

// ---------------------------------------------------------------- command replies

export const CommandResult = {
  Ok: 0,
  /** The leg can't do this in its current state (e.g. calibration while not Uncalibrated). */
  WrongState: 1,
  /** A value the leg can't use (e.g. a range with min above max). */
  BadValue: 2,
} as const;
export type CommandResult = (typeof CommandResult)[keyof typeof CommandResult];

export type CommandReply =
  | {
      readonly leg: LegPosition;
      readonly reply: "result";
      readonly command: Exclude<CommandName, "identify">;
      readonly result: CommandResult;
    }
  | {
      readonly leg: LegPosition;
      readonly reply: "identity";
      readonly chipId: ChipId;
      /** The protocol version the leg speaks, e.g. "0.3". */
      readonly protocolVersion: string;
    };

export function commandReplyId(leg: LegPosition): number {
  assertLegPosition(leg);
  return canId(FunctionCode.CommandReply, leg);
}

export function encodeCommandReply(reply: CommandReply): CanFrame {
  const id = commandReplyId(reply.leg);
  if (reply.reply === "identity") {
    const minor = /^0\.(\d+)$/.exec(reply.protocolVersion);
    if (!minor || Number(minor[1]) > 0xff) throw new RangeError(`protocol version ${reply.protocolVersion} is not 0.0–0.255`);
    const data = Uint8Array.of(CommandCode.Identify, 0, 0, 0, 0, 0, 0, Number(minor[1]));
    writeChipId(data, 1, reply.chipId);
    return { id, data };
  }
  if (!Object.values(CommandResult).includes(reply.result)) throw new RangeError(`command result ${reply.result} is not defined`);
  return { id, data: Uint8Array.of(COMMAND_CODES[reply.command], reply.result) };
}

export function decodeCommandReply(frame: CanFrame): CommandReply {
  const leg = expectLegFrame(frame, FunctionCode.CommandReply, "command reply", [2, 8]);
  const name = commandNameOf(frame.data[0]!);
  if (name === "identify") {
    expectLength(frame, "identity reply", 8);
    return { leg, reply: "identity", chipId: readChipId(frame.data, 1), protocolVersion: `0.${frame.data[7]}` };
  }
  if (!name) throw new ProtocolError(`command reply has reserved command code ${frame.data[0]}`);
  expectLength(frame, "command reply", 2);
  const result = frame.data[1]!;
  if (!Object.values(CommandResult).includes(result as CommandResult)) throw new ProtocolError(`command reply has reserved result ${result}`);
  return { leg, reply: "result", command: name, result: result as CommandResult };
}
