import {
  ProtocolError,
  SETPOINT_PERIOD_MS,
  STATUS_PERIOD_MS,
  calibrationCommands,
  decodeCommandReply,
  decodeFaultReport,
  decodeLegStatus,
  commandReplyId,
  encodeCommand,
  encodeEmergencyStop,
  encodeJointSetpoint,
  faultReportId,
  nextSequence,
  statusId,
  type CanFrame,
  type Command,
  type CommandReply,
  type FaultReport,
  type JointAngles,
  type LegCalibration,
  type LegPosition,
  type LegStatus,
} from "@hexapotamaus/protocol";
import type { LegConnection } from "./target.ts";

export interface Received<T> {
  /** Clock time when the frame arrived. */
  at: number;
  message: T;
}

export interface ReceivedStatus {
  /** Clock time when the frame arrived. */
  at: number;
  status: LegStatus;
}

export interface SetpointStream {
  /** The angles sent from the next tick on. */
  setAngles(angles: JointAngles): void;
  /** The sequence number of the last setpoint sent. */
  readonly lastSequence: number;
  stop(): void;
}

/**
 * The suite's side of the bus for one leg position: streams setpoints, sends
 * commands, and records the status frames, fault reports and command replies
 * from that position. It deliberately uses only the protocol package, not the
 * brain, so a brain bug can't hide a leg bug.
 */
export class LegDriver {
  readonly leg: LegPosition;
  readonly statuses: ReceivedStatus[] = [];
  readonly faults: Received<FaultReport>[] = [];
  readonly replies: Received<CommandReply>[] = [];
  readonly malformed: { frame: CanFrame; error: ProtocolError }[] = [];
  readonly #connection: LegConnection;
  readonly #streams = new Set<SetpointStream>();
  readonly #unsubscribe: () => void;

  constructor(connection: LegConnection, leg: LegPosition) {
    this.#connection = connection;
    this.leg = leg;
    const ids = { status: statusId(leg), fault: faultReportId(leg), reply: commandReplyId(leg) };
    this.#unsubscribe = connection.transport.onFrame((frame) => {
      const at = connection.clock.now();
      try {
        if (frame.id === ids.status) this.statuses.push({ at, status: decodeLegStatus(frame) });
        else if (frame.id === ids.fault) this.faults.push({ at, message: decodeFaultReport(frame) });
        else if (frame.id === ids.reply) this.replies.push({ at, message: decodeCommandReply(frame) });
      } catch (error) {
        if (!(error instanceof ProtocolError)) throw error;
        this.malformed.push({ frame, error });
      }
    });
  }

  get clock() {
    return this.#connection.clock;
  }

  latest(): LegStatus | undefined {
    return this.statuses.at(-1)?.status;
  }

  statusesSince(time: number): ReceivedStatus[] {
    return this.statuses.filter((s) => s.at >= time);
  }

  send(frame: CanFrame): void {
    this.#connection.transport.send(frame);
  }

  /** Sends a command to this leg (or, with `to` 0, to every leg). */
  command(command: Command, to: LegPosition | 0 = this.leg): void {
    this.send(encodeCommand(to, command));
  }

  /** Uploads a joint calibration: per joint, its calibration and its range. */
  uploadCalibration(calibration: LegCalibration): void {
    for (const command of calibrationCommands(calibration)) this.command(command);
  }

  emergencyStop(): void {
    this.send(encodeEmergencyStop());
  }

  /** Sends a setpoint now and then every 20 ms, as the brain does. */
  stream(angles: JointAngles, firstSequence = 0): SetpointStream {
    let current = angles;
    let sequence = firstSequence;
    let last = firstSequence;
    const tick = () => {
      this.send(encodeJointSetpoint({ leg: this.leg, angles: current, sequence }));
      last = sequence;
      sequence = nextSequence(sequence);
    };
    tick();
    const cancel = this.clock.setInterval(tick, SETPOINT_PERIOD_MS);
    const stream: SetpointStream = {
      setAngles: (next) => (current = next),
      get lastSequence() {
        return last;
      },
      stop: () => {
        cancel();
        this.#streams.delete(stream);
      },
    };
    this.#streams.add(stream);
    return stream;
  }

  /** Waits, status frame by status frame, until `predicate` holds. Throws after `timeoutMs`. */
  async waitFor(what: string, predicate: (status: LegStatus) => boolean, timeoutMs: number): Promise<LegStatus> {
    return this.#until(what, () => {
      const status = this.latest();
      return status && predicate(status) ? status : undefined;
    }, timeoutMs, () => `last status: ${JSON.stringify(this.latest())}`);
  }

  async waitForStatus(timeoutMs = 500): Promise<LegStatus> {
    return this.waitFor("a status frame", () => true, timeoutMs);
  }

  /** Waits for a command reply received at or after `since` that satisfies `predicate`. */
  async waitForReply<R extends CommandReply>(
    what: string,
    since: number,
    predicate: (reply: CommandReply) => reply is R,
    timeoutMs = 500,
  ): Promise<R> {
    return this.#until(what, () => this.replies.find((r): r is Received<R> => r.at >= since && predicate(r.message))?.message, timeoutMs, () =>
      `replies: ${JSON.stringify(this.replies.map((r) => r.message))}`,
    );
  }

  /** Waits for a fault report received at or after `since`. */
  async waitForFault(since: number, timeoutMs = 500): Promise<FaultReport> {
    return this.#until("a fault report", () => this.faults.find((f) => f.at >= since)?.message, timeoutMs, () =>
      `last status: ${JSON.stringify(this.latest())}`,
    );
  }

  async #until<T>(what: string, found: () => T | undefined, timeoutMs: number, context: () => string): Promise<T> {
    const deadline = this.clock.now() + timeoutMs;
    for (;;) {
      const value = found();
      if (value !== undefined) return value;
      if (this.clock.now() >= deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}; ${context()}`);
      await this.clock.sleep(STATUS_PERIOD_MS / 4);
    }
  }

  close(): void {
    for (const stream of [...this.#streams]) stream.stop();
    this.#unsubscribe();
  }
}
