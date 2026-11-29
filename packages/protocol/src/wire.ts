// Encoding helpers shared by the frame codecs. Internal to the protocol package.

import type { CanFrame } from "./frame.ts";
import { isLegPosition, parseCanId, type LegPosition } from "./ids.ts";

/** A frame with a known ID that breaks the protocol spec. Receivers ignore such frames. */
export class ProtocolError extends Error {
  override name = "ProtocolError";
}

/** Joint angles in degrees, always in this order on the wire. */
export interface JointAngles {
  readonly coxa: number;
  readonly femur: number;
  readonly tibia: number;
}

/** The joints, in wire order. */
export const JOINTS = ["coxa", "femur", "tibia"] as const;
export type Joint = (typeof JOINTS)[number];

const ANGLE_STEPS_PER_DEG = 100;
const MAX_RAW_ANGLE = 32_767;
const RESERVED_RAW_ANGLE = -32_768;
export const MAX_JOINT_ANGLE_DEG = MAX_RAW_ANGLE / ANGLE_STEPS_PER_DEG;

/** Checks a frame's function and length, and returns the leg position it is from or to. */
export function expectLegFrame(frame: CanFrame, functionCode: number, name: string, length: number | readonly number[]): LegPosition {
  const { functionCode: actual, node } = parseCanId(frame.id);
  if (actual !== functionCode || !isLegPosition(node)) {
    throw new ProtocolError(`ID 0x${frame.id.toString(16).padStart(3, "0")} is not a ${name} frame`);
  }
  expectLength(frame, name, length);
  return node;
}

export function expectLength(frame: CanFrame, name: string, length: number | readonly number[]): void {
  const lengths = typeof length === "number" ? [length] : length;
  if (!lengths.includes(frame.data.length)) {
    throw new ProtocolError(`${name} frame has ${frame.data.length} data bytes, expected ${lengths.join(" or ")}`);
  }
}

export function viewOf(frame: CanFrame): DataView {
  return new DataView(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
}

export function encodeAngle(name: string, degrees: number): number {
  const raw = Math.round(degrees * ANGLE_STEPS_PER_DEG);
  if (!Number.isFinite(raw) || raw > MAX_RAW_ANGLE || raw < -MAX_RAW_ANGLE) {
    throw new RangeError(`${name} angle ${degrees}° is outside ±${MAX_JOINT_ANGLE_DEG}°`);
  }
  return raw;
}

export function decodeAngle(name: string, raw: number): number {
  if (raw === RESERVED_RAW_ANGLE) throw new ProtocolError(`${name} angle uses the reserved value 0x8000`);
  return raw / ANGLE_STEPS_PER_DEG;
}

export function writeAngle(view: DataView, offset: number, name: string, degrees: number): void {
  view.setInt16(offset, encodeAngle(name, degrees), true);
}

export function readAngle(view: DataView, offset: number, name: string): number {
  return decodeAngle(name, view.getInt16(offset, true));
}

export function writeAngles(view: DataView, angles: JointAngles): void {
  JOINTS.forEach((joint, i) => writeAngle(view, 2 * i, `${joint} joint`, angles[joint]));
}

export function readAngles(view: DataView): JointAngles {
  const [coxa, femur, tibia] = JOINTS.map((joint, i) => readAngle(view, 2 * i, `${joint} joint`)) as [number, number, number];
  return { coxa, femur, tibia };
}

/** The wire number of a joint: 0 coxa, 1 femur, 2 tibia. */
export function jointIndex(joint: Joint): number {
  const index = JOINTS.indexOf(joint);
  if (index < 0) throw new RangeError(`${String(joint)} is not a joint`);
  return index;
}

/** The joint with wire number `index`, or undefined. */
export function jointAt(index: number): Joint | undefined {
  return JOINTS[index];
}
