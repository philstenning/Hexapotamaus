/** Physical and timing constants from docs/protocol.md. */
export const PROTOCOL_VERSION = "0.3";
export const BITRATE = 1_000_000;
/** The brain sends one joint setpoint per leg this often (50 Hz). */
export const SETPOINT_PERIOD_MS = 20;
/** Each leg sends a status frame this often (50 Hz). */
export const STATUS_PERIOD_MS = 20;
/** After this long with no accepted setpoint, a Ready leg holds (torque on, waiting for a resume). */
export const HOLD_AFTER_MS = 100;
/** A faulted leg repeats its fault report this often, so a brain that starts later still learns why. */
export const FAULT_REPORT_PERIOD_MS = 1000;
