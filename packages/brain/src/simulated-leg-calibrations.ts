// For tests: the joint calibration of an error-free simulated leg at each leg position.

import { LEG_POSITIONS, type LegCalibration } from "@hexapotamaus/protocol";
import { simulatedChipId } from "@hexapotamaus/sim";
import type { CalibrationLookup } from "./leg-session.ts";

const joint = (servoId: number, min: number, max: number) => ({ servoId, direction: 1, offset: 0, scale: 1, min, max }) as const;

/** config/joint-ranges.json's ranges, with the identity mapping. */
export const SIMULATED_LEG_CALIBRATION: LegCalibration = { coxa: joint(1, -60, 60), femur: joint(2, -60, 90), tibia: joint(3, 0, 150) };

/** Finds the calibration for any simulated leg with its default chip ID, at the position it started at. */
export const simulatedLegCalibrations: CalibrationLookup = (chipId) => {
  const leg = LEG_POSITIONS.find((l) => simulatedChipId(l) === chipId);
  return leg && { chipId, leg, joints: SIMULATED_LEG_CALIBRATION };
};
