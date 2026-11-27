import {
  inverseKinematics,
  type JointName,
  type JointRanges,
  type LegGeometry,
  type Point3,
  type UnreachableReason,
} from "@hexapotamaus/kinematics";
import type { JointAngles, LegPosition } from "@hexapotamaus/protocol";
import type { LegSetpoints } from "./control-loop.ts";

/** A foot target the brain refused, because inverse kinematics can't reach it. */
export class UnreachableTargetError extends Error {
  override readonly name = "UnreachableTargetError";
  readonly leg: LegPosition;
  readonly target: Point3;
  readonly reason: UnreachableReason;
  /** For "outsideJointRange": the first joint the target would push out of range. */
  readonly joint: JointName | undefined;

  constructor(leg: LegPosition, target: Point3, reason: UnreachableReason, joint: JointName | undefined, message: string) {
    super(`leg ${leg}: ${message}`);
    this.leg = leg;
    this.target = target;
    this.reason = reason;
    this.joint = joint;
  }
}

export interface FootTarget {
  /** Where the foot should be, in the leg's frame. */
  readonly target: Point3;
  /** The joint angles inverse kinematics found for it, at full precision. */
  readonly angles: JointAngles;
}

export interface FootTargets {
  /**
   * Aims `leg`'s foot at `target` and returns the joint angles for it. Throws an
   * UnreachableTargetError, changing nothing, when the target can't be reached: the leg
   * keeps its previous target, or gets no setpoint if it had none.
   */
  set(leg: LegPosition, target: Point3): JointAngles;
  /** `leg`'s current foot target, if it has one. */
  get(leg: LegPosition): FootTarget | undefined;
  /** The joint angles for every leg with a foot target, for the control loop. */
  setpoints(): LegSetpoints;
}

export interface FootTargetsOptions {
  geometry: LegGeometry;
  ranges: JointRanges;
}

/** Each leg's foot target, turned into joint angles by inverse kinematics. */
export function createFootTargets({ geometry, ranges }: FootTargetsOptions): FootTargets {
  const targets = new Map<LegPosition, FootTarget>();
  return {
    set(leg, target) {
      const result = inverseKinematics(geometry, ranges, target);
      if (!result.ok) throw new UnreachableTargetError(leg, target, result.reason, result.joint, result.message);
      targets.set(leg, { target, angles: result.angles });
      return result.angles;
    },
    get: (leg) => targets.get(leg),
    setpoints: () => Object.fromEntries([...targets].map(([leg, { angles }]) => [leg, angles])),
  };
}
