import { describe, expect, it } from "vitest";
import {
  FaultCode,
  JOINTS,
  LegState,
  ManualClock,
  createInProcessBus,
  decodeFrame,
  encodeEmergencyStop,
  type JointAngles,
  type JointSetpoint,
  type LegCalibration,
  type LegPosition,
  type LegStatus,
} from "@hexapotamaus/protocol";
import { simulatedChipId, startSimulatedLeg } from "@hexapotamaus/sim";
import {
  DEFAULT_STARTUP_SPEED_DEG_PER_S,
  startControlLoop,
  startLegSessions,
  type CalibrationRecord,
  type LegSessionEvent,
} from "./index.ts";

const joint = (servoId: number, min: number, max: number) => ({ servoId, direction: 1, offset: 0, scale: 1, min, max }) as const;
const calibration: LegCalibration = { coxa: joint(1, -60, 60), femur: joint(2, -60, 90), tibia: joint(3, 0, 150) };
const STANCE: JointAngles = { coxa: 0, femur: 16, tibia: 109 };
const maxError = (a: JointAngles, b: JointAngles) => Math.max(...JOINTS.map((j) => Math.abs(a[j] - b[j])));

/**
 * The brain's leg sessions and control loop, driving simulated leg 1 on an in-process
 * bus, with a tap recording every setpoint and status frame in time order.
 */
function setup(options: { initialAngles?: JointAngles; records?: CalibrationRecord[]; simLeg?: LegPosition; wanted?: () => JointAngles | undefined } = {}) {
  const bus = createInProcessBus();
  const clock = new ManualClock();
  const simLeg = options.simLeg ?? 1;
  const sim = startSimulatedLeg({ transport: bus.connect(), clock, leg: simLeg, initialAngles: options.initialAngles });
  const records = options.records ?? [{ chipId: simulatedChipId(1), leg: 1, joints: calibration }];
  const frames: ({ at: number } & ({ kind: "setpoint"; setpoint: JointSetpoint } | { kind: "status"; status: LegStatus }))[] = [];
  bus.connect().onFrame((frame) => {
    const message = decodeFrame(frame);
    if (message?.kind === "jointSetpoint") frames.push({ at: clock.now(), kind: "setpoint", setpoint: message });
    if (message?.kind === "legStatus") frames.push({ at: clock.now(), kind: "status", status: message });
  });
  const brain = bus.connect();
  const sessions = startLegSessions({
    transport: brain,
    clock,
    calibrations: (chipId) => records.find((r) => r.chipId === chipId),
  });
  const events: LegSessionEvent[] = [];
  sessions.onEvent((e) => events.push(e));
  const wanted = options.wanted ?? (() => STANCE);
  const loop = startControlLoop({
    transport: brain,
    clock,
    setpoints: (now) => {
      const angles = wanted();
      return sessions.setpoints(angles ? { [simLeg]: angles } : {}, now);
    },
  });
  const setpoints = () => frames.flatMap((f) => (f.kind === "setpoint" ? [{ at: f.at, ...f.setpoint }] : []));
  const statuses = () => frames.flatMap((f) => (f.kind === "status" ? [{ at: f.at, ...f.status }] : []));
  return { bus, clock, sim, sessions, events, loop, frames, setpoints, statuses };
}

describe("leg sessions", () => {
  it("looks up the leg's calibration by its chip ID and uploads it, making the leg Ready", async () => {
    const { clock, statuses, events, sessions } = setup();
    await clock.sleep(200);
    expect(statuses().at(-1)?.state).toBe(LegState.Ready);
    expect(sessions.info(1)).toMatchObject({ chipId: "514d00000001", problem: undefined });
    expect(events.map((e) => e.kind)).toEqual(["identified", "calibrationUploaded"]);
  });

  it("asks a leg that started before the brain for its chip ID", async () => {
    const bus = createInProcessBus();
    const clock = new ManualClock();
    startSimulatedLeg({ transport: bus.connect(), clock, leg: 1 }); // announces to nobody
    await clock.sleep(100);
    const sessions = startLegSessions({
      transport: bus.connect(),
      clock,
      calibrations: () => ({ chipId: simulatedChipId(1), leg: 1, joints: calibration }),
    });
    await clock.sleep(100);
    expect(sessions.info(1)?.chipId).toBe("514d00000001");
  });

  it("sends nothing before the leg's status, and starts from the angles it reports", async () => {
    const initial = { coxa: 12.34, femur: -5.5, tibia: 80 };
    const { clock, frames, setpoints } = setup({ initialAngles: initial });
    await clock.sleep(300);
    const first = frames.findIndex((f) => f.kind === "setpoint");
    expect(first).toBeGreaterThan(0);
    // Every frame before the first setpoint is a status, and the last of them says Ready.
    expect(frames.slice(0, first).every((f) => f.kind === "status")).toBe(true);
    const readyStatus = frames.slice(0, first).findLast((f) => f.kind === "status");
    expect(readyStatus?.kind === "status" && readyStatus.status.state).toBe(LegState.Ready);
    expect(maxError(setpoints()[0]!.angles, initial)).toBeLessThanOrEqual(0.01);
  });

  it("ramps a leg that starts far from the wanted pose at the start-up speed, never jumping", async () => {
    const initial = { coxa: 40, femur: -40, tibia: 140 };
    const { clock, setpoints, statuses } = setup({ initialAngles: initial });
    await clock.sleep(5000);
    const sent = setpoints();
    expect(maxError(sent[0]!.angles, initial)).toBeLessThanOrEqual(0.01);
    const perTick = (DEFAULT_STARTUP_SPEED_DEG_PER_S * 20) / 1000;
    for (let i = 1; i < sent.length; i++) {
      expect(maxError(sent[i]!.angles, sent[i - 1]!.angles), `setpoint ${i}`).toBeLessThanOrEqual(perTick + 0.01);
    }
    // The leg itself never moves faster than the start-up speed (plus the 0.01° wire rounding).
    const seen = statuses();
    for (let i = 1; i < seen.length; i++) {
      const dt = seen[i]!.at - seen[i - 1]!.at;
      expect(maxError(seen[i]!.angles, seen[i - 1]!.angles)).toBeLessThanOrEqual((DEFAULT_STARTUP_SPEED_DEG_PER_S * dt) / 1000 + 0.02);
    }
    // 56° of femur at 20°/s takes 2.8 s; by 5 s it is there.
    expect(maxError(seen.at(-1)!.angles, STANCE)).toBeLessThanOrEqual(0.01);
  });

  it("follows the wanted pose directly once the ramp has caught up", async () => {
    let wanted = STANCE;
    const { clock, setpoints } = setup({ initialAngles: STANCE, wanted: () => wanted });
    await clock.sleep(200);
    wanted = { ...STANCE, coxa: 10 };
    await clock.sleep(20);
    expect(setpoints().at(-1)!.angles.coxa).toBe(10);
  });

  it("reports a chip ID with no calibration, and never drives that leg", async () => {
    const { clock, statuses, events, setpoints, sessions } = setup({ records: [] });
    await clock.sleep(2500);
    expect(events).toEqual([expect.objectContaining({ kind: "identified" }), expect.objectContaining({ kind: "noCalibration", leg: 1, chipId: "514d00000001" })]);
    expect(events[1]!.message).toMatch(/514d00000001/);
    expect(sessions.info(1)?.problem?.kind).toBe("noCalibration");
    expect(statuses().at(-1)?.state).toBe(LegState.Uncalibrated);
    expect(setpoints()).toEqual([]);
  });

  it("flags a calibration made for another leg position, and doesn't upload it", async () => {
    const { clock, statuses, events, setpoints } = setup({
      simLeg: 3,
      records: [{ chipId: simulatedChipId(3), leg: 5, joints: calibration }],
    });
    await clock.sleep(500);
    expect(events.at(-1)).toMatchObject({ kind: "legMismatch", leg: 3, chipId: "514d00000003" });
    expect(events.at(-1)!.message).toMatch(/leg 5/);
    expect(statuses().at(-1)?.state).toBe(LegState.Uncalibrated);
    expect(setpoints()).toEqual([]);
  });

  it("reports a calibration it can't read, and doesn't drive the leg", async () => {
    const bus = createInProcessBus();
    const clock = new ManualClock();
    startSimulatedLeg({ transport: bus.connect(), clock, leg: 1 });
    const sessions = startLegSessions({
      transport: bus.connect(),
      clock,
      calibrations: () => Promise.reject(new TypeError("joint range femur must be { min, max }")),
    });
    const events: LegSessionEvent[] = [];
    sessions.onEvent((e) => events.push(e));
    await clock.sleep(100);
    await new Promise((resolve) => setImmediate(resolve));
    expect(events.at(-1)).toMatchObject({ kind: "badCalibration", message: expect.stringMatching(/femur/) });
  });

  it("resumes a held leg from where it holds, and ramps from there", async () => {
    let wanted: JointAngles | undefined = STANCE;
    const { clock, statuses, setpoints, events } = setup({ initialAngles: STANCE, wanted: () => wanted });
    await clock.sleep(300);
    wanted = undefined; // the brain stops sending: the leg holds
    await clock.sleep(300);
    expect(statuses().at(-1)?.state).toBe(LegState.Hold);
    const heldAt = statuses().at(-1)!.angles;
    const resumeFrom = setpoints().length;
    wanted = { ...STANCE, coxa: 30 };
    await clock.sleep(200);
    expect(statuses().at(-1)?.state).toBe(LegState.Ready);
    expect(events.some((e) => e.kind === "resumed")).toBe(true);
    const after = setpoints().slice(resumeFrom);
    expect(maxError(after[0]!.angles, heldAt)).toBeLessThanOrEqual(0.01);
    expect(after.at(-1)!.angles.coxa).toBeLessThan(STANCE.coxa + 5); // still ramping slowly
  });

  it("stops driving a faulted leg and reports the fault once", async () => {
    const { bus, clock, setpoints, events, sessions } = setup();
    await clock.sleep(300);
    bus.connect().send(encodeEmergencyStop());
    const before = setpoints().length;
    await clock.sleep(2500);
    expect(setpoints().length).toBeLessThanOrEqual(before + 1);
    expect(events.filter((e) => e.kind === "fault")).toEqual([expect.objectContaining({ leg: 1, message: expect.stringMatching(/EmergencyStop/) })]);
    expect(sessions.info(1)?.fault).toEqual({ fault: FaultCode.EmergencyStop, joint: undefined });
  });

  it("calibrates a leg again after it restarts", async () => {
    const { bus, clock, sim, statuses, events } = setup();
    await clock.sleep(300);
    sim.stop();
    startSimulatedLeg({ transport: bus.connect(), clock, leg: 1 });
    await clock.sleep(300);
    expect(statuses().at(-1)?.state).toBe(LegState.Ready);
    expect(events.filter((e) => e.kind === "calibrationUploaded")).toHaveLength(2);
  });
});
