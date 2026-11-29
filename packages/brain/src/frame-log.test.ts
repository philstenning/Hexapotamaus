import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ManualClock, createInProcessBus, encodeEmergencyStop, encodeJointSetpoint } from "@hexapotamaus/protocol";
import { parseFrameLog, type FrameLogEntry, type FrameLogHeader } from "./frame-log-format.ts";
import { createFrameRecorder, logFileName, openFrameLogFile } from "./frame-log.ts";

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const header: FrameLogHeader = {
  type: "header",
  format: "hexapotamaus-frame-log",
  version: 1,
  startedAt: "2026-11-29T18:00:00.000Z",
  source: "test",
  geometry,
};

describe("frame recorder", () => {
  it("logs every frame sent and received through the transport it wraps, timed from the start", () => {
    const clock = new ManualClock(5000);
    const bus = createInProcessBus();
    const other = bus.connect();
    const written: FrameLogEntry[] = [];
    const recorder = createFrameRecorder({ clock, write: (entry) => written.push(entry) });
    const brain = recorder.wrap(bus.connect());
    const received: number[] = [];
    brain.onFrame((frame) => received.push(frame.id));

    clock.advance(20);
    other.send(encodeEmergencyStop());
    clock.advance(1.5);
    const setpoint = encodeJointSetpoint({ leg: 2, angles: { coxa: 1, femur: 2, tibia: 3 }, sequence: 9 });
    brain.send(setpoint);

    expect(received).toEqual([0x000]);
    expect(written).toEqual([
      { type: "frame", t: 20, dir: "rx", id: 0x000, data: encodeEmergencyStop().data },
      { type: "frame", t: 21.5, dir: "tx", id: setpoint.id, data: setpoint.data },
    ]);
  });

  it("logs frames received even when nothing else listens, and stops when the transport closes", () => {
    const clock = new ManualClock();
    const bus = createInProcessBus();
    const other = bus.connect();
    const written: FrameLogEntry[] = [];
    const brain = createFrameRecorder({ clock, write: (entry) => written.push(entry) }).wrap(bus.connect());
    other.send(encodeEmergencyStop());
    brain.close();
    other.send(encodeEmergencyStop());
    expect(written).toHaveLength(1);
  });

  it("doesn't log a frame the transport refuses to send", () => {
    const written: FrameLogEntry[] = [];
    const brain = createFrameRecorder({ clock: new ManualClock(), write: (entry) => written.push(entry) }).wrap(createInProcessBus().connect());
    expect(() => brain.send({ id: 0x900, data: new Uint8Array() })).toThrow();
    expect(written).toEqual([]);
  });

  it("logs session events and foot targets at the time they happen", () => {
    const clock = new ManualClock(100);
    const written: FrameLogEntry[] = [];
    const recorder = createFrameRecorder({ clock, write: (entry) => written.push(entry) });
    clock.advance(7);
    recorder.sessionEvent({ leg: 1, kind: "noCalibration", chipId: "514d00000001", message: "leg 1: no calibration" });
    recorder.footTarget(1, { x: 130, y: 0, z: -110 }, { coxa: 0, femur: 16, tibia: 109 });
    expect(written).toEqual([
      { type: "sessionEvent", t: 7, leg: 1, kind: "noCalibration", chipId: "514d00000001", message: "leg 1: no calibration" },
      { type: "footTarget", t: 7, leg: 1, target: { x: 130, y: 0, z: -110 }, angles: { coxa: 0, femur: 16, tibia: 109 } },
    ]);
  });

  it("logs the foot targets it accepts, and not those it refuses", () => {
    const written: FrameLogEntry[] = [];
    const recorder = createFrameRecorder({ clock: new ManualClock(), write: (entry) => written.push(entry) });
    const angles = { coxa: 0, femur: 16, tibia: 109 };
    const targets = recorder.footTargets({
      set(_leg, target) {
        if (target.x > 500) throw new Error("out of reach");
        return angles;
      },
    });
    expect(targets.set(2, { x: 130, y: 0, z: -110 })).toEqual(angles);
    expect(() => targets.set(2, { x: 900, y: 0, z: 0 })).toThrow();
    expect(written).toEqual([{ type: "footTarget", t: 0, leg: 2, target: { x: 130, y: 0, z: -110 }, angles }]);
  });
});

describe("frame log file", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("is named by when the run started, so runs sort by time and never collide", () => {
    expect(logFileName(new Date("2026-11-29T18:05:09.123Z"))).toBe("brain-2026-11-29T18-05-09-123Z.jsonl");
  });

  it("writes the header and then every entry, readable once closed", async () => {
    dir = await mkdtemp(join(tmpdir(), "frame-log-"));
    const file = await openFrameLogFile(join(dir, "logs"), header);
    expect(await readdir(join(dir, "logs"))).toEqual([logFileName(new Date(header.startedAt))]);
    file.write({ type: "frame", t: 1, dir: "rx", id: 0x101, data: Uint8Array.of(1, 2) });
    file.write({ type: "frame", t: 2, dir: "tx", id: 0x011, data: Uint8Array.of(3) });
    await file.close();
    const log = parseFrameLog(await readFile(file.path, "utf8"));
    expect(log.header).toEqual(header);
    expect(log.entries).toEqual([
      { type: "frame", t: 1, dir: "rx", id: 0x101, data: Uint8Array.of(1, 2) },
      { type: "frame", t: 2, dir: "tx", id: 0x011, data: Uint8Array.of(3) },
    ]);
  });
});
