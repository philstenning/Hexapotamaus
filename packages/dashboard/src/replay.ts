import type { FrameLog, FrameLogHeader, FrameLogSessionEvent } from "@hexapotamaus/brain/frame-log-format";
import type { LegSessionMessage, ViewerFeedMessage } from "@hexapotamaus/brain/viewer-feed-messages";
import { LegState, ProtocolError, decodeFrame, faultName, legStateName, type LegPosition } from "@hexapotamaus/protocol";
import { applyFeedMessage, initialFeedSnapshot, type FeedSnapshot } from "./feed-state.ts";

/** A brain's frame log, ready to show at any moment of the run. */
export interface Replay {
  readonly header: FrameLogHeader;
  /** The time of the last entry, in ms from the start of the run. */
  readonly duration: number;
  /** What the live viewer showed at `t` ms into the run. Times in it are the log's. */
  snapshotAt(t: number): FeedSnapshot;
  /** The newest `count` session events at or before `t`, oldest first. */
  eventsAt(t: number, count: number): FrameLogSessionEvent[];
}

export interface TimedMessage {
  readonly t: number;
  readonly message: ViewerFeedMessage;
}

/** Snapshots are kept every this many messages, so scrubbing anywhere replays at most this many. */
const CHECKPOINT_EVERY = 256;

/**
 * Replays a log through the same feed messages and the same snapshot the live viewer
 * builds, so a replay shows what the live view showed. The messages come from the
 * frames, as the brain's feed makes them: leg status from status frames, the commanded
 * angles from the setpoints the brain sent, chip IDs from identity replies and faults
 * from fault reports. Only why the brain wouldn't drive a leg comes from its session events.
 */
export function createReplay(log: FrameLog): Replay {
  const messages = replayFeedMessages(log);
  const start = applyFeedMessage(initialFeedSnapshot("connected"), { type: "hello", geometry: log.header.geometry }, 0);
  const checkpoints: FeedSnapshot[] = [start]; // checkpoints[k]: after the first k × CHECKPOINT_EVERY messages
  let snapshot = start;
  for (const [index, { t, message }] of messages.entries()) {
    snapshot = applyFeedMessage(snapshot, message, t);
    if ((index + 1) % CHECKPOINT_EVERY === 0) checkpoints.push(snapshot);
  }
  const events = log.entries.filter((entry) => entry.type === "sessionEvent");
  const last = log.entries.at(-1);

  return {
    header: log.header,
    duration: last ? last.t : 0,
    snapshotAt(t) {
      const count = countUpTo(messages, t); // the messages at or before t
      const k = Math.floor(count / CHECKPOINT_EVERY);
      let at = checkpoints[k]!;
      for (let i = k * CHECKPOINT_EVERY; i < count; i++) at = applyFeedMessage(at, messages[i]!.message, messages[i]!.t);
      return at;
    },
    eventsAt(t, count) {
      const end = countUpTo(events, t);
      return events.slice(Math.max(0, end - count), end);
    },
  };
}

/** How many of `items` (in time order) are at or before `t`. */
function countUpTo(items: readonly { readonly t: number }[], t: number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (items[mid]!.t <= t) low = mid + 1;
    else high = mid;
  }
  return low;
}

type Session = Omit<LegSessionMessage, "type">;

/** The feed messages the brain sent its viewers during the run, rebuilt from its log, with their log times. */
export function replayFeedMessages(log: FrameLog): TimedMessage[] {
  const out: TimedMessage[] = [];
  const sessions = new Map<LegPosition, Session>();
  const session = (t: number, leg: LegPosition, change: (old: Session) => Session) => {
    const next = change(sessions.get(leg) ?? { leg });
    sessions.set(leg, next);
    out.push({ t, message: { type: "legSession", ...next } });
  };

  for (const entry of log.entries) {
    const { t } = entry;
    switch (entry.type) {
      case "sessionEvent":
        if (entry.kind === "noCalibration" || entry.kind === "legMismatch" || entry.kind === "badCalibration") {
          const problem = { kind: entry.kind, message: entry.message };
          session(t, entry.leg, (old) => ({ ...old, problem }));
        } else if (entry.kind === "calibrationUploaded" && sessions.get(entry.leg)?.problem) {
          // The brain found a calibration after all: it only uploads one when there is no problem.
          session(t, entry.leg, ({ problem: _, ...rest }) => rest);
        }
        break;
      case "footTarget":
        out.push({ t, message: { type: "footTarget", leg: entry.leg, target: entry.target, angles: entry.angles } });
        break;
      case "frame": {
        let message;
        try {
          message = decodeFrame(entry);
        } catch (error) {
          if (error instanceof ProtocolError) continue; // the brain ignores malformed frames too
          throw error;
        }
        if (!message) continue;
        if (entry.dir === "tx") {
          if (message.kind === "jointSetpoint") out.push({ t, message: { type: "legSetpoint", leg: message.leg, angles: message.angles } });
          continue;
        }
        switch (message.kind) {
          case "legStatus": {
            // Like the brain, forget the fault once the leg is out of Fault (the viewer only shows it in Fault).
            const known = sessions.get(message.leg);
            if (known?.fault && message.state !== LegState.Fault) {
              const { fault: _, ...rest } = known;
              sessions.set(message.leg, rest);
            }
            out.push({
              t,
              message: {
                type: "legStatus",
                leg: message.leg,
                angles: message.angles,
                state: legStateName(message.state),
                switches: message.switches,
                setpointClamped: message.setpointClamped,
              },
            });
            break;
          }
          case "commandReply":
            if (message.reply !== "identity" || sessions.get(message.leg)?.chipId === message.chipId) break;
            // A new chip ID: the brain forgets the old one's problem and looks again.
            session(t, message.leg, ({ leg }) => ({ leg, chipId: message.chipId }));
            break;
          case "faultReport": {
            const fault = { fault: faultName(message.fault), ...(message.joint && { joint: message.joint }) };
            session(t, message.leg, (old) => ({ ...old, fault }));
            break;
          }
        }
        break;
      }
    }
  }
  return out;
}
