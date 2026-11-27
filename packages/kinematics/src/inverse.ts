import type { JointAngles } from "./forward.ts";
import type { LegGeometry, Point3 } from "./geometry.ts";
import { JOINT_NAMES, type JointName, type JointRanges } from "./joint-ranges.ts";

/** Why a foot target can't be reached. */
export type UnreachableReason =
  /** Further from the femur joint than the straightened femur and tibia reach. */
  | "tooFar"
  /** Closer to the femur joint than the femur and tibia can fold. */
  | "tooClose"
  /** On the coxa joint's axis, where every coxa angle reaches it and none is the answer. */
  | "onCoxaAxis"
  /** Geometrically reachable, but only with a joint outside its allowed range. */
  | "outsideJointRange"
  /** A coordinate is NaN or infinite. */
  | "notFinite";

export type InverseKinematicsResult =
  | { readonly ok: true; readonly angles: JointAngles }
  | {
      readonly ok: false;
      readonly reason: UnreachableReason;
      /** For "outsideJointRange": the first joint the target would push out of range. */
      readonly joint?: JointName;
      /** A sentence for a person, naming the target and what's wrong. */
      readonly message: string;
    };

const DEG_PER_RAD = 180 / Math.PI;
/**
 * Slack for floating-point error, so a point forward kinematics put exactly at full
 * reach or a joint exactly at the end of its range still counts as reachable.
 */
const LENGTH_TOLERANCE_MM = 1e-6;
const ANGLE_TOLERANCE_DEG = 1e-6;

/** An angle in degrees, brought into (−180°, 180°]. */
function wrap(degrees: number): number {
  const wrapped = degrees - 360 * Math.ceil((degrees - 180) / 360);
  return wrapped === -180 ? 180 : wrapped;
}

const format = (n: number) => `${Number(n.toFixed(2))}`;
const formatPoint = (p: Point3) => `(${format(p.x)}, ${format(p.y)}, ${format(p.z)}) mm`;

/**
 * Inverse kinematics: the joint angles that put the foot at `target`, in the leg's
 * frame (see docs/kinematics.md), with every joint inside `ranges`.
 *
 * It never substitutes a nearby or "safe" answer: a target it can't reach exactly comes
 * back as an explicit error with the reason. The angles are full precision; rounding to
 * the protocol's 0.01° happens only when a setpoint is encoded.
 *
 * Most targets have up to four solutions: the coxa pointing at the target or away from
 * it, each with the knee bent down or up. It prefers the coxa pointing at the target and
 * the knee bent down, and returns the first solution inside the joint ranges. When there
 * is none, the error describes the preferred solution's problem.
 */
export function inverseKinematics(geometry: LegGeometry, ranges: JointRanges, target: Point3): InverseKinematicsResult {
  const where = formatPoint(target);
  if (![target.x, target.y, target.z].every(Number.isFinite)) {
    return { ok: false, reason: "notFinite", message: `foot target ${where} is not a finite point` };
  }
  const rho = Math.hypot(target.x, target.y);
  if (rho < LENGTH_TOLERANCE_MM) {
    return { ok: false, reason: "onCoxaAxis", message: `foot target ${where} is on the coxa joint's axis` };
  }

  const { femur, tibia } = geometry;
  const yaw = Math.atan2(target.y, target.x) * DEG_PER_RAD;
  let preferredFailure: InverseKinematicsResult | undefined;

  // The coxa pointing at the target, then away from it (the femur reaching back over the coxa).
  for (const [coxa, r] of [
    [yaw, rho - geometry.coxa],
    [yaw + 180, -rho - geometry.coxa],
  ] as const) {
    // In the coxa's vertical plane, from the femur joint: the knee bend from the law of cosines.
    const reach = Math.hypot(r, target.z);
    if (reach > femur + tibia + LENGTH_TOLERANCE_MM) {
      preferredFailure ??= {
        ok: false,
        reason: "tooFar",
        message: `foot target ${where} is ${format(reach)} mm from the femur joint, beyond the leg's ${format(femur + tibia)} mm reach`,
      };
      continue;
    }
    if (reach < Math.abs(femur - tibia) - LENGTH_TOLERANCE_MM) {
      preferredFailure ??= {
        ok: false,
        reason: "tooClose",
        message: `foot target ${where} is ${format(reach)} mm from the femur joint, closer than the folded leg's ${format(Math.abs(femur - tibia))} mm`,
      };
      continue;
    }
    const cosBend = (reach * reach - femur * femur - tibia * tibia) / (2 * femur * tibia);
    const bendDown = Math.acos(Math.min(1, Math.max(-1, cosBend)));

    for (const bend of [bendDown, -bendDown]) {
      const elevation = Math.atan2(target.z, r) + Math.atan2(tibia * Math.sin(bend), femur + tibia * Math.cos(bend));
      const angles: JointAngles = {
        coxa: wrap(coxa),
        femur: wrap(elevation * DEG_PER_RAD),
        tibia: wrap(bend * DEG_PER_RAD - geometry.tibiaOffset),
      };
      const outside = JOINT_NAMES.find(
        (joint) => angles[joint] < ranges[joint].min - ANGLE_TOLERANCE_DEG || angles[joint] > ranges[joint].max + ANGLE_TOLERANCE_DEG,
      );
      // Within the tolerance of a limit counts as on it: never return an angle outside its range.
      const inRange = (joint: JointName) => Math.min(ranges[joint].max, Math.max(ranges[joint].min, angles[joint]));
      if (!outside) return { ok: true, angles: { coxa: inRange("coxa"), femur: inRange("femur"), tibia: inRange("tibia") } };
      preferredFailure ??= {
        ok: false,
        reason: "outsideJointRange",
        joint: outside,
        message: `foot target ${where} needs the ${outside} joint at ${format(angles[outside])}°, outside its range ${ranges[outside].min}° to ${ranges[outside].max}°`,
      };
    }
  }
  return preferredFailure!;
}
