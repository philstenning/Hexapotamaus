import { describe, expect, it } from "vitest";
import type { FrameLog, FrameLogEntry, FrameLogHeader } from "@hexapotamaus/brain/frame-log-format";
import {
  FaultCode,
  LegState,
  encodeCommandReply,
  encodeEmergencyStop,
  encodeFaultReport,
  encodeJointSetpoint,
  encodeLegStatus,
  type CanFrame,
  type JointAngles,
  type LegStatus,
} from "@hexapotamaus/protocol";
import { createReplay } from "./replay.ts";

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const header: FrameLogHeader = { type: "header", format: "hexapotamaus-frame-log", version: 1, startedAt: "2026-11-29T18:00:00.000Z", source: "vcan0", geometry };
const open = { coxaLimit: false, femurLimit: false, tibiaLimit: false, footTouch: false, footLoaded: false };

type Body = Exclude<FrameLogEntry, FrameLogHeader>;
const rx = (t: number, frame: CanFrame): Body => ({ type: "frame", t, dir: "rx", ...frame });
const tx = (t: number, frame: CanFrame): Body => ({ type: "frame", t, dir: "tx", ...frame });
const status = (t: number, angles: JointAngles, more: Partial<LegStatus> = {}) =>
  rx(t, encodeLegStatus({ leg: 1, angles, state: LegState.Ready, switches: open, setpointClamped: false, ...more }));
const log = (...entries: Body[]): FrameLog => ({ header, entries });

describe("log replay", () => {
  it("shows each leg as it was at any moment, scrubbing either way", () => {
    const replay = createReplay(
      log(status(0, { coxa: 1, femur: 2, tibia: 3 }), status(20, { coxa: 4, femur: 5, tibia: 6 }), status(40, { coxa: 7, femur: 8, tibia: 9 })),
    );
    expect(replay.duration).toBe(40);
    expect(replay.snapshotAt(40).legs[1]?.angles).toEqual({ coxa: 7, femur: 8, tibia: 9 });
    expect(replay.snapshotAt(25).legs[1]?.angles).toEqual({ coxa: 4, femur: 5, tibia: 6 });
    expect(replay.snapshotAt(0).legs[1]?.angles).toEqual({ coxa: 1, femur: 2, tibia: 3 });
    expect(replay.snapshotAt(39.9).legs[1]?.receivedAt).toBe(20);
  });

  it("starts with the log's geometry and no legs, as a viewer does on hello", () => {
    const replay = createReplay(log(status(10, { coxa: 1, femur: 2, tibia: 3 })));
    const start = replay.snapshotAt(0);
    expect(start.geometry).toEqual(geometry);
    expect(start.connection).toBe("connected");
    expect(start.legs).toEqual({});
  });

  it("shows the state, switch states and clamped flag from the leg's status", () => {
    const switches = { ...open, femurLimit: true, footTouch: true };
    const replay = createReplay(log(status(0, { coxa: 1, femur: 2, tibia: 3 }, { state: LegState.Hold, switches, setpointClamped: true })));
    expect(replay.snapshotAt(0).legs[1]).toEqual({
      leg: 1,
      angles: { coxa: 1, femur: 2, tibia: 3 },
      state: "Hold",
      switches,
      setpointClamped: true,
      receivedAt: 0,
    });
  });

  it("shows the commanded joint angles from the setpoints the brain sent", () => {
    const replay = createReplay(
      log(tx(5, encodeJointSetpoint({ leg: 1, angles: { coxa: 10, femur: 20, tibia: 30 }, sequence: 1 })), tx(25, encodeJointSetpoint({ leg: 1, angles: { coxa: 11, femur: 21, tibia: 31 }, sequence: 2 }))),
    );
    expect(replay.snapshotAt(4).commanded[1]).toBeUndefined();
    expect(replay.snapshotAt(10).commanded[1]).toEqual({ coxa: 10, femur: 20, tibia: 30 });
    expect(replay.snapshotAt(30).commanded[1]).toEqual({ coxa: 11, femur: 21, tibia: 31 });
  });

  it("shows the chip ID the leg reported and why it faulted", () => {
    const replay = createReplay(
      log(
        status(0, { coxa: 0, femur: 0, tibia: 0 }, { state: LegState.Uncalibrated }),
        rx(1, encodeCommandReply({ leg: 1, reply: "identity", chipId: "514d00000001", protocolVersion: "0.3" })),
        tx(50, encodeEmergencyStop()),
        rx(51, encodeFaultReport({ leg: 1, fault: FaultCode.LimitSwitch, joint: "femur" })),
        status(60, { coxa: 0, femur: 0, tibia: 0 }, { state: LegState.Fault }),
      ),
    );
    expect(replay.snapshotAt(0.5).sessions[1]).toBeUndefined();
    expect(replay.snapshotAt(10).sessions[1]).toEqual({ leg: 1, chipId: "514d00000001" });
    expect(replay.snapshotAt(60).sessions[1]).toEqual({ leg: 1, chipId: "514d00000001", fault: { fault: "LimitSwitch", joint: "femur" } });
    expect(replay.snapshotAt(60).legs[1]?.state).toBe("Fault");
  });

  it("shows why the brain wouldn't drive a leg, from its session events, until the leg is identified again", () => {
    const message = "leg 1: no joint calibration for leg controller 514d00000001: it stays Uncalibrated";
    const replay = createReplay(
      log(
        rx(1, encodeCommandReply({ leg: 1, reply: "identity", chipId: "514d00000001", protocolVersion: "0.3" })),
        { type: "sessionEvent", t: 1, leg: 1, kind: "identified", chipId: "514d00000001", message: "leg 1: leg controller 514d00000001" },
        { type: "sessionEvent", t: 2, leg: 1, kind: "noCalibration", chipId: "514d00000001", message },
        rx(90, encodeCommandReply({ leg: 1, reply: "identity", chipId: "514d00000009", protocolVersion: "0.3" })),
      ),
    );
    expect(replay.snapshotAt(2).sessions[1]).toEqual({ leg: 1, chipId: "514d00000001", problem: { kind: "noCalibration", message } });
    expect(replay.snapshotAt(90).sessions[1]).toEqual({ leg: 1, chipId: "514d00000009" });
  });

  it("forgets a fault once the leg is out of Fault, as the brain does, and shows the next one", () => {
    const replay = createReplay(
      log(
        rx(1, encodeFaultReport({ leg: 1, fault: FaultCode.Stall, joint: "tibia" })),
        status(2, { coxa: 0, femur: 0, tibia: 0 }, { state: LegState.Fault }),
        status(3, { coxa: 0, femur: 0, tibia: 0 }, { state: LegState.Uncalibrated }),
        { type: "sessionEvent", t: 4, leg: 1, kind: "calibrationUploaded", message: "leg 1: uploaded" },
        rx(5, encodeFaultReport({ leg: 1, fault: FaultCode.EmergencyStop, joint: undefined })),
      ),
    );
    expect(replay.snapshotAt(2).sessions[1]?.fault).toEqual({ fault: "Stall", joint: "tibia" });
    expect(replay.snapshotAt(5).sessions[1]?.fault).toEqual({ fault: "EmergencyStop" });
  });

  it("clears why the brain wouldn't drive a leg once it uploads the leg's calibration after all", () => {
    const replay = createReplay(
      log(
        { type: "sessionEvent", t: 1, leg: 1, kind: "noCalibration", message: "leg 1: no calibration" },
        { type: "sessionEvent", t: 2, leg: 1, kind: "calibrationUploaded", message: "leg 1: uploaded" },
      ),
    );
    expect(replay.snapshotAt(1).sessions[1]?.problem).toBeDefined();
    expect(replay.snapshotAt(2).sessions[1]).toEqual({ leg: 1 });
  });

  it("shows the foot targets the brain accepted", () => {
    const replay = createReplay(log({ type: "footTarget", t: 3, leg: 1, target: { x: 130, y: 0, z: -110 }, angles: { coxa: 0, femur: 16, tibia: 109 } }));
    expect(replay.snapshotAt(2).footTargets[1]).toBeUndefined();
    expect(replay.snapshotAt(3).footTargets[1]).toEqual({ x: 130, y: 0, z: -110 });
  });

  it("lists the brain's newest session events up to a moment", () => {
    const event = (t: number, message: string): Body => ({ type: "sessionEvent", t, leg: 1, kind: "resumed", message });
    const replay = createReplay(log(event(1, "a"), event(2, "b"), event(3, "c")));
    expect(replay.eventsAt(2.5, 5).map((e) => e.message)).toEqual(["a", "b"]);
    expect(replay.eventsAt(3, 2).map((e) => e.message)).toEqual(["b", "c"]);
    expect(replay.eventsAt(0, 5)).toEqual([]);
  });

  it("skips frames it can't decode, as the brain does", () => {
    const replay = createReplay(log(rx(0, { id: 0x101, data: Uint8Array.of(1) }), status(1, { coxa: 1, femur: 2, tibia: 3 })));
    expect(replay.snapshotAt(1).legs[1]?.angles).toEqual({ coxa: 1, femur: 2, tibia: 3 });
  });

  it("gives the same answer at any moment of a long log, whatever order it is asked in", () => {
    const entries: Body[] = [];
    for (let i = 0; i < 3000; i++) entries.push(status(i * 20, { coxa: i / 100, femur: 0, tibia: 0 }));
    const replay = createReplay(log(...entries));
    for (const t of [59_990, 10, 31_337, 0, 20_000, 45_019.5]) {
      expect(replay.snapshotAt(t).legs[1]?.angles.coxa).toBeCloseTo(Math.floor(t / 20) / 100, 2);
    }
    expect(replay.snapshotAt(-5).legs).toEqual({});
    expect(replay.snapshotAt(1e9).legs[1]?.receivedAt).toBe(59_980);
  });

  it("handles an empty log", () => {
    const replay = createReplay(log());
    expect(replay.duration).toBe(0);
    expect(replay.snapshotAt(0).legs).toEqual({});
  });
});
