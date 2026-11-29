import {
  CommandResult,
  JOINTS,
  LEG_POSITIONS,
  LegState,
  ProtocolError,
  calibrationCommands,
  decodeFrame,
  encodeCommand,
  faultName,
  legStateName,
  type ChipId,
  type Clock,
  type CommandReply,
  type FaultCode,
  type FaultReport,
  type FrameTransport,
  type Joint,
  type JointAngles,
  type LegCalibration,
  type LegPosition,
  type LegStatus,
} from "@hexapotamaus/protocol";
import type { LegSetpoints } from "./control-loop.ts";

/** A leg's joint calibration as the brain keeps it: for one leg controller, at one leg position. */
export interface CalibrationRecord {
  readonly chipId: ChipId;
  /** The leg position the calibration was made at. A controller found anywhere else has been moved. */
  readonly leg: LegPosition;
  readonly joints: LegCalibration;
}

/** Finds the calibration for a chip ID, or undefined if there is none. Throws (or rejects) if it can't be read. */
export type CalibrationLookup = (chipId: ChipId) => CalibrationRecord | undefined | Promise<CalibrationRecord | undefined>;

/** Why the brain won't drive a leg. */
export type LegSessionProblem = "noCalibration" | "legMismatch" | "badCalibration";

export interface LegSessionInfo {
  readonly leg: LegPosition;
  /** The leg controller's chip ID, once it has said. */
  readonly chipId: ChipId | undefined;
  /** Why the brain won't drive this leg, if it won't. */
  readonly problem: { readonly kind: LegSessionProblem; readonly message: string } | undefined;
  /** The leg's fault, while it is faulted. */
  readonly fault: { readonly fault: FaultCode; readonly joint: Joint | undefined } | undefined;
}

export interface LegSessionEvent {
  readonly leg: LegPosition;
  readonly kind: "identified" | LegSessionProblem | "calibrationUploaded" | "commandRefused" | "resumed" | "fault";
  readonly chipId: ChipId | undefined;
  /** A sentence for a person. */
  readonly message: string;
}

export interface LegSessionsOptions {
  transport: FrameTransport;
  clock: Clock;
  /** Where each leg's joint calibration comes from, by chip ID. */
  calibrations: CalibrationLookup;
  /** How fast a leg is moved from where it reports to the wanted pose, on starting or resuming. Default 20°/s. */
  startupSpeedDegPerS?: number;
}

export interface LegSessions {
  /**
   * For the control loop: the setpoint to send each leg now, given the joint angles
   * wanted for it. A leg gets none until it is Ready (or held, when it is resumed),
   * with its calibration known; its first setpoint is the angles it reports, and it
   * then ramps to the wanted pose at the start-up speed (ADR 0007).
   */
  setpoints(wanted: LegSetpoints, now: number): LegSetpoints;
  /** What the brain knows about a leg that has reported. */
  info(leg: LegPosition): LegSessionInfo | undefined;
  /** Calls `listener` whenever something happens to a leg session. Returns an unsubscribe function. */
  onEvent(listener: (event: LegSessionEvent) => void): () => void;
  stop(): void;
}

/** Much slower than normal motion (the simulated leg's maximum is 180°/s): the first move after power-on or a hold. */
export const DEFAULT_STARTUP_SPEED_DEG_PER_S = 20;
/** How long the brain waits for an answer before asking a leg again. */
const RETRY_MS = 1000;
/** How long the brain waits for a held leg to report Ready before resuming it again. */
const RESUME_RETRY_MS = 200;

interface Ramp {
  current: JointAngles;
  at: number;
  /** The joints that have reached the wanted pose, and now follow it directly. */
  caughtUp: Set<Joint>;
}

/**
 * The brain's side of each leg: it learns the leg's chip ID, uploads that chip's joint
 * calibration, resumes it from a hold, and starts its motion from where it really is.
 */
export function startLegSessions(options: LegSessionsOptions): LegSessions {
  const { transport, clock } = options;
  const startupSpeed = (options.startupSpeedDegPerS ?? DEFAULT_STARTUP_SPEED_DEG_PER_S) / 1000; // °/ms
  const listeners = new Set<(event: LegSessionEvent) => void>();
  const sessions = new Map<LegPosition, LegSession>();

  const emit = (event: LegSessionEvent) => {
    for (const listener of [...listeners]) listener(event);
  };

  class LegSession {
    readonly leg: LegPosition;
    status: LegStatus | undefined;
    chipId: ChipId | undefined;
    record: CalibrationRecord | undefined;
    problem: LegSessionInfo["problem"];
    fault: LegSessionInfo["fault"];
    lookups = 0;
    identifyAt = -Infinity;
    uploadAt = -Infinity;
    resumeAt = -Infinity;
    ramp: Ramp | undefined;

    constructor(leg: LegPosition) {
      this.leg = leg;
    }

    event(kind: LegSessionEvent["kind"], message: string): void {
      emit({ leg: this.leg, kind, chipId: this.chipId, message: `leg ${this.leg}: ${message}` });
    }

    onStatus(status: LegStatus): void {
      const previous = this.status?.state;
      this.status = status;
      const now = clock.now();
      // Every spell of Ready starts again from the angles the leg reports.
      if (status.state !== LegState.Ready) this.ramp = undefined;
      if (status.state !== LegState.Fault) this.fault = undefined;
      if (status.state === LegState.Uncalibrated && previous !== undefined && previous !== LegState.Uncalibrated) {
        this.uploadAt = -Infinity; // it has restarted: calibrate it again
      }
      if (this.chipId === undefined) {
        if (now - this.identifyAt >= RETRY_MS) {
          this.identifyAt = now;
          transport.send(encodeCommand(this.leg, { command: "identify" }));
        }
      } else if (status.state === LegState.Uncalibrated) {
        this.upload();
      }
    }

    onIdentity(chipId: ChipId): void {
      if (chipId !== this.chipId) {
        this.chipId = chipId;
        this.record = undefined;
        this.problem = undefined;
        this.event("identified", `leg controller ${chipId}`);
      }
      this.uploadAt = -Infinity;
      this.lookUp(chipId);
    }

    /** Looks up the calibration: at once when the lookup is synchronous, so simulated time needn't wait for it. */
    lookUp(chipId: ChipId): void {
      const lookup = ++this.lookups;
      const done = (error: unknown, record?: CalibrationRecord) => this.found(lookup, chipId, error, record);
      let result: ReturnType<CalibrationLookup>;
      try {
        result = options.calibrations(chipId);
      } catch (error) {
        return done(error);
      }
      if (result instanceof Promise) result.then((record) => done(undefined, record), done);
      else done(undefined, result);
    }

    found(lookup: number, chipId: ChipId, error: unknown, found: CalibrationRecord | undefined): void {
      if (lookup !== this.lookups || chipId !== this.chipId) return; // superseded
      let record = found;
      let problem: LegSessionInfo["problem"];
      if (error) {
        problem = { kind: "badCalibration", message: `can't read the joint calibration for leg controller ${chipId}: ${(error as Error).message}` };
      } else if (!record) {
        problem = { kind: "noCalibration", message: `no joint calibration for leg controller ${chipId}: it stays Uncalibrated` };
      } else if (record.leg !== this.leg) {
        problem = {
          kind: "legMismatch",
          message: `leg controller ${chipId} was calibrated as leg ${record.leg}, but is at leg ${this.leg}: has it been moved? Not uploading`,
        };
        record = undefined;
      }
      const changed = problem?.message !== this.problem?.message;
      this.record = record;
      this.problem = problem;
      if (problem && changed) this.event(problem.kind, problem.message);
      if (this.status?.state === LegState.Uncalibrated) this.upload();
    }

    upload(): void {
      const now = clock.now();
      if (!this.record || this.problem || now - this.uploadAt < RETRY_MS) return;
      this.uploadAt = now;
      for (const command of calibrationCommands(this.record.joints)) transport.send(encodeCommand(this.leg, command));
      this.event("calibrationUploaded", `uploaded the joint calibration for leg controller ${this.chipId}`);
    }

    onReply(reply: CommandReply): void {
      if (reply.reply === "identity") return this.onIdentity(reply.chipId);
      if (reply.result === CommandResult.Ok) {
        if (reply.command === "resume") this.event("resumed", "resumed from hold");
        return;
      }
      const why = reply.result === CommandResult.WrongState ? `not in ${this.status ? legStateName(this.status.state) : "its state"}` : "bad value";
      this.event("commandRefused", `refused ${reply.command}: ${why}`);
    }

    onFault(report: FaultReport): void {
      const known = this.fault?.fault === report.fault && this.fault.joint === report.joint;
      this.fault = { fault: report.fault, joint: report.joint };
      if (!known) this.event("fault", `fault: ${faultName(report.fault)}${report.joint ? ` (${report.joint})` : ""}, torque off`);
    }

    setpoint(wanted: JointAngles, now: number): JointAngles | undefined {
      const status = this.status;
      if (!status || !this.record || this.problem) return undefined;
      switch (status.state) {
        case LegState.Ready:
          if (!this.ramp) {
            this.ramp = { current: status.angles, at: now, caughtUp: new Set() };
            return status.angles;
          }
          return this.step(wanted, now);
        case LegState.Hold:
          // Resume it; once it reports Ready, the ramp starts from where it holds.
          if (now - this.resumeAt >= RESUME_RETRY_MS) {
            this.resumeAt = now;
            transport.send(encodeCommand(this.leg, { command: "resume" }));
          }
          return undefined;
        default:
          return undefined;
      }
    }

    /**
     * Moves each joint of the ramp towards `wanted` at the start-up speed. A joint that
     * has got there follows `wanted` from then on, as normal motion.
     */
    step(wanted: JointAngles, now: number): JointAngles {
      const ramp = this.ramp!;
      const maxStep = startupSpeed * (now - ramp.at);
      ramp.at = now;
      const next = { ...ramp.current };
      for (const joint of JOINTS) {
        const remaining = wanted[joint] - ramp.current[joint];
        if (ramp.caughtUp.has(joint) || Math.abs(remaining) <= maxStep) {
          ramp.caughtUp.add(joint);
          next[joint] = wanted[joint];
        } else {
          next[joint] = ramp.current[joint] + Math.sign(remaining) * maxStep;
        }
      }
      ramp.current = next;
      return next;
    }

    info(): LegSessionInfo {
      return { leg: this.leg, chipId: this.chipId, problem: this.problem, fault: this.fault };
    }
  }

  const sessionFor = (leg: LegPosition) => {
    let session = sessions.get(leg);
    if (!session) sessions.set(leg, (session = new LegSession(leg)));
    return session;
  };

  const unsubscribe = transport.onFrame((frame) => {
    let message;
    try {
      message = decodeFrame(frame);
    } catch (error) {
      if (error instanceof ProtocolError) return;
      throw error;
    }
    switch (message?.kind) {
      case "legStatus":
        return sessionFor(message.leg).onStatus(message);
      case "commandReply":
        return sessionFor(message.leg).onReply(message);
      case "faultReport":
        return sessionFor(message.leg).onFault(message);
    }
  });

  return {
    setpoints(wanted, now) {
      const out: LegSetpoints = {};
      for (const leg of LEG_POSITIONS) {
        const angles = wanted[leg];
        const setpoint = angles && sessions.get(leg)?.setpoint(angles, now);
        if (setpoint) out[leg] = setpoint;
      }
      return out;
    },
    info: (leg) => sessions.get(leg)?.info(),
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      unsubscribe();
      listeners.clear();
    },
  };
}
