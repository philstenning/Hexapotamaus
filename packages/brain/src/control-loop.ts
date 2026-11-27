import {
  LEG_POSITIONS,
  SETPOINT_PERIOD_MS,
  encodeJointSetpoint,
  nextSequence,
  type Clock,
  type FrameTransport,
  type JointAngles,
  type JointSetpoint,
  type LegPosition,
} from "@hexapotamaus/protocol";

export type LegSetpoints = Partial<Record<LegPosition, JointAngles>>;

export interface ControlLoopOptions {
  transport: FrameTransport;
  clock: Clock;
  /**
   * Called once per tick. Returns the joint angles each leg should be at now.
   * A leg left out gets no setpoint this tick.
   */
  setpoints: (now: number) => LegSetpoints;
  /** Default 20 ms (50 Hz), as the protocol expects. */
  periodMs?: number;
  /** The first sequence number sent to each leg. Default 0. */
  firstSequence?: number;
  /** Called when a tick fails (e.g. an angle out of range): the failing legs get no frame that tick. Default: console.error. */
  onError?: (error: unknown) => void;
}

export interface ControlLoop {
  /** Calls `listener` with every joint setpoint after it is sent. Returns an unsubscribe function. */
  onSetpoint(listener: (setpoint: JointSetpoint) => void): () => void;
  stop(): void;
}

/** The brain's fixed-rate loop: one joint setpoint frame per leg per tick, each leg with its own sequence number. */
export function startControlLoop(options: ControlLoopOptions): ControlLoop {
  const { transport, clock } = options;
  const onError = options.onError ?? ((error) => console.error("control loop:", error));
  const listeners = new Set<(setpoint: JointSetpoint) => void>();
  const sequences = new Map<LegPosition, number>(LEG_POSITIONS.map((leg) => [leg, options.firstSequence ?? 0]));

  function tick(): void {
    let setpoints: LegSetpoints;
    try {
      setpoints = options.setpoints(clock.now());
    } catch (error) {
      onError(error);
      return;
    }
    for (const leg of LEG_POSITIONS) {
      const angles = setpoints[leg];
      if (!angles) continue;
      const sequence = sequences.get(leg) ?? 0;
      const setpoint: JointSetpoint = { leg, angles, sequence };
      try {
        transport.send(encodeJointSetpoint(setpoint));
        sequences.set(leg, nextSequence(sequence));
      } catch (error) {
        onError(error);
        continue;
      }
      for (const listener of [...listeners]) {
        try {
          listener(setpoint);
        } catch (error) {
          onError(error);
        }
      }
    }
  }

  tick();
  const cancel = clock.setInterval(tick, options.periodMs ?? SETPOINT_PERIOD_MS);
  return {
    onSetpoint(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      cancel();
      listeners.clear();
    },
  };
}
