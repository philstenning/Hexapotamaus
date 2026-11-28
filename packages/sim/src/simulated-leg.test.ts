import { describe, expect, it } from "vitest";
import {
  ManualClock,
  createInProcessBus,
  decodeLegStatus,
  encodeJointSetpoint,
  statusId,
  type LegStatus,
} from "@hexapotamaus/protocol";
import {
  DEFAULT_FOOT_LOADED_TRAVEL_MM,
  DEFAULT_FOOT_TOUCH_TRAVEL_MM,
  DEFAULT_FOOT_TRAVEL_MM,
  startSimulatedLeg,
} from "./index.ts";

// The protocol behaviour is covered by the conformance suite (packages/conformance).
// These tests cover the simulated leg's own options.

function rig(options: { initialAngles?: { coxa: number; femur: number; tibia: number }; maxJointSpeedDegPerS?: number }) {
  const bus = createInProcessBus();
  const clock = new ManualClock();
  const brain = bus.connect();
  const statuses: LegStatus[] = [];
  brain.onFrame((frame) => {
    if (frame.id === statusId(2)) statuses.push(decodeLegStatus(frame));
  });
  const leg = startSimulatedLeg({ transport: bus.connect(), clock, leg: 2, ...options });
  return { clock, brain, statuses, leg };
}

describe("simulated leg", () => {
  it("starts at its initial joint angles", async () => {
    const { clock, statuses } = rig({ initialAngles: { coxa: 5, femur: -10, tibia: 20 } });
    await clock.sleep(20);
    expect(statuses.at(-1)?.angles).toEqual({ coxa: 5, femur: -10, tibia: 20 });
  });

  it("moves no faster than its configured maximum joint speed", async () => {
    const { clock, brain, statuses } = rig({ maxJointSpeedDegPerS: 50 });
    brain.send(encodeJointSetpoint({ leg: 2, angles: { coxa: 0, femur: 90, tibia: 0 }, sequence: 0 }));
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

  it("stops sending once stopped", async () => {
    const { clock, statuses, leg } = rig({});
    await clock.sleep(100);
    leg.stop();
    const count = statuses.length;
    await clock.sleep(100);
    expect(statuses.length).toBe(count);
  });
});
