import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { forwardKinematics, inverseKinematics, type JointAngles, type JointRanges, type LegGeometry, type Point3 } from "./index.ts";

// The new leg (spec): coxa 50, femur 90, tibia 135, tibia offset 0°.
const leg: LegGeometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const ranges: JointRanges = {
  coxa: { min: -60, max: 60 },
  femur: { min: -60, max: 90 },
  tibia: { min: 0, max: 150 },
};

const distance = (a: Point3, b: Point3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const angle = ({ min, max }: { min: number; max: number }) => fc.double({ min, max, noNaN: true });
const anglesIn = (r: JointRanges) =>
  fc.record({ coxa: angle(r.coxa), femur: angle(r.femur), tibia: angle(r.tibia) });

function solve(geometry: LegGeometry, jointRanges: JointRanges, target: Point3): JointAngles {
  const result = inverseKinematics(geometry, jointRanges, target);
  if (!result.ok) throw new Error(`expected ${JSON.stringify(target)} to be reachable: ${result.message}`);
  return result.angles;
}

function expectWithin(angles: JointAngles, r: JointRanges): void {
  for (const joint of ["coxa", "femur", "tibia"] as const) {
    expect(angles[joint]).toBeGreaterThanOrEqual(r[joint].min);
    expect(angles[joint]).toBeLessThanOrEqual(r[joint].max);
  }
}

describe("inverse kinematics", () => {
  it("finds the joint angles of a known pose", () => {
    // Coxa 30°, femur 30° up, knee bent 120° (see forward.test.ts).
    const angles = solve(leg, ranges, { x: 110.801_270_189, y: 63.971_143_170, z: -90 });
    expect(angles.coxa).toBeCloseTo(30, 6);
    expect(angles.femur).toBeCloseTo(30, 6);
    expect(angles.tibia).toBeCloseTo(120, 6);
  });

  it("solves the spec's default stance, 80 mm out from the femur joint and 110 mm below it", () => {
    const angles = solve(leg, ranges, { x: 130, y: 0, z: -110 });
    expect(angles.coxa).toBeCloseTo(0, 9);
    // About femur 16°, tibia 109° (docs/kinematics.md).
    expect(angles.femur).toBeCloseTo(16, 0);
    expect(angles.tibia).toBeCloseTo(109, 0);
  });

  it("returns to the original point through forward kinematics, across the workspace", () => {
    fc.assert(
      fc.property(anglesIn(ranges), (original) => {
        const target = forwardKinematics(leg, original).foot;
        const angles = solve(leg, ranges, target);
        expectWithin(angles, ranges);
        expect(distance(forwardKinematics(leg, angles).foot, target)).toBeLessThan(0.01);
      }),
      { numRuns: 5000 },
    );
  });

  it("keeps full precision: no rounding to whole degrees or to the protocol's 0.01°", () => {
    const angles = solve(leg, ranges, { x: 131.3, y: 17.7, z: -104.9 });
    for (const joint of ["coxa", "femur", "tibia"] as const) {
      expect(Math.abs(angles[joint] * 100 - Math.round(angles[joint] * 100))).toBeGreaterThan(1e-6);
    }
  });

  describe("with a non-zero tibia offset", () => {
    const bentLeg: LegGeometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 25 };
    const bentRanges: JointRanges = { ...ranges, tibia: { min: -25, max: 125 } };

    it("subtracts the offset from the knee bend", () => {
      // Femur level, foot straight below the tibia joint: the knee bends 90°, of which the offset is 25°.
      const angles = solve(bentLeg, bentRanges, { x: 140, y: 0, z: -135 });
      expect(angles.coxa).toBeCloseTo(0, 9);
      expect(angles.femur).toBeCloseTo(0, 6);
      expect(angles.tibia).toBeCloseTo(65, 6);
    });

    it("returns to the original point through forward kinematics, across the workspace", () => {
      fc.assert(
        fc.property(anglesIn(bentRanges), (original) => {
          const target = forwardKinematics(bentLeg, original).foot;
          const angles = solve(bentLeg, bentRanges, target);
          expectWithin(angles, bentRanges);
          expect(distance(forwardKinematics(bentLeg, angles).foot, target)).toBeLessThan(0.01);
        }),
        { numRuns: 5000 },
      );
    });
  });

  describe("refuses unreachable targets with an explicit error", () => {
    it.each<[string, Point3, string]>([
      ["beyond the leg's full reach", { x: 300, y: 0, z: 0 }, "tooFar"],
      ["far below the leg", { x: 50, y: 0, z: -226 }, "tooFar"],
      ["closer to the femur joint than the folded leg allows", { x: 60, y: 0, z: -20 }, "tooClose"],
      ["on the coxa joint axis", { x: 0, y: 0, z: -100 }, "onCoxaAxis"],
      ["behind the leg, outside the coxa's range", { x: -130, y: 0, z: -110 }, "outsideJointRange"],
      ["off to the side, outside the coxa's range", { x: 20, y: 130, z: -110 }, "outsideJointRange"],
      ["straight above the femur joint, reachable only past the femur's range or with the knee bent backwards", { x: 50, y: 0, z: 200 }, "outsideJointRange"],
      ["not a number", { x: Number.NaN, y: 0, z: -110 }, "notFinite"],
    ])("%s", (_, target, reason) => {
      const result = inverseKinematics(leg, ranges, target);
      expect(result).toMatchObject({ ok: false, reason });
      if (!result.ok) expect(result.message).toMatch(/\S/);
    });

    it("names the joint and the range it would break", () => {
      const result = inverseKinematics(leg, ranges, { x: 20, y: 130, z: -110 });
      expect(result).toMatchObject({ ok: false, reason: "outsideJointRange", joint: "coxa" });
      if (!result.ok) expect(result.message).toMatch(/coxa.*-60.*60/);
    });

    it("refuses any point past the leg's full reach", () => {
      fc.assert(
        fc.property(
          fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
          fc.double({ min: -Math.PI / 2, max: Math.PI / 2, noNaN: true }),
          fc.double({ min: 225.001, max: 1000, noNaN: true }),
          (yaw, pitch, beyond) => {
            // `beyond` from the femur joint, which itself sits 50 mm out along the coxa.
            const r = 50 + beyond * Math.cos(pitch);
            const target = { x: r * Math.cos(yaw), y: r * Math.sin(yaw), z: beyond * Math.sin(pitch) };
            expect(inverseKinematics(leg, ranges, target).ok).toBe(false);
          },
        ),
      );
    });
  });
});
