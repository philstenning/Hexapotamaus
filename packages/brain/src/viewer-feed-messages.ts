// The messages the brain sends the viewer over its WebSocket feed, one JSON object
// per WebSocket message (see docs/viewer.md). Browser-safe: the dashboard imports
// this module as @hexapotamaus/brain/viewer-feed-messages.

import type { LegGeometry, Point3, UnreachableReason } from "@hexapotamaus/kinematics";
import type { LegSessionProblem } from "./leg-session.ts";
import type { ChipId, FaultName, Joint, JointAngles, LegPosition, LegStateName, SwitchStates } from "@hexapotamaus/protocol";

export const DEFAULT_VIEWER_FEED_PORT = 8787;

/** Sent once, as soon as a viewer connects. */
export interface HelloMessage {
  readonly type: "hello";
  /** The geometry to draw every leg with. */
  readonly geometry: LegGeometry;
}

/** One leg status frame, as the brain received it. */
export interface LegStatusMessage {
  readonly type: "legStatus";
  readonly leg: LegPosition;
  /** The leg's actual joint angles, in degrees. */
  readonly angles: JointAngles;
  readonly state: LegStateName;
  readonly switches: SwitchStates;
  /** The leg is following a setpoint it clamped into the joints' allowed ranges. */
  readonly setpointClamped: boolean;
}


/**
 * What the brain knows about a leg beyond its status: sent to every viewer whenever it
 * changes, and to each viewer for every known leg as soon as it connects.
 */
export interface LegSessionMessage {
  readonly type: "legSession";
  readonly leg: LegPosition;
  /** The leg controller's chip ID, once it has said. */
  readonly chipId?: ChipId;
  /** Why the brain won't drive this leg, if it won't. */
  readonly problem?: { readonly kind: LegSessionProblem; readonly message: string };
  /** Why the leg faulted, while it is faulted. */
  readonly fault?: { readonly fault: FaultName; readonly joint?: Joint };
}

/** One joint setpoint, as the brain sent it: the leg's commanded joint angles. */
export interface LegSetpointMessage {
  readonly type: "legSetpoint";
  readonly leg: LegPosition;
  /** The commanded joint angles, in degrees, before rounding to the protocol's 0.01°. */
  readonly angles: JointAngles;
}

/** Sent to every viewer when the brain accepts a foot target. */
export interface FootTargetMessage {
  readonly type: "footTarget";
  readonly leg: LegPosition;
  /** Where the foot should be, in the leg's frame, in mm. */
  readonly target: Point3;
  /** The joint angles inverse kinematics found for it. */
  readonly angles: JointAngles;
}

/** Why the brain refused a viewer's request: an unreachable target, or a request it couldn't use. */
export type FootTargetRejection = UnreachableReason | "invalidRequest" | "notTakingTargets";

/** Sent only to the viewer that asked, when the brain refuses its foot target. Nothing is sent to the leg. */
export interface FootTargetRejectedMessage {
  readonly type: "footTargetRejected";
  /** Absent when the request was too malformed to say. */
  readonly leg?: LegPosition;
  readonly target?: Point3;
  readonly reason: FootTargetRejection;
  /** A sentence for a person. */
  readonly message: string;
}

export type ViewerFeedMessage =
  | HelloMessage
  | LegStatusMessage
  | LegSessionMessage
  | LegSetpointMessage
  | FootTargetMessage
  | FootTargetRejectedMessage;

/** Asks the brain to move a leg's foot to a point in the leg's frame. */
export interface SetFootTargetRequest {
  readonly type: "setFootTarget";
  readonly leg: LegPosition;
  readonly target: Point3;
}

/** What a viewer can send the brain, one JSON object per WebSocket message. */
export type ViewerRequest = SetFootTargetRequest;
