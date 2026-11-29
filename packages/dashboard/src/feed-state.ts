import type {
  FootTargetRejectedMessage,
  LegSessionMessage,
  LegStatusMessage,
  ViewerFeedMessage,
} from "@hexapotamaus/brain/viewer-feed-messages";
import type { LegGeometry, Point3 } from "@hexapotamaus/kinematics";
import type { JointAngles, LegPosition } from "@hexapotamaus/protocol";

// What the viewer shows, built from the brain's feed messages. The live feed client and
// a log replay both build it with applyFeedMessage, so they show the same thing.

export type FeedConnection = "connecting" | "connected" | "disconnected" | "closed";

/** One leg's newest status, and when it arrived (in ms: performance.now() live, the log's time in a replay). */
export type LegReport = Omit<LegStatusMessage, "type"> & { readonly receivedAt: number };

/** What the brain knows about a leg beyond its status: its chip ID, why it won't drive it, why it faulted. */
export type LegSession = Omit<LegSessionMessage, "type">;

export interface FeedSnapshot {
  /** "disconnected" means waiting to try again; "closed" means the client was closed. */
  readonly connection: FeedConnection;
  /** The geometry the brain says to draw the legs with. Undefined until the brain says hello. */
  readonly geometry: LegGeometry | undefined;
  /** Every leg the current brain has reported. Kept while disconnected; cleared when a brain says hello. */
  readonly legs: Partial<Record<LegPosition, LegReport>>;
  /** Each leg's session, from the brain. */
  readonly sessions: Partial<Record<LegPosition, LegSession>>;
  /** Each leg's newest joint setpoint from the brain: its commanded joint angles. */
  readonly commanded: Partial<Record<LegPosition, JointAngles>>;
  /** Each leg's foot target, from any viewer, once the brain has accepted it. */
  readonly footTargets: Partial<Record<LegPosition, Point3>>;
  /** Why the brain refused this viewer's newest foot target. Cleared when the brain accepts a target for that leg, from any viewer. */
  readonly rejection: FootTargetRejectedMessage | undefined;
}

/** Before the brain says hello. */
export function initialFeedSnapshot(connection: FeedConnection): FeedSnapshot {
  return { connection, geometry: undefined, ...FRESH };
}

const FRESH = { legs: {}, sessions: {}, commanded: {}, footTargets: {}, rejection: undefined } as const;

/** The snapshot after `message`, which arrived at `receivedAt` (ms). */
export function applyFeedMessage(snapshot: FeedSnapshot, message: ViewerFeedMessage, receivedAt: number): FeedSnapshot {
  switch (message.type) {
    case "hello":
      return { ...snapshot, geometry: message.geometry, ...FRESH };
    case "legStatus": {
      const { type: _, ...status } = message;
      return { ...snapshot, legs: { ...snapshot.legs, [status.leg]: { ...status, receivedAt } } };
    }
    case "legSession": {
      const { type: _, ...session } = message;
      return { ...snapshot, sessions: { ...snapshot.sessions, [session.leg]: session } };
    }
    case "legSetpoint":
      return { ...snapshot, commanded: { ...snapshot.commanded, [message.leg]: message.angles } };
    case "footTarget":
      return {
        ...snapshot,
        footTargets: { ...snapshot.footTargets, [message.leg]: message.target },
        rejection: snapshot.rejection?.leg === message.leg ? undefined : snapshot.rejection,
      };
    case "footTargetRejected":
      return { ...snapshot, rejection: message };
    default:
      return snapshot; // a message from a newer brain
  }
}
