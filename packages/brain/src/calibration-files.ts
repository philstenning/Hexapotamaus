import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { JOINTS, MAX_JOINT_ANGLE_DEG, isChipId, isLegPosition, type Joint, type JointCalibration } from "@hexapotamaus/protocol";
import type { CalibrationLookup, CalibrationRecord } from "./leg-session.ts";

/**
 * Checks that `value` is a leg's calibration record, as kept in a calibration file,
 * and returns it. Throws a TypeError naming the first bad field.
 */
export function parseCalibrationRecord(value: unknown): CalibrationRecord {
  if (typeof value !== "object" || value === null) throw new TypeError("a calibration must be an object");
  const record = value as Record<string, unknown>;
  if (!isChipId(record.chipId)) throw new TypeError(`chip ID must be 12 lowercase hex digits, not ${JSON.stringify(record.chipId)}`);
  if (typeof record.leg !== "number" || !isLegPosition(record.leg)) throw new TypeError(`leg must be 1–6, not ${JSON.stringify(record.leg)}`);
  const joints = record.joints as Record<string, unknown> | null | undefined;
  if (typeof joints !== "object" || joints === null) throw new TypeError("joints must be an object");
  const parsed = Object.fromEntries(JOINTS.map((joint) => [joint, parseJoint(joint, joints[joint])])) as Record<Joint, JointCalibration>;
  return { chipId: record.chipId, leg: record.leg, joints: parsed };
}

function parseJoint(joint: Joint, value: unknown): JointCalibration {
  if (typeof value !== "object" || value === null) throw new TypeError(`joint ${joint} is missing`);
  const { servoId, direction, offset, scale, min, max } = value as Record<string, unknown>;
  const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const fail = (what: string, got: unknown): never => {
    throw new TypeError(`joint ${joint}: ${what}, not ${JSON.stringify(got)}`);
  };
  if (!Number.isInteger(servoId) || (servoId as number) < 0 || (servoId as number) > 255) fail("servo ID must be 0–255", servoId);
  if (direction !== 1 && direction !== -1) fail("direction must be 1 or −1", direction);
  if (!finite(offset) || Math.abs(offset) > MAX_JOINT_ANGLE_DEG) fail(`offset must be degrees within ±${MAX_JOINT_ANGLE_DEG}`, offset);
  if (!finite(scale) || scale <= 0 || scale > 6.5535) fail("scale must be above 0 and at most 6.5535", scale);
  // ±180° as config/joint-ranges.json: a joint angle beyond half a turn isn't a range, it's a mistake.
  if (!finite(min) || !finite(max) || min > max || Math.abs(min) > 180 || Math.abs(max) > 180) {
    fail("range must be min ≤ max, within ±180°", { min, max });
  }
  return { servoId: servoId as number, direction: direction as 1 | -1, offset: offset as number, scale: scale as number, min: min as number, max: max as number };
}

/**
 * Looks calibrations up in a directory with one file per leg controller, named by its
 * chip ID: `<dir>/514d00000001.json`. A missing file means no calibration; a file that
 * can't be read or checked, or is for another chip, is an error.
 */
export function calibrationDirectory(dir: string): CalibrationLookup {
  return async (chipId) => {
    const file = join(dir, `${chipId}.json`);
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    let record: CalibrationRecord;
    try {
      record = parseCalibrationRecord(JSON.parse(text));
    } catch (error) {
      throw new Error(`${file}: ${(error as Error).message}`);
    }
    if (record.chipId !== chipId) throw new Error(`${file} is the calibration for leg controller ${record.chipId}`);
    return record;
  };
}
