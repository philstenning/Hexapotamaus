import { describe, expect, it } from "vitest";
import {
  ManualClock,
  calibrationCommands,
  createInProcessBus,
  decodeCommandReply,
  decodeLegStatus,
  encodeCommand,
  encodeJointSetpoint,
  commandReplyId,
  statusId,
  type CommandReply,
  type LegCalibration,
  type LegStatus,
} from "@hexapotamaus/protocol";
import {
  DEFAULT_FOOT_LOADED_TRAVEL_MM,
  DEFAULT_FOOT_TOUCH_TRAVEL_MM,
  DEFAULT_FOOT_TRAVEL_MM,
  simulatedChipId,
  startSimulatedLeg,
} from "./index.ts";

const wide = (servoId: number) => ({ servoId, direction: 1, offset: 0, scale: 1, min: -180, max: 180 }) as const;
const calibration: LegCalibration = { coxa: wide(1), femur: wide(2), tibia: wide(3) };

// The protocol behaviour is covered by the conformance suite (packages/conformance).
// These tests cover the simulated leg's own options.

function rig(options: { initialAngles?: { coxa: number; femur: number; tibia: number }; maxJointSpeedDegPerS?: number; chipId?: string }) {
  const bus = createInProcessBus();
  const clock = new ManualClock();
  const brain = bus.connect();
  const statuses: LegStatus[] = [];
  const replies: CommandReply[] = [];
  brain.onFrame((frame) => {
    if (frame.id === statusId(2)) statuses.push(decodeLegStatus(frame));
    if (frame.id === commandReplyId(2)) replies.push(decodeCommandReply(frame));
  });
  const leg = startSimulatedLeg({ transport: bus.connect(), clock, leg: 2, ...options });
  const calibrate = () => calibrationCommands(calibration).forEach((c) => brain.send(encodeCommand(2, c)));
  return { clock, brain, statuses, replies, leg, calibrate };
}

describe("simulated leg", () => {
  it("starts at its initial joint angles", async () => {
    const { clock, statuses } = rig({ initialAngles: { coxa: 5, femur: -10, tibia: 20 } });
    await clock.sleep(20);
    expect(statuses.at(-1)?.angles).toEqual({ coxa: 5, femur: -10, tibia: 20 });
  });

  it("moves no faster than its configured maximum joint speed", async () => {
    const { clock, brain, statuses, calibrate } = rig({ maxJointSpeedDegPerS: 50 });
    calibrate();
    let sequence = 0;
    const send = () => brain.send(encodeJointSetpoint({ leg: 2, angles: { coxa: 0, femur: 90, tibia: 0 }, sequence: sequence++ }));
    send();
    clock.setInterval(send, 20);
    await clock.sleep(1000);
    expect(statuses.at(-1)?.angles.femur).toBeCloseTo(50, 1);
  });

  it("reports the foot switches from its plunger travel", async () => {
    const { clock, statuses, leg } = rig({});
    const footAt = async (travelMm: number) => {
      leg.setFootTravel(travelMm);
      await clock.sleep(20);
      const { footTouch, footLoaded } = statuses.at(-1)!.switches;
      return { footTouch, footLoaded };
    };
    expect(await footAt(0)).toEqual({ footTouch: false, footLoaded: false });
    expect(await footAt(DEFAULT_FOOT_TOUCH_TRAVEL_MM)).toEqual({ footTouch: true, footLoaded: false });
    expect(await footAt(DEFAULT_FOOT_LOADED_TRAVEL_MM - 0.1)).toEqual({ footTouch: true, footLoaded: false });
    expect(await footAt(DEFAULT_FOOT_LOADED_TRAVEL_MM)).toEqual({ footTouch: true, footLoaded: true });
    expect(await footAt(0.5)).toEqual({ footTouch: false, footLoaded: false });
  });

  it("refuses foot travel outside the plunger's stroke", () => {
    const { leg } = rig({});
    expect(() => leg.setFootTravel(-0.1)).toThrow(RangeError);
    expect(() => leg.setFootTravel(DEFAULT_FOOT_TRAVEL_MM + 0.1)).toThrow(RangeError);
  });

  it("announces its chip ID on connecting, and answers identify with it: by default 514d then its leg position", async () => {
    const { clock, brain, replies } = rig({});
    expect(replies).toEqual([{ leg: 2, reply: "identity", chipId: "514d00000002", protocolVersion: "0.3" }]);
    expect(simulatedChipId(2)).toBe("514d00000002");
    const other = rig({ chipId: "a1b2c3d4e5f6" });
    other.brain.send(encodeCommand(2, { command: "identify" }));
    await clock.sleep(20);
    expect(other.replies.map((r) => r.reply === "identity" && r.chipId)).toEqual(["a1b2c3d4e5f6", "a1b2c3d4e5f6"]);
    brain.send(encodeCommand(0, { command: "identify" }));
    expect(replies).toHaveLength(2);
  });

  it("reports a tripped limit switch in its status until it is released", async () => {
    const { clock, statuses, leg } = rig({});
    leg.setLimitSwitch("tibia", true);
    await clock.sleep(20);
    expect(statuses.at(-1)?.switches.tibiaLimit).toBe(true);
    leg.setLimitSwitch("tibia", false);
    await clock.sleep(20);
    expect(statuses.at(-1)?.switches.tibiaLimit).toBe(false);
  });

  it("stops sending once stopped", async () => {
    const { clock, statuses, leg } = rig({});
    await clock.sleep(100);
    leg.stop();
    const count = statuses.length;
    await clock.sleep(100);
    expect(statuses.length).toBe(count);
  });
});
