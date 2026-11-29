// The brain's frame log: every CAN frame it sends and receives in one run, with
// timestamps, plus what its leg sessions and viewers did. JSON Lines, one entry per
// line, documented in docs/frame-log.md. Browser-safe: the viewer imports this module
// as @hexapotamaus/brain/frame-log-format to replay a log.

import { parseLegGeometry, type LegGeometry, type Point3 } from "@hexapotamaus/kinematics";
import { MAX_DATA_LENGTH, MAX_STANDARD_ID, isLegPosition, type CanFrame, type ChipId, type JointAngles, type LegPosition } from "@hexapotamaus/protocol";
import type { LegSessionEvent } from "./leg-session.ts";

export const FRAME_LOG_FORMAT = "hexapotamaus-frame-log";
export const FRAME_LOG_VERSION = 1;

/** The first line of every log. */
export interface FrameLogHeader {
  readonly type: "header";
  readonly format: typeof FRAME_LOG_FORMAT;
  readonly version: typeof FRAME_LOG_VERSION;
  /** When the run started, as an ISO 8601 date and time. Entry times count from here. */
  readonly startedAt: string;
  /** Which bus the brain was on, e.g. "vcan0" or "can0". */
  readonly source: string;
  /** The leg geometry the brain drew the legs with. */
  readonly geometry: LegGeometry;
}

/** One CAN frame: "tx" the brain sent it, "rx" the brain received it from another node. */
export interface FrameLogFrame extends CanFrame {
  readonly type: "frame";
  /** Milliseconds since the run started. */
  readonly t: number;
  readonly dir: "tx" | "rx";
}

/** Something that happened to one of the brain's leg sessions (see LegSessionEvent). */
export interface FrameLogSessionEvent {
  readonly type: "sessionEvent";
  readonly t: number;
  readonly leg: LegPosition;
  readonly kind: LegSessionEvent["kind"];
  readonly chipId?: ChipId;
  /** A sentence for a person. */
  readonly message: string;
}

/** The brain accepted a foot target, from its command line or a viewer. */
export interface FrameLogFootTarget {
  readonly type: "footTarget";
  readonly t: number;
  readonly leg: LegPosition;
  readonly target: Point3;
  readonly angles: JointAngles;
}

export type FrameLogEntry = FrameLogHeader | FrameLogFrame | FrameLogSessionEvent | FrameLogFootTarget;

export interface FrameLog {
  readonly header: FrameLogHeader;
  /** Every entry after the header, in the order written, so in time order. */
  readonly entries: readonly Exclude<FrameLogEntry, FrameLogHeader>[];
}

/** A log that can't be read. The message names the line. */
export class FrameLogError extends Error {
  override name = "FrameLogError";
}

/** Entry times are kept to the microsecond. */
const roundTime = (t: number) => Math.round(t * 1000) / 1000;

/** One log line, without its newline. */
export function formatFrameLogEntry(entry: FrameLogEntry): string {
  switch (entry.type) {
    case "frame":
      return JSON.stringify({
        type: "frame",
        t: roundTime(entry.t),
        dir: entry.dir,
        id: entry.id.toString(16).padStart(3, "0"),
        data: Array.from(entry.data, (byte) => byte.toString(16).padStart(2, "0")).join(""),
      });
    case "header":
      return JSON.stringify(entry);
    default:
      return JSON.stringify({ ...entry, t: roundTime(entry.t) });
  }
}

/**
 * Reads a whole log. Lines of a type it doesn't know are skipped, and so is a last line
 * cut short (a brain killed mid-write). Throws FrameLogError for anything else it can't read.
 */
export function parseFrameLog(text: string): FrameLog {
  const lines = text.split("\n");
  const complete = text.endsWith("\n");
  let header: FrameLogHeader | undefined;
  const entries: Exclude<FrameLogEntry, FrameLogHeader>[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.trim() === "") continue;
    const lineNumber = index + 1;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      if (index === lines.length - 1 && !complete && header) break; // cut short
      throw new FrameLogError(lineNumber === 1 ? "not a frame log: the first line isn't JSON" : `line ${lineNumber} isn't JSON`);
    }
    if (!header) {
      header = parseHeader(value);
      continue;
    }
    try {
      const entry = parseEntry(value);
      if (entry) entries.push(entry);
    } catch (error) {
      if (!(error instanceof FrameLogError)) throw error;
      throw new FrameLogError(`line ${lineNumber}: ${error.message}`);
    }
  }
  if (!header) throw new FrameLogError("not a frame log: it's empty");
  return { header, entries };
}

type Fields = Record<string, unknown>;

function parseHeader(value: unknown): FrameLogHeader {
  const fields = value as Fields | null;
  if (typeof fields !== "object" || fields === null || fields.type !== "header" || fields.format !== FRAME_LOG_FORMAT) {
    throw new FrameLogError(`not a frame log: the first line isn't a ${FRAME_LOG_FORMAT} header`);
  }
  if (fields.version !== FRAME_LOG_VERSION) {
    throw new FrameLogError(`this is a version ${String(fields.version)} frame log; this viewer reads version ${FRAME_LOG_VERSION}`);
  }
  if (typeof fields.startedAt !== "string" || typeof fields.source !== "string") {
    throw new FrameLogError("the header needs startedAt and source");
  }
  let geometry: LegGeometry;
  try {
    geometry = parseLegGeometry(fields.geometry);
  } catch (error) {
    throw new FrameLogError(`the header's geometry: ${(error as Error).message}`);
  }
  return { type: "header", format: FRAME_LOG_FORMAT, version: FRAME_LOG_VERSION, startedAt: fields.startedAt, source: fields.source, geometry };
}

function parseEntry(value: unknown): Exclude<FrameLogEntry, FrameLogHeader> | undefined {
  const fields = value as Fields | null;
  if (typeof fields !== "object" || fields === null) throw new FrameLogError("an entry must be a JSON object");
  const t = fields.t;
  if (typeof t !== "number" || !Number.isFinite(t)) throw new FrameLogError(`bad time ${JSON.stringify(t)}`);
  switch (fields.type) {
    case "frame":
      return parseFrame(t, fields);
    case "sessionEvent": {
      const leg = parseLeg(fields.leg);
      if (typeof fields.kind !== "string" || typeof fields.message !== "string") throw new FrameLogError("a session event needs a kind and a message");
      const kind = fields.kind as LegSessionEvent["kind"];
      return { type: "sessionEvent", t, leg, kind, ...(typeof fields.chipId === "string" && { chipId: fields.chipId }), message: fields.message };
    }
    case "footTarget":
      return { type: "footTarget", t, leg: parseLeg(fields.leg), target: parseTriple(fields.target, ["x", "y", "z"]), angles: parseTriple(fields.angles, ["coxa", "femur", "tibia"]) };
    default:
      return undefined;
  }
}

function parseFrame(t: number, fields: Fields): FrameLogFrame {
  const { dir, id, data } = fields;
  if (dir !== "tx" && dir !== "rx") throw new FrameLogError(`dir must be "tx" or "rx", not ${JSON.stringify(dir)}`);
  if (typeof id !== "string" || !/^[0-9a-f]{1,3}$/i.test(id) || Number.parseInt(id, 16) > MAX_STANDARD_ID) {
    throw new FrameLogError(`id must be an 11-bit CAN ID in hex, not ${JSON.stringify(id)}`);
  }
  if (typeof data !== "string" || !/^([0-9a-f]{2})*$/i.test(data) || data.length / 2 > MAX_DATA_LENGTH) {
    throw new FrameLogError(`data must be 0–${MAX_DATA_LENGTH} bytes in hex, not ${JSON.stringify(data)}`);
  }
  const bytes = new Uint8Array(data.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(data.slice(2 * i, 2 * i + 2), 16);
  return { type: "frame", t, dir, id: Number.parseInt(id, 16), data: bytes };
}

function parseLeg(value: unknown): LegPosition {
  if (typeof value !== "number" || !isLegPosition(value)) throw new FrameLogError(`leg must be 1–6, not ${JSON.stringify(value)}`);
  return value;
}

function parseTriple<K extends string>(value: unknown, keys: readonly [K, K, K]): Record<K, number> {
  const fields = value as Fields | null;
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const n = fields?.[key];
    if (typeof n !== "number" || !Number.isFinite(n)) throw new FrameLogError(`expected { ${keys.join(", ")} }, not ${JSON.stringify(value)}`);
    out[key] = n;
  }
  return out;
}
