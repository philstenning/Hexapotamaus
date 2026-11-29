import { describe, expect, it } from "vitest";
import { forwardKinematics, type JointRanges, type Point3 } from "@hexapotamaus/kinematics";
import { ManualClock, createInProcessBus, decodeFrame, type CanFrame, type JointAngles } from "@hexapotamaus/protocol";
import { startSimulatedLeg } from "@hexapotamaus/sim";
import { UnreachableTargetError, createFootTargets, startControlLoop, startLegSessions, startStatusMonitor } from "./index.ts";
import { simulatedLegCalibrations } from "./simulated-leg-calibrations.ts";

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const ranges: JointRanges = { coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 150 } };
const distance = (a: Point3, b: Point3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The brain and a simulated leg 2 on an in-process bus, with a tap recording every setpoint frame sent. */
function setup() {
  const bus = createInProcessBus();
  const clock = new ManualClock();
  startSimulatedLeg({ transport: bus.connect(), clock, leg: 2 });
  const sent: JointAngles[] = [];
  bus.connect().onFrame((frame: CanFrame) => {
    const message = decodeFrame(frame);
    if (message?.kind === "jointSetpoint") sent.push(message.angles);
  });
  const brain = bus.connect();
  const monitor = startStatusMonitor(brain);
  const targets = createFootTargets({ geometry, ranges });
  const sessions = startLegSessions({ transport: brain, clock, calibrations: simulatedLegCalibrations });
  startControlLoop({ transport: brain, clock, setpoints: (now) => sessions.setpoints(targets.setpoints(), now) });
  return { clock, sent, monitor, targets };
}

describe("foot targets", () => {
  it("moves the simulated leg's foot to the target", async () => {
    const { clock, monitor, targets } = setup();
    const target = { x: 131.3, y: 17.7, z: -104.9 };
    targets.set(2, target);
    await clock.sleep(6000); // about 100° of tibia from 0° at the 20°/s start-up speed
    const actual = forwardKinematics(geometry, monitor.latest(2)!.angles).foot;
    // The protocol carries 0.01° steps: at most ~0.05 mm at the foot.
    expect(distance(actual, target)).toBeLessThan(0.1);
  });

  it("sends the joint angles at the protocol's full 0.01° precision, not whole degrees", async () => {
    const { clock, sent, targets } = setup();
    const angles = targets.set(2, { x: 131.3, y: 17.7, z: -104.9 });
    await clock.sleep(6000); // past the start-up ramp
    const last = sent.at(-1)!;
    for (const joint of ["coxa", "femur", "tibia"] as const) {
      expect(last[joint]).toBeCloseTo(angles[joint], 2);
      expect(Number.isInteger(last[joint])).toBe(false);
    }
  });

  it("refuses an unreachable target with an explicit error, and sends nothing", async () => {
    const { clock, sent, targets } = setup();
    expect(() => targets.set(2, { x: 400, y: 0, z: 0 })).toThrow(UnreachableTargetError);
    await clock.sleep(200);
    expect(sent).toEqual([]);
  });

  it("says why a target is unreachable", () => {
    const { targets } = setup();
    let error: unknown;
    try {
      targets.set(2, { x: 20, y: 130, z: -110 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(UnreachableTargetError);
    expect(error).toMatchObject({ reason: "outsideJointRange", joint: "coxa", leg: 2, target: { x: 20, y: 130, z: -110 } });
    expect((error as Error).message).toMatch(/leg 2.*coxa/);
  });

  it("keeps the leg at its last reachable target when a new one is refused", async () => {
    const { clock, sent, targets } = setup();
    const angles = targets.set(2, { x: 130, y: 0, z: -110 });
    await clock.sleep(100);
    expect(() => targets.set(2, { x: 0, y: 0, z: -110 })).toThrow(/coxa joint's axis/);
    const before = sent.length;
    await clock.sleep(100);
    expect(sent.length).toBeGreaterThan(before);
    for (const frame of sent.slice(before)) expect(frame.coxa).toBeCloseTo(angles.coxa, 2);
    expect(targets.get(2)?.target).toEqual({ x: 130, y: 0, z: -110 });
  });
});
