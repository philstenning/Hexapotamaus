import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CommandResult,
  FAULT_REPORT_PERIOD_MS,
  FaultCode,
  HOLD_AFTER_MS,
  JOINTS,
  LEG_POSITIONS,
  LegState,
  PROTOCOL_VERSION,
  SETPOINT_PERIOD_MS,
  STATUS_PERIOD_MS,
  calibrationCommands,
  encodeJointSetpoint,
  jointSetpointId,
  statusId,
  type CommandName,
  type CommandReply,
  type Joint,
  type JointAngles,
  type LegCalibration,
  type LegPosition,
  type LegStatus,
} from "@hexapotamaus/protocol";
import { LegDriver } from "./leg-driver.ts";
import type { InjectedFault, LegConnection, LegTarget } from "./target.ts";

const DEFAULT_POSES: readonly [JointAngles, JointAngles] = [
  { coxa: 10, femur: 15, tibia: -20 },
  { coxa: -10, femur: -5, tibia: 10 },
];

const identity = (servoId: number) => ({ servoId, direction: 1, offset: 0, scale: 1, min: -90, max: 90 }) as const;
const DEFAULT_CALIBRATION: LegCalibration = { coxa: identity(1), femur: identity(2), tibia: identity(3) };

/** How close reported angles must come to a setpoint: twice the 0.01° wire resolution, plus rounding. */
const ANGLE_TOLERANCE_DEG = 0.05;
/** How far a joint with torque off may drift (a real leg sags a little): well short of following a setpoint. */
const TORQUE_OFF_DRIFT_DEG = 1;
/** Extra time allowed on top of the travel time at maximum joint speed. */
const SETTLE_MS = 500;
/** How soon a leg must visibly start following a new setpoint: three setpoint periods, under the 100 ms hold. */
const RESPONSE_MS = 3 * SETPOINT_PERIOD_MS;
/** How long the suite watches a leg to show it does *not* move. */
const OBSERVE_MS = 300;
/** Real legs run on real time, so give each test room. */
const TEST_TIMEOUT_MS = 20_000;

const isResult =
  (command: CommandName) =>
  (reply: CommandReply): reply is Extract<CommandReply, { reply: "result" }> =>
    reply.reply === "result" && reply.command === command;
const isIdentity = (reply: CommandReply): reply is Extract<CommandReply, { reply: "identity" }> => reply.reply === "identity";

/**
 * The protocol conformance suite (docs/protocol.md). It drives a leg only
 * through CAN frames, so it runs unchanged against any {@link LegTarget}.
 * Every test starts with a leg that has just powered on.
 */
export function describeLegConformance(target: LegTarget): void {
  const [poseA, poseB] = target.poses ?? DEFAULT_POSES;
  const calibration = target.calibration ?? DEFAULT_CALIBRATION;
  const maxSpeed = target.maxJointSpeedDegPerS / 1000; // °/ms

  describe(`leg conformance: ${target.name}`, () => {
    let connection: LegConnection;
    let driver: LegDriver;

    beforeEach(async () => {
      connection = await target.connect();
      driver = new LegDriver(connection, target.leg);
      await driver.waitForStatus();
    });

    afterEach(async () => {
      driver.close();
      await connection.close();
    });

    const near =
      (pose: JointAngles, tolerance = ANGLE_TOLERANCE_DEG) =>
      (status: LegStatus) =>
        JOINTS.every((j) => Math.abs(status.angles[j] - pose[j]) <= tolerance);

    /** True once some joint has moved at least 0.5° from `from` towards `to`. */
    const movedTowards = (from: JointAngles, to: JointAngles) => (status: LegStatus) =>
      JOINTS.some((j) => Math.sign(to[j] - from[j]) * (status.angles[j] - from[j]) >= 0.5);

    function travelMs(from: JointAngles, to: JointAngles): number {
      return Math.max(...JOINTS.map((j) => Math.abs(to[j] - from[j]))) / maxSpeed + SETTLE_MS;
    }

    /** Uploads the calibration and waits for Ready. Setpoints must follow within 100 ms, or the leg holds. */
    async function calibrate(upload = calibration): Promise<LegStatus> {
      driver.uploadCalibration(upload);
      return driver.waitFor("Ready", (s) => s.state === LegState.Ready, 500);
    }

    async function moveTo(pose: JointAngles, firstSequence = 0) {
      const start = await driver.waitForStatus();
      const stream = driver.stream(pose, firstSequence);
      await driver.waitFor(`joints near ${JSON.stringify(pose)}`, near(pose), travelMs(start.angles, pose));
      return stream;
    }

    /** Watches the leg for a while and checks every status is near `pose` and satisfies `also`. */
    async function expectToStayAt(pose: JointAngles, also: (status: LegStatus) => boolean = () => true, tolerance = ANGLE_TOLERANCE_DEG) {
      const since = driver.clock.now();
      await driver.clock.sleep(OBSERVE_MS);
      const seen = driver.statusesSince(since);
      expect(seen.length).toBeGreaterThan(0);
      for (const { status } of seen) {
        expect(status).toSatisfy(near(pose, tolerance));
        expect(status).toSatisfy(also);
      }
    }

    async function expectReply(command: CommandName, result: CommandResult, since: number) {
      const reply = await driver.waitForReply(`a ${command} reply`, since, isResult(command));
      expect(reply.result, `${command} result`).toBe(result);
    }

    describe("power-on and calibration", () => {
      it(
        "reports a well-formed status frame about every 20 ms",
        async () => {
          const since = driver.clock.now();
          await driver.clock.sleep(1000);
          const count = driver.statusesSince(since).length;
          expect(count).toBeGreaterThanOrEqual(1000 / STATUS_PERIOD_MS - 10);
          expect(count).toBeLessThanOrEqual(1000 / STATUS_PERIOD_MS + 10);
          expect(driver.malformed).toEqual([]);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "answers identify with its chip ID and protocol version, to its own node or to every leg",
        async () => {
          let since = driver.clock.now();
          driver.command({ command: "identify" });
          const direct = await driver.waitForReply("an identity", since, isIdentity);
          expect(direct.chipId).toMatch(/^[0-9a-f]{12}$/);
          expect(direct.protocolVersion).toBe(PROTOCOL_VERSION);
          since = driver.clock.now();
          driver.command({ command: "identify" }, 0);
          const broadcast = await driver.waitForReply("an identity", since, isIdentity);
          expect(broadcast.chipId).toBe(direct.chipId);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "starts Uncalibrated, and doesn't move on setpoints before its calibration arrives",
        async () => {
          const start = driver.latest()!;
          expect(start.state).toBe(LegState.Uncalibrated);
          driver.stream(poseA);
          await expectToStayAt(start.angles, (s) => s.state === LegState.Uncalibrated);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "acknowledges each calibration command, and becomes Ready only once every joint has both",
        async () => {
          const commands = calibrationCommands(calibration);
          const since = driver.clock.now();
          for (const command of commands.slice(0, -1)) driver.command(command);
          await driver.clock.sleep(OBSERVE_MS);
          const replies = driver.replies.filter((r) => r.at >= since).map((r) => r.message);
          expect(replies).toHaveLength(commands.length - 1);
          for (const reply of replies) expect(reply).toMatchObject({ reply: "result", result: CommandResult.Ok });
          expect(driver.latest()?.state).toBe(LegState.Uncalibrated);

          driver.command(commands.at(-1)!);
          await driver.waitFor("Ready", (s) => s.state === LegState.Ready, 500);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "causes no motion on becoming Ready: the reported angles don't change until setpoints arrive",
        async () => {
          // Compare Ready with Ready: Uncalibrated, a leg reports its servos' angles, not joint angles.
          const ready = await calibrate();
          await expectToStayAt(ready.angles);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "refuses a range with its minimum above its maximum, and stays Uncalibrated",
        async () => {
          const since = driver.clock.now();
          driver.uploadCalibration({ ...calibration, femur: { ...calibration.femur, min: 10, max: -10 } });
          await driver.waitForReply("a bad-value reply", since, (r): r is CommandReply => r.reply === "result" && r.result === CommandResult.BadValue);
          await expectToStayAt(driver.latest()!.angles, (s) => s.state === LegState.Uncalibrated);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "refuses a new calibration once Ready",
        async () => {
          await calibrate();
          const since = driver.clock.now();
          driver.command(calibrationCommands(calibration)[0]!);
          await expectReply("jointCalibration", CommandResult.WrongState, since);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "faults with torque off, naming the joint, when the calibration puts a joint outside its allowed range",
        async () => {
          const { coxa } = driver.latest()!.angles;
          const since = driver.clock.now();
          driver.uploadCalibration({ ...calibration, coxa: { ...calibration.coxa, min: coxa + 10, max: coxa + 20 } });
          await driver.waitFor("Fault", (s) => s.state === LegState.Fault, 500);
          expect(await driver.waitForFault(since)).toEqual({ leg: target.leg, fault: FaultCode.JointOutOfRange, joint: "coxa" });
        },
        TEST_TIMEOUT_MS,
      );
    });

    describe("following setpoints", () => {
      beforeEach(async () => {
        await calibrate();
      });

      it(
        "converges on streamed setpoints, and reports Ready while following them",
        async () => {
          const stream = await moveTo(poseA);
          const atA = driver.clock.now();
          stream.setAngles(poseB);
          await driver.waitFor("joints near pose B", near(poseB), travelMs(poseA, poseB));
          for (const { status } of driver.statusesSince(atA)) expect(status.state).toBe(LegState.Ready);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "smooths a large step into a ramp no faster than its maximum joint speed",
        async () => {
          const stream = await moveTo(poseA);
          const stepAt = driver.clock.now();
          stream.setAngles(poseB);
          await driver.waitFor("joints near pose B", near(poseB), travelMs(poseA, poseB));
          // Allow for one control period of sampling skew and the wire rounding.
          const slack = (elapsed: number) => maxSpeed * (elapsed + 10) + 0.1;
          for (const { at, status } of driver.statusesSince(stepAt)) {
            for (const j of JOINTS) {
              expect(Math.abs(status.angles[j] - poseA[j]), `${j} at +${at - stepAt} ms`).toBeLessThanOrEqual(slack(at - stepAt));
            }
          }
          // The first status after the step must still be on its way, not already there.
          const first = driver.statusesSince(stepAt + SETPOINT_PERIOD_MS)[0];
          expect(first?.status).not.toSatisfy(near(poseB));
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "keeps following when the sequence number wraps from 65535 to 0",
        async () => {
          const stream = await moveTo(poseA, 65_520);
          await driver.waitFor("the sequence number to wrap", () => stream.lastSequence < 65_520, 2000);
          stream.setAngles(poseB);
          // Respond at once: a leg that wrongly ignores post-wrap setpoints would hold instead.
          await driver.waitFor("movement towards pose B after the wrap", movedTowards(poseA, poseB), RESPONSE_MS);
          await driver.waitFor("joints near pose B after the wrap", near(poseB), travelMs(poseA, poseB));
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "ignores duplicate and stale setpoints",
        async () => {
          const stream = await moveTo(poseA, 1000);
          const last = stream.lastSequence;
          driver.send(encodeJointSetpoint({ leg: target.leg, angles: poseB, sequence: last }));
          driver.send(encodeJointSetpoint({ leg: target.leg, angles: poseB, sequence: (last + 65_536 - 5) % 65_536 }));
          driver.send(encodeJointSetpoint({ leg: target.leg, angles: poseB, sequence: (last + 40_000) % 65_536 }));
          await expectToStayAt(poseA);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "ignores setpoints addressed to other legs",
        async () => {
          const stream = await moveTo(poseA);
          for (const leg of LEG_POSITIONS) {
            if (leg === target.leg) continue;
            driver.send(encodeJointSetpoint({ leg, angles: poseB, sequence: (stream.lastSequence + 1) % 65_536 }));
          }
          await expectToStayAt(poseA);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "ignores malformed setpoint frames",
        async () => {
          const stream = await moveTo(poseA);
          const good = encodeJointSetpoint({ leg: target.leg, angles: poseB, sequence: (stream.lastSequence + 1) % 65_536 });
          const id = jointSetpointId(target.leg);
          driver.send({ id, data: good.data.subarray(0, 7) });
          driver.send({ id, data: new Uint8Array(0) });
          const reserved = Uint8Array.from(good.data);
          reserved[0] = 0x00;
          reserved[1] = 0x80; // coxa = 0x8000, the reserved angle
          driver.send({ id, data: reserved });
          await expectToStayAt(poseA);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "clamps a setpoint outside a joint's allowed range to the range, and reports it in its status",
        async () => {
          const stream = await moveTo(poseA);
          const { max } = calibration.femur;
          const clamped = { ...poseA, femur: max };
          stream.setAngles({ ...poseA, femur: max + 20 });
          await driver.waitFor("femur at the end of its range", near(clamped), travelMs(poseA, clamped));
          await expectToStayAt(clamped, (s) => s.setpointClamped);
          stream.setAngles(poseA);
          await driver.waitFor("back at pose A, no longer clamped", (s) => near(poseA)(s) && !s.setpointClamped, travelMs(clamped, poseA));
        },
        TEST_TIMEOUT_MS,
      );
    });

    describe("hold and resume", () => {
      beforeEach(async () => {
        await calibrate();
      });

      it(
        "holds about 100 ms after the setpoints stop, where it is, with torque on",
        async () => {
          const stream = await moveTo(poseA);
          stream.stop();
          const stoppedAt = driver.clock.now();
          const held = await driver.waitFor("Hold", (s) => s.state === LegState.Hold, HOLD_AFTER_MS + 3 * STATUS_PERIOD_MS);
          const heldAt = driver.statuses.find((s) => s.status === held)!.at;
          expect(heldAt - stoppedAt).toBeGreaterThanOrEqual(HOLD_AFTER_MS - SETPOINT_PERIOD_MS);
          await expectToStayAt(poseA, (s) => s.state === LegState.Hold);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "doesn't move on setpoints while holding, until it is resumed",
        async () => {
          const first = await moveTo(poseA, 30_000);
          first.stop();
          await driver.waitFor("Hold", (s) => s.state === LegState.Hold, HOLD_AFTER_MS + 3 * STATUS_PERIOD_MS);
          const ignored = driver.stream(poseB, 30_100);
          await expectToStayAt(poseA, (s) => s.state === LegState.Hold);
          ignored.stop();

          const since = driver.clock.now();
          driver.command({ command: "resume" });
          // A restarted brain starts its sequence numbers from 0 again: 0 is "older" than 30 100, but a
          // resumed leg takes the next setpoint whatever its number.
          driver.stream(poseB, 0);
          await expectReply("resume", CommandResult.Ok, since);
          await driver.waitFor("joints near pose B", near(poseB), travelMs(poseA, poseB));
          expect(driver.latest()?.state).toBe(LegState.Ready);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "causes no motion on resuming: it waits for the next setpoint where it holds",
        async () => {
          const first = await moveTo(poseA);
          first.stop();
          await driver.waitFor("Hold", (s) => s.state === LegState.Hold, HOLD_AFTER_MS + 3 * STATUS_PERIOD_MS);
          driver.command({ command: "resume" });
          await driver.waitFor("Ready", (s) => s.state === LegState.Ready, RESPONSE_MS);
          await expectToStayAt(poseA);
        },
        TEST_TIMEOUT_MS,
      );
    });

    it(
      "refuses to resume while Uncalibrated",
      async () => {
        const since = driver.clock.now();
        driver.command({ command: "resume" });
        await expectReply("resume", CommandResult.WrongState, since);
        expect(driver.latest()?.state).toBe(LegState.Uncalibrated);
      },
      TEST_TIMEOUT_MS,
    );

    describe("faults and emergency stop", () => {
      /** Calibrates, sets off from pose A towards pose B, and returns the stream. */
      async function moving() {
        await calibrate();
        const stream = await moveTo(poseA);
        stream.setAngles(poseB);
        await driver.waitFor("movement towards pose B", movedTowards(poseA, poseB), RESPONSE_MS);
        return stream;
      }

      /** Checks the leg is in Fault with torque off: it no longer follows setpoints or resumes. */
      async function expectTorqueOff(): Promise<void> {
        await driver.waitFor("Fault", (s) => s.state === LegState.Fault, RESPONSE_MS);
        await driver.clock.sleep(2 * STATUS_PERIOD_MS);
        const stoppedAt = driver.latest()!.angles;
        const since = driver.clock.now();
        driver.command({ command: "resume" });
        await expectReply("resume", CommandResult.WrongState, since);
        await expectToStayAt(stoppedAt, (s) => s.state === LegState.Fault, TORQUE_OFF_DRIFT_DEG);
      }

      it(
        "faults on an emergency stop, mid-move, and reports it",
        async () => {
          await moving();
          const since = driver.clock.now();
          driver.emergencyStop();
          expect(await driver.waitForFault(since)).toEqual({ leg: target.leg, fault: FaultCode.EmergencyStop, joint: undefined });
          await expectTorqueOff();
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "faults on an emergency stop even while Uncalibrated, and refuses calibration afterwards",
        async () => {
          const since = driver.clock.now();
          driver.emergencyStop();
          expect(await driver.waitForFault(since)).toMatchObject({ fault: FaultCode.EmergencyStop });
          await driver.waitFor("Fault", (s) => s.state === LegState.Fault, RESPONSE_MS);
          const uploadAt = driver.clock.now();
          driver.uploadCalibration(calibration);
          await expectReply("jointCalibration", CommandResult.WrongState, uploadAt);
          expect(driver.latest()?.state).toBe(LegState.Fault);
        },
        TEST_TIMEOUT_MS,
      );

      it(
        "repeats its fault report about once a second while faulted",
        async () => {
          driver.emergencyStop();
          await driver.waitForFault(0);
          const since = driver.clock.now();
          await driver.clock.sleep(2 * FAULT_REPORT_PERIOD_MS + 100);
          const repeats = driver.faults.filter((f) => f.at >= since);
          expect(repeats.length).toBeGreaterThanOrEqual(2);
          expect(repeats.length).toBeLessThanOrEqual(3);
          for (const { message } of repeats) expect(message.fault).toBe(FaultCode.EmergencyStop);
        },
        TEST_TIMEOUT_MS,
      );

      const injected: { name: string; fault: InjectedFault; code: FaultCode }[] = [
        { name: "a tripped femur limit switch", fault: { kind: "limitSwitch", joint: "femur" }, code: FaultCode.LimitSwitch },
        { name: "a tibia servo over-temperature", fault: { kind: "overTemperature", joint: "tibia" }, code: FaultCode.OverTemperature },
        { name: "a coxa servo stall", fault: { kind: "stall", joint: "coxa" }, code: FaultCode.Stall },
      ];
      it.for(injected)(
        "faults on $name, turning torque off and reporting it with the joint",
        { timeout: TEST_TIMEOUT_MS },
        async ({ fault, code }, context) => {
          if (!connection.injectFault) return context.skip("this target can't inject faults");
          await moving();
          const since = driver.clock.now();
          await connection.injectFault(fault);
          expect(await driver.waitForFault(since)).toEqual({ leg: target.leg, fault: code, joint: fault.joint });
          await expectTorqueOff();
          if (fault.kind === "limitSwitch") expect(driver.latest()?.switches[`${fault.joint}Limit` as `${Joint}Limit`]).toBe(true);
        },
      );
    });

    describe("leg position", () => {
      /** A leg position no node on the bus is reporting from. */
      async function freePosition(): Promise<LegPosition> {
        const heard = new Set<number>();
        const off = connection.transport.onFrame((frame) => heard.add(frame.id));
        await driver.clock.sleep(5 * STATUS_PERIOD_MS);
        off();
        const free = LEG_POSITIONS.find((leg) => !heard.has(statusId(leg)));
        if (free === undefined) throw new Error("every leg position is in use");
        return free;
      }

      it(
        "moves to a new leg position when its chip ID is given, and only then",
        async () => {
          const since = driver.clock.now();
          driver.command({ command: "identify" });
          const { chipId } = await driver.waitForReply("an identity", since, isIdentity);
          const newLeg = await freePosition();
          const moved = new LegDriver(connection, newLeg);
          try {
            const otherChip = chipId === "000000000000" ? "000000000001" : "000000000000";
            driver.command({ command: "setLegPosition", newLeg, chipId: otherChip }, 0);
            await driver.clock.sleep(OBSERVE_MS);
            expect(moved.statuses).toEqual([]);

            const movedAt = driver.clock.now();
            driver.command({ command: "setLegPosition", newLeg, chipId }, 0);
            const reply = await moved.waitForReply("a set leg position reply", movedAt, isResult("setLegPosition"));
            expect(reply).toMatchObject({ leg: newLeg, result: CommandResult.Ok });
            await moved.waitForStatus();
            const quietFrom = driver.clock.now() + STATUS_PERIOD_MS;
            await driver.clock.sleep(OBSERVE_MS);
            expect(driver.statusesSince(quietFrom)).toEqual([]);
            const identifyAt = driver.clock.now();
            moved.command({ command: "identify" });
            expect(await moved.waitForReply("an identity", identifyAt, isIdentity)).toMatchObject({ leg: newLeg, chipId });

            // Put it back, for a real leg that keeps its position.
            moved.command({ command: "setLegPosition", newLeg: target.leg, chipId });
            const backAt = driver.clock.now();
            await driver.clock.sleep(5 * STATUS_PERIOD_MS);
            expect(driver.statusesSince(backAt).length).toBeGreaterThan(0);
          } finally {
            moved.close();
          }
        },
        TEST_TIMEOUT_MS,
      );
    });
  });
}
