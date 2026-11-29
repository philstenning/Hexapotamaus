// Streams joint setpoints to one leg on a Linux CAN interface, prints its status and
// serves the viewer feed.
//
//   node packages/brain/src/cli.ts [--interface vcan0] [--leg 1]
//                                  [--pose=coxa,femur,tibia | --foot=x,y,z] [--duration seconds] [--json]
//                                  [--geometry config/leg-geometry.json] [--joint-ranges config/joint-ranges.json]
//                                  [--calibrations config/calibration] [--startup-speed 20]
//                                  [--feed-port 8787] [--feed-host 127.0.0.1] [--log-dir logs]
//
// The brain sends a leg nothing until it has heard from it (ADR 0007). It asks the leg
// for its chip ID, uploads the joint calibration from <--calibrations>/<chip ID>.json,
// and once the leg is Ready starts from the joint angles it reports, ramping to the
// wanted pose at --startup-speed (°/s). A held leg is resumed the same way. A chip ID
// with no calibration file, or a file made for another leg position, is reported and
// the leg is left Uncalibrated.
//
// Without --pose or --foot, every joint sweeps ±20° at 1 Hz around the default stance.
// --foot aims the foot at a point in the leg's frame (mm), through inverse kinematics
// within the joint ranges; an unreachable point is refused and nothing is sent. A
// viewer can set a new foot target at any time, which replaces the sweep or pose. Without
// --duration, it runs until Ctrl-C. With --json it prints every status frame as a
// JSON line; otherwise it prints the latest status four times a second. The viewer
// feed sends the leg geometry from --geometry; --feed-port 0 picks a free port.
//
// Every run writes a frame log to <--log-dir>/brain-<start time>.jsonl: every frame the
// brain sends and receives, its leg session events and the foot targets it accepts
// (docs/frame-log.md). Open it in the viewer to replay the run.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseJointRanges, parseLegGeometry, type JointRanges, type LegGeometry, type Point3 } from "@hexapotamaus/kinematics";
import {
  assertLegPosition,
  legStateName,
  systemClock,
  type JointAngles,
  type LegPosition,
  type FrameTransport,
  type LegStatus,
} from "@hexapotamaus/protocol";
import { socketCanProblem, openSocketCan } from "@hexapotamaus/socketcan";
import {
  DEFAULT_STARTUP_SPEED_DEG_PER_S,
  DEFAULT_VIEWER_FEED_PORT,
  UnreachableTargetError,
  FRAME_LOG_FORMAT,
  FRAME_LOG_VERSION,
  calibrationDirectory,
  createFootTargets,
  createFrameRecorder,
  openFrameLogFile,
  startControlLoop,
  startLegSessions,
  startStatusMonitor,
  startViewerFeed,
  type FrameLogFile,
  type ViewerFeed,
} from "./index.ts";

const DEFAULT_GEOMETRY_FILE = fileURLToPath(new URL("../../../config/leg-geometry.json", import.meta.url));
const DEFAULT_JOINT_RANGES_FILE = fileURLToPath(new URL("../../../config/joint-ranges.json", import.meta.url));
const DEFAULT_CALIBRATIONS_DIR = fileURLToPath(new URL("../../../config/calibration", import.meta.url));
const DEFAULT_LOG_DIR = fileURLToPath(new URL("../../../logs", import.meta.url));

function usage(message: string): never {
  console.error(`${message}
usage: node packages/brain/src/cli.ts [--interface vcan0] [--leg 1]
                                      [--pose=coxa,femur,tibia | --foot=x,y,z] [--duration seconds] [--json]
                                      [--geometry config/leg-geometry.json] [--joint-ranges config/joint-ranges.json]
                                      [--calibrations config/calibration] [--startup-speed ${DEFAULT_STARTUP_SPEED_DEG_PER_S}]
                                      [--feed-port ${DEFAULT_VIEWER_FEED_PORT}] [--feed-host 127.0.0.1] [--log-dir logs]`);
  process.exit(2);
}

let parsed;
try {
  parsed = parseArgs({
    options: {
      interface: { type: "string", default: "vcan0" },
      leg: { type: "string", default: "1" },
      pose: { type: "string" },
      foot: { type: "string" },
      duration: { type: "string" },
      json: { type: "boolean", default: false },
      geometry: { type: "string", default: DEFAULT_GEOMETRY_FILE },
      "joint-ranges": { type: "string", default: DEFAULT_JOINT_RANGES_FILE },
      calibrations: { type: "string", default: DEFAULT_CALIBRATIONS_DIR },
      "startup-speed": { type: "string", default: String(DEFAULT_STARTUP_SPEED_DEG_PER_S) },
      "feed-port": { type: "string", default: String(DEFAULT_VIEWER_FEED_PORT) },
      "feed-host": { type: "string", default: "127.0.0.1" },
      "log-dir": { type: "string", default: DEFAULT_LOG_DIR },
    },
  }).values;
} catch (error) {
  usage((error as Error).message);
}

const iface = parsed.interface;
const leg = Number(parsed.leg);
try {
  assertLegPosition(leg);
} catch {
  usage(`leg must be 1–6, not "${parsed.leg}"`);
}

/** Three comma-separated finite numbers, or undefined if `text` isn't that. */
function triple(text: string): [number, number, number] | undefined {
  const values = text.split(",").map((v) => (v.trim() === "" ? Number.NaN : Number(v)));
  return values.length === 3 && values.every(Number.isFinite) ? (values as [number, number, number]) : undefined;
}

if (parsed.pose !== undefined && parsed.foot !== undefined) usage("give --pose or --foot, not both");
let pose: JointAngles | undefined;
if (parsed.pose !== undefined) {
  const values = triple(parsed.pose) ?? usage(`bad pose "${parsed.pose}"`);
  const [coxa, femur, tibia] = values;
  pose = { coxa, femur, tibia };
}
let foot: Point3 | undefined;
if (parsed.foot !== undefined) {
  const values = triple(parsed.foot) ?? usage(`bad foot target "${parsed.foot}": give x,y,z in mm`);
  const [x, y, z] = values;
  foot = { x, y, z };
}

const durationMs = parsed.duration === undefined ? undefined : Number(parsed.duration) * 1000;
if (durationMs !== undefined && !(durationMs > 0)) usage("duration must be a positive number of seconds");

const startupSpeedDegPerS = Number(parsed["startup-speed"]);
if (!(startupSpeedDegPerS > 0)) usage("start-up speed must be a positive number of degrees a second");

const feedPort = Number(parsed["feed-port"]);
if (!Number.isInteger(feedPort) || feedPort < 0 || feedPort > 65_535) usage(`bad feed port "${parsed["feed-port"]}"`);

let geometry: LegGeometry;
try {
  geometry = parseLegGeometry(JSON.parse(await readFile(parsed.geometry, "utf8")));
} catch (error) {
  console.error(`can't read the leg geometry from ${parsed.geometry}: ${(error as Error).message}`);
  process.exit(1);
}

let ranges: JointRanges;
try {
  ranges = parseJointRanges(JSON.parse(await readFile(parsed["joint-ranges"], "utf8")));
} catch (error) {
  console.error(`can't read the joint ranges from ${parsed["joint-ranges"]}: ${(error as Error).message}`);
  process.exit(1);
}

const legPosition: LegPosition = leg;
const footTargets = createFootTargets({ geometry, ranges });
if (foot) {
  try {
    footTargets.set(legPosition, foot);
  } catch (error) {
    if (!(error instanceof UnreachableTargetError)) throw error;
    console.error(`refusing the foot target, sending nothing: ${error.message}`);
    process.exit(1);
  }
}

const problem = socketCanProblem(iface);
if (problem) {
  console.error(`can't run the brain: ${problem}`);
  process.exit(1);
}

/**
 * Roughly the spec's default stance for the new leg: the foot about 80 mm out from
 * the femur joint and 110 mm below it.
 */
const DEFAULT_STANCE: JointAngles = { coxa: 0, femur: 16, tibia: 109 };

/** The 1 Hz, ±20° sweep from the slice 02 tests, around the default stance: at most ~126°/s, inside the simulated leg's 180°/s. */
function sweep(t: number): JointAngles {
  const a = 20 * Math.sin((2 * Math.PI * t) / 1000);
  return { coxa: DEFAULT_STANCE.coxa + a, femur: DEFAULT_STANCE.femur - a, tibia: DEFAULT_STANCE.tibia + a / 2 };
}

const formatAngle = (deg: number) => `${deg.toFixed(2)}°`.padStart(8);

let socketCan: FrameTransport;
try {
  socketCan = await openSocketCan(iface);
} catch (error) {
  console.error(`can't run the brain: ${(error as Error).message}`);
  process.exit(1);
}

let log: FrameLogFile;
try {
  log = await openFrameLogFile(parsed["log-dir"], {
    type: "header",
    format: FRAME_LOG_FORMAT,
    version: FRAME_LOG_VERSION,
    startedAt: new Date().toISOString(),
    source: iface,
    geometry,
  });
} catch (error) {
  console.error(`can't start the frame log in ${parsed["log-dir"]}: ${(error as Error).message}`);
  socketCan.close();
  process.exit(1);
}
console.error(`logging frames to ${log.path}`);
const recorder = createFrameRecorder({ clock: systemClock, write: log.write });
// Everything the brain sends and receives goes through the recorder.
const transport = recorder.wrap(socketCan);
const initialTarget = footTargets.get(legPosition);
if (initialTarget) recorder.footTarget(legPosition, initialTarget.target, initialTarget.angles);

const start = systemClock.now();
/**
 * The joint setpoint for leg `leg` at time `now`: its foot target's, else the pose or the
 * sweep. Any other leg a viewer gives a foot target gets setpoints too.
 */
const setpointAt = (now: number) => footTargets.get(legPosition)?.angles ?? pose ?? sweep(now - start);

const monitor = startStatusMonitor(transport);
const sessions = startLegSessions({
  transport,
  clock: systemClock,
  calibrations: calibrationDirectory(parsed.calibrations),
  startupSpeedDegPerS,
});
sessions.onEvent((event) => {
  recorder.sessionEvent(event);
  console.error(event.message);
});
const loop = startControlLoop({
  transport,
  clock: systemClock,
  setpoints: (now) => sessions.setpoints({ [legPosition]: setpointAt(now), ...footTargets.setpoints() }, now),
});
let feed: ViewerFeed;
try {
  feed = await startViewerFeed({
    statuses: monitor,
    setpoints: loop,
    sessions,
    footTargets: recorder.footTargets(footTargets),
    geometry,
    port: feedPort,
    host: parsed["feed-host"],
  });
} catch (error) {
  console.error(`can't start the viewer feed: ${(error as Error).message}`);
  loop.stop();
  transport.close();
  await log.close();
  process.exit(1);
}
console.error(`viewer feed on ${feed.url}`);


let stopPrinting = () => {};
if (parsed.json) {
  monitor.onStatus((status: LegStatus) => {
    if (status.leg !== legPosition) return;
    const { state, ...rest } = status;
    console.log(JSON.stringify({ t: Math.round(systemClock.now() - start), ...rest, state: legStateName(state) }));
  });
} else {
  const what = foot ? ` (foot at ${foot.x}, ${foot.y}, ${foot.z} mm)` : pose ? "" : " (±20° sweep at 1 Hz around the default stance)";
  console.error(`brain streaming setpoints to leg ${leg} on ${iface}${what}`);
  stopPrinting = systemClock.setInterval(() => {
    const status = monitor.latest(legPosition);
    const setpoint = setpointAt(systemClock.now()); // the wanted pose; the leg ramps to it slowly at first
    const line = status
      ? `${legStateName(status.state).padEnd(12)} coxa ${formatAngle(status.angles.coxa)} femur ${formatAngle(status.angles.femur)} tibia ${formatAngle(status.angles.tibia)}`
      : "no status yet".padEnd(12);
    console.log(`leg ${leg}  ${line}   wanted ${formatAngle(setpoint.coxa)} ${formatAngle(setpoint.femur)} ${formatAngle(setpoint.tibia)}`);
  }, 250);
}

let cancelDuration = () => {};
function stop(): void {
  cancelDuration();
  loop.stop();
  stopPrinting();
  sessions.stop();
  monitor.stop();
  void feed.close();
  transport.close();
  void log.close();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
if (durationMs !== undefined) cancelDuration = systemClock.setTimeout(stop, durationMs);
