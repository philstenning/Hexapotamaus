export type JointName = "coxa" | "femur" | "tibia";

/** A joint's allowed range of joint angles, in degrees, inclusive. */
export interface JointRange {
  readonly min: number;
  readonly max: number;
}

/**
 * Each joint's allowed range, in the joint angle convention of docs/kinematics.md.
 * It is configuration, not code: the leg's printed parts and limit switches decide it.
 */
export type JointRanges = Readonly<Record<JointName, JointRange>>;

export const JOINT_NAMES: readonly JointName[] = ["coxa", "femur", "tibia"];

/**
 * Checks that `value` is a usable set of joint ranges (for example, one read from a
 * JSON config file) and returns it. Throws a TypeError naming the first bad joint.
 */
export function parseJointRanges(value: unknown): JointRanges {
  if (typeof value !== "object" || value === null) throw new TypeError("joint ranges must be an object");
  const record = value as Record<string, unknown>;
  const range = (joint: JointName): JointRange => {
    const r = record[joint] as Record<string, unknown> | null | undefined;
    const min = r?.min;
    const max = r?.max;
    const isAngle = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 180;
    if (typeof r !== "object" || r === null || !isAngle(min) || !isAngle(max) || min > max) {
      throw new TypeError(`joint range ${joint} must be { min, max } in degrees, −180 ≤ min ≤ max ≤ 180, not ${JSON.stringify(r)}`);
    }
    return { min, max };
  };
  return { coxa: range("coxa"), femur: range("femur"), tibia: range("tibia") };
}
