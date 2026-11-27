import { describe, expect, it } from "vitest";
import { parseJointRanges } from "./index.ts";

describe("joint ranges configuration", () => {
  it("accepts a range for each joint, dropping anything else", () => {
    const config = { coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 150, note: "cam" } };
    expect(parseJointRanges(config)).toEqual({ coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 150 } });
  });

  it.each([
    ["not an object", "wide", /must be an object/],
    ["a missing joint", { coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 } }, /tibia/],
    ["min above max", { coxa: { min: 60, max: -60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 150 } }, /coxa/],
    ["a string angle", { coxa: { min: -60, max: 60 }, femur: { min: "-60", max: 90 }, tibia: { min: 0, max: 150 } }, /femur/],
    ["more than a half turn", { coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 200 } }, /tibia/],
  ])("rejects %s, naming the joint", (_, config, message) => {
    expect(() => parseJointRanges(config)).toThrow(message);
  });
});
