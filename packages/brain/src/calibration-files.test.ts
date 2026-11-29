import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { calibrationDirectory, parseCalibrationRecord } from "./index.ts";

const record = {
  chipId: "514d00000001",
  leg: 1,
  joints: {
    coxa: { servoId: 1, direction: 1, offset: 0, scale: 1, min: -60, max: 60 },
    femur: { servoId: 2, direction: -1, offset: 2.5, scale: 1, min: -60, max: 90 },
    tibia: { servoId: 3, direction: 1, offset: -1.25, scale: 0.98, min: 0, max: 150 },
  },
};

async function directoryWith(files: Record<string, unknown>) {
  const dir = await mkdtemp(join(tmpdir(), "calibration-"));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}

describe("calibration files", () => {
  it("finds a leg's calibration by chip ID, in <chip ID>.json", async () => {
    const lookup = calibrationDirectory(await directoryWith({ "514d00000001.json": record }));
    expect(await lookup("514d00000001")).toEqual(record);
  });

  it("finds nothing for a chip ID with no file", async () => {
    const lookup = calibrationDirectory(await directoryWith({}));
    expect(await lookup("514d00000002")).toBeUndefined();
  });

  it("refuses a file made for another chip ID", async () => {
    const lookup = calibrationDirectory(await directoryWith({ "514d00000002.json": record }));
    await expect(lookup("514d00000002")).rejects.toThrow(/514d00000001/);
  });

  it("refuses a file that isn't JSON", async () => {
    const lookup = calibrationDirectory(await directoryWith({ "514d00000001.json": "{oops" }));
    await expect(lookup("514d00000001")).rejects.toThrow(/514d00000001\.json/);
  });

  it.each([
    ["a bad chip ID", { ...record, chipId: "XYZ" }, /chip ID/],
    ["a bad leg", { ...record, leg: 7 }, /leg/],
    ["a missing joint", { ...record, joints: { coxa: record.joints.coxa, femur: record.joints.femur } }, /tibia/],
    ["a bad direction", { ...record, joints: { ...record.joints, femur: { ...record.joints.femur, direction: 0 } } }, /femur.*direction/],
    ["a zero scale", { ...record, joints: { ...record.joints, coxa: { ...record.joints.coxa, scale: 0 } } }, /coxa.*scale/],
    ["a range with min above max", { ...record, joints: { ...record.joints, tibia: { ...record.joints.tibia, min: 10, max: 0 } } }, /tibia.*range/],
    ["a bad servo ID", { ...record, joints: { ...record.joints, tibia: { ...record.joints.tibia, servoId: 300 } } }, /tibia.*servo ID/],
  ])("refuses a record with %s", (_, value, message) => {
    expect(() => parseCalibrationRecord(value)).toThrow(message);
  });
});
