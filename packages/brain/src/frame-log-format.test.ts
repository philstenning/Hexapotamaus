import { describe, expect, it } from "vitest";
import { encodeJointSetpoint, encodeLegStatus, LegState } from "@hexapotamaus/protocol";
import { FrameLogError, formatFrameLogEntry, parseFrameLog, type FrameLogEntry, type FrameLogHeader } from "./frame-log-format.ts";

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const header: FrameLogHeader = {
  type: "header",
  format: "hexapotamaus-frame-log",
  version: 1,
  startedAt: "2026-11-29T18:00:00.000Z",
  source: "vcan0",
  geometry,
};
const switches = { coxaLimit: false, femurLimit: false, tibiaLimit: false, footTouch: false, footLoaded: false };

const lines = (entries: FrameLogEntry[]) => entries.map((entry) => `${formatFrameLogEntry(entry)}\n`).join("");

describe("frame log format", () => {
  it("writes one JSON object per line, with frame IDs and data in hex", () => {
    expect(formatFrameLogEntry({ type: "frame", t: 20.0125, dir: "rx", id: 0x101, data: Uint8Array.of(0x00, 0xab, 0x7f) })).toBe(
      '{"type":"frame","t":20.013,"dir":"rx","id":"101","data":"00ab7f"}',
    );
  });

  it("reads back everything it writes", () => {
    const status = encodeLegStatus({ leg: 1, angles: { coxa: 1, femur: 2, tibia: 3 }, state: LegState.Ready, switches, setpointClamped: false });
    const setpoint = encodeJointSetpoint({ leg: 1, angles: { coxa: 4, femur: 5, tibia: 6 }, sequence: 7 });
    const entries: FrameLogEntry[] = [
      header,
      { type: "frame", t: 0, dir: "rx", ...status },
      { type: "frame", t: 1.5, dir: "tx", ...setpoint },
      { type: "frame", t: 2, dir: "tx", id: 0x000, data: new Uint8Array() },
      { type: "sessionEvent", t: 3, leg: 1, kind: "noCalibration", chipId: "514d00000001", message: "leg 1: no joint calibration" },
      { type: "footTarget", t: 4, leg: 1, target: { x: 130, y: 0, z: -110 }, angles: { coxa: 0, femur: 16, tibia: 109 } },
    ];
    const log = parseFrameLog(lines(entries));
    expect(log.header).toEqual(header);
    expect(log.entries).toEqual(entries.slice(1));
  });

  it("skips a last line cut short, as when the brain is killed mid-write", () => {
    const text = lines([header, { type: "frame", t: 1, dir: "rx", id: 0x101, data: Uint8Array.of(1) }]) + '{"type":"frame","t":2,"di';
    expect(parseFrameLog(text).entries).toHaveLength(1);
  });

  it("says which line is wrong", () => {
    const bad = lines([header]) + '{"type":"frame","t":1,"dir":"up","id":"101","data":"00"}\n';
    expect(() => parseFrameLog(bad)).toThrow(FrameLogError);
    expect(() => parseFrameLog(bad)).toThrow(/line 2/);
    expect(() => parseFrameLog(lines([header]) + '{"type":"frame","t":1,"dir":"rx","id":"801","data":"00"}\n')).toThrow(/line 2/);
    expect(() => parseFrameLog(lines([header]) + '{"type":"frame","t":1,"dir":"rx","id":"101","data":"0"}\n')).toThrow(/line 2/);
    expect(() => parseFrameLog(lines([header]) + "not json\n{}\n")).toThrow(/line 2/);
  });

  it("refuses a file that isn't a frame log, or is a newer version", () => {
    expect(() => parseFrameLog("")).toThrow(/not a frame log/);
    expect(() => parseFrameLog('{"type":"frame","t":1,"dir":"rx","id":"101","data":"00"}\n')).toThrow(/not a frame log/);
    expect(() => parseFrameLog(`${JSON.stringify({ ...header, version: 2 })}\n`)).toThrow(/version 2/);
  });

  it("ignores lines of a type it doesn't know, so later versions can add them", () => {
    const text = lines([header]) + '{"type":"somethingNew","t":1}\n';
    expect(parseFrameLog(text).entries).toEqual([]);
  });
});
