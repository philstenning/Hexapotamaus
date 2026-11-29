import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Point3 } from "@hexapotamaus/kinematics";
import type { Clock, FrameTransport, JointAngles, LegPosition } from "@hexapotamaus/protocol";
import type { FootTargets } from "./foot-targets.ts";
import { formatFrameLogEntry, type FrameLogEntry, type FrameLogHeader } from "./frame-log-format.ts";
import type { LegSessionEvent } from "./leg-session.ts";

export * from "./frame-log-format.ts";

type LogBody = Exclude<FrameLogEntry, FrameLogHeader>;

export interface FrameRecorderOptions {
  /** Entry times are milliseconds on this clock since the recorder was made. */
  clock: Clock;
  /** Where each entry goes, e.g. a log file. */
  write: (entry: LogBody) => void;
}

export interface FrameRecorder {
  /**
   * The same transport, but every frame sent through it and every frame it receives is
   * logged. Give every part of the brain this one, so nothing reaches the bus unlogged.
   */
  wrap(transport: FrameTransport): FrameTransport;
  sessionEvent(event: LegSessionEvent): void;
  footTarget(leg: LegPosition, target: Point3, angles: JointAngles): void;
  /** The same foot targets, but each one they accept is logged. */
  footTargets(targets: Pick<FootTargets, "set">): Pick<FootTargets, "set">;
}

/** Records what the brain sends and receives, for the frame log (docs/frame-log.md). */
export function createFrameRecorder({ clock, write }: FrameRecorderOptions): FrameRecorder {
  const start = clock.now();
  const t = () => clock.now() - start;
  const footTarget = (leg: LegPosition, target: Point3, angles: JointAngles) => write({ type: "footTarget", t: t(), leg, target, angles });
  return {
    wrap(transport) {
      // Subscribed first, so a received frame is logged before anything reacts to it.
      const unsubscribe = transport.onFrame(({ id, data }) => write({ type: "frame", t: t(), dir: "rx", id, data }));
      return {
        send(frame) {
          transport.send(frame); // throws for a frame it won't send: that never reached the bus
          write({ type: "frame", t: t(), dir: "tx", id: frame.id, data: frame.data });
        },
        onFrame: (listener) => transport.onFrame(listener),
        close() {
          unsubscribe();
          transport.close();
        },
      };
    },
    sessionEvent({ leg, kind, chipId, message }) {
      write({ type: "sessionEvent", t: t(), leg, kind, ...(chipId !== undefined && { chipId }), message });
    },
    footTarget,
    footTargets(targets) {
      return {
        set: (leg, target) => {
          const angles = targets.set(leg, target); // throws, unlogged, for a target it refuses
          footTarget(leg, target, angles);
          return angles;
        },
      };
    },
  };
}

/** A run's log file name: brain-<start time in UTC>.jsonl, with no characters Windows refuses. */
export function logFileName(startedAt: Date): string {
  return `brain-${startedAt.toISOString().replaceAll(/[:.]/g, "-")}.jsonl`;
}

export interface FrameLogFile {
  readonly path: string;
  write(entry: LogBody): void;
  /** Writes out everything and closes the file. */
  close(): Promise<void>;
}

/** Starts a new log file in `directory` (made if missing), named by the header's start time, and writes the header. */
export async function openFrameLogFile(directory: string, header: FrameLogHeader): Promise<FrameLogFile> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, logFileName(new Date(header.startedAt)));
  const stream = createWriteStream(path, { flags: "wx" });
  await new Promise<void>((resolve, reject) => {
    stream.once("open", () => resolve());
    stream.once("error", reject);
  });
  // A write error after opening (a full disk) must not stop the brain driving its legs.
  let failed = false;
  stream.on("error", (error) => {
    if (!failed) console.error(`frame log ${path}: ${error.message}; no longer logging`);
    failed = true;
  });
  const line = (entry: FrameLogEntry) => {
    if (!failed && !stream.closed) stream.write(`${formatFrameLogEntry(entry)}\n`);
  };
  line(header);
  return {
    path,
    write: line,
    close: () => new Promise<void>((resolve) => (stream.closed ? resolve() : stream.end(() => resolve()))),
  };
}
