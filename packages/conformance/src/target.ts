import type { Clock, FrameTransport, Joint, JointAngles, LegCalibration, LegPosition } from "@hexapotamaus/protocol";

/**
 * A fault the suite asks the target to cause: a limit switch tripping, or a
 * servo reporting over-temperature or a stall. The simulated leg does it in
 * software; on the real leg it is a person at the bench.
 */
export type InjectedFault =
  | { readonly kind: "limitSwitch"; readonly joint: Joint }
  | { readonly kind: "overTemperature"; readonly joint: Joint }
  | { readonly kind: "stall"; readonly joint: Joint };

/** An open connection to the bus a leg is on, from the brain's side. */
export interface LegConnection {
  /** A node on the leg's bus. The suite sends and receives every frame through it. */
  transport: FrameTransport;
  /** The clock the leg runs on: simulated time for an in-process leg, real time for a real bus. */
  clock: Clock;
  /** Causes a fault on the leg. Without it, the tests that need one are skipped. */
  injectFault?(fault: InjectedFault): void | Promise<void>;
  close(): void | Promise<void>;
}

/**
 * A leg the conformance suite can test, and how to reach it. The same suite
 * runs against the simulated leg on the in-process bus, the simulated leg on
 * vcan0 and the real leg on can0: only the target changes.
 */
export interface LegTarget {
  /** Shown in the test names, e.g. "simulated leg, in-process bus". */
  name: string;
  /** The leg position (CAN node) of the leg under test. */
  leg: LegPosition;
  /**
   * Opens a connection to a leg that has just powered on: Uncalibrated, at
   * rest. Called before every test; `close` is called after it.
   */
  connect(): LegConnection | Promise<LegConnection>;
  /** The leg controller's maximum joint speed. */
  maxJointSpeedDegPerS: number;
  /**
   * The joint calibration the suite uploads. Its ranges must hold the leg's
   * angles at power-on and both poses. Default: servos 1, 2 and 3, the
   * identity mapping, and ±90° on every joint.
   */
  calibration?: LegCalibration;
  /**
   * Two poses the suite moves the leg between. They must be safe for the leg
   * and at least 15° apart on some joint. Defaults: small angles around 0°.
   */
  poses?: readonly [JointAngles, JointAngles];
}
