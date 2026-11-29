import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { forwardKinematics } from "@hexapotamaus/kinematics";
import { decodeFrame } from "@hexapotamaus/protocol";
import { simulatedChipId } from "@hexapotamaus/sim";
import { openSocketCan, socketCanProblem, lockCanInterface } from "@hexapotamaus/socketcan";
import { parseFrameLog } from "./frame-log-format.ts";
import { SIMULATED_LEG_CALIBRATION } from "./simulated-leg-calibrations.ts";

// Slice 02's end-to-end path, with the brain and the simulated leg as separate
// processes on vcan0, as they will be with the real leg on can0.

const INTERFACE = "vcan0";
const problem = socketCanProblem(INTERFACE);
if (problem) console.warn(`Skipping the brain and simulated leg on ${INTERFACE}: ${problem}.`);

const SIM_CLI = fileURLToPath(import.meta.resolve("@hexapotamaus/sim/cli"));
const BRAIN_CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

interface StatusLine {
  t: number;
  leg: number;
  state: string;
  angles: { coxa: number; femur: number; tibia: number };
}

const JOINTS = ["coxa", "femur", "tibia"] as const;
/** The largest difference between any reported joint angle and the setpoint. */
const maxJointError = (s: StatusLine, setpoint: StatusLine["angles"]) => Math.max(...JOINTS.map((j) => Math.abs(s.angles[j] - setpoint[j])));

/** A calibration directory holding simulated leg 3's calibration. */
const calibrations = await mkdtemp(join(tmpdir(), "calibration-"));
await writeFile(join(calibrations, `${simulatedChipId(3)}.json`), JSON.stringify({ chipId: simulatedChipId(3), leg: 3, joints: SIMULATED_LEG_CALIBRATION }));

/** Runs the brain CLI to completion and returns the status lines it printed. Its frame log goes to `logDir`, a new temporary directory unless given. */
async function runBrain(args: string[], expectedExitCode = 0, logDir?: string): Promise<StatusLine[]> {
  const logs = logDir ?? (await mkdtemp(join(tmpdir(), "logs-")));
  const brain = spawn(process.execPath, [BRAIN_CLI, "--interface", INTERFACE, "--json", "--feed-port=0", "--calibrations", calibrations, "--log-dir", logs, ...args], {
    stdio: ["ignore", "pipe", expectedExitCode === 0 ? "inherit" : "ignore"],
  });
  const lines: StatusLine[] = [];
  createInterface({ input: brain.stdout }).on("line", (line) => lines.push(JSON.parse(line)));
  const code = await new Promise((resolve) => brain.on("exit", resolve));
  expect(code).toBe(expectedExitCode);
  return lines;
}

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };

describe.skipIf(problem)(`brain and simulated leg as separate processes on ${INTERFACE}${problem ? ` (skipped: ${problem})` : ""}`, () => {
  let release: () => void;
  let sim: ChildProcess;

  beforeAll(async () => {
    release = await lockCanInterface(INTERFACE);
    sim = spawn(process.execPath, [SIM_CLI, "--interface", INTERFACE, "--leg", "3"], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((resolve, reject) => {
      sim.on("exit", (code) => reject(new Error(`simulated leg exited with ${code}`)));
      createInterface({ input: sim.stdout! }).on("line", (line) => line === "ready" && resolve());
    });
  }, 10_000);

  afterAll(() => {
    sim?.kill();
    release?.();
  });

  it("calibrates the leg, makes the reported joint angles converge on the setpoints, and resumes for a restarted brain", async () => {
    const poseA = { coxa: 20, femur: -30, tibia: 45 };
    // 45° of tibia at the 20°/s start-up speed takes 2.25 s.
    const first = await runBrain(["--leg", "3", "--pose=20,-30,45", "--duration", "3.5"]);
    expect(first.every((s) => s.leg === 3)).toBe(true);
    expect(first[0]?.state).toBe("Uncalibrated");
    expect(first.at(-1)?.state).toBe("Ready");
    const early = first.filter((s) => s.t <= 500).at(-1);
    expect(early && maxJointError(early, poseA)).toBeGreaterThan(30); // still on its way at the start-up speed
    expect(maxJointError(first.at(-1)!, poseA)).toBeLessThanOrEqual(0.01);

    // The leg holds once the first brain stops. A new brain process resumes it, starting its sequence
    // numbers from 0 again.
    const poseB = { coxa: -15, femur: 10, tibia: 60 };
    const second = await runBrain(["--leg", "3", "--pose=-15,10,60", "--duration", "3.5"]);
    expect(second[0]?.state).toBe("Hold");
    expect(maxJointError(second.at(-1)!, poseB)).toBeLessThanOrEqual(0.01);
  }, 15_000);

  it("moves the foot to a --foot target through inverse kinematics", async () => {
    const target = { x: 131.3, y: 17.7, z: -104.9 };
    const lines = await runBrain(["--leg", "3", "--foot=131.3,17.7,-104.9", "--duration", "6"]);
    const foot = forwardKinematics(geometry, lines.at(-1)!.angles).foot;
    expect(Math.hypot(foot.x - target.x, foot.y - target.y, foot.z - target.z)).toBeLessThan(0.1);
  }, 10_000);

  it("writes a frame log of the run: every frame both ways, its session events and its foot target", async () => {
    const logDir = await mkdtemp(join(tmpdir(), "logs-"));
    const lines = await runBrain(["--leg", "3", "--foot=130,0,-110", "--duration", "1"], 0, logDir);
    const files = await readdir(logDir);
    expect(files).toEqual([expect.stringMatching(/^brain-.*\.jsonl$/)]);
    const log = parseFrameLog(await readFile(join(logDir, files[0]!), "utf8"));
    expect(log.header).toMatchObject({ source: INTERFACE, geometry });

    const frames = log.entries.filter((e) => e.type === "frame");
    const kinds = (dir: "tx" | "rx") => new Set(frames.filter((f) => f.dir === dir).map((f) => decodeFrame(f)?.kind));
    expect(kinds("tx")).toEqual(new Set(["command", "jointSetpoint"]));
    expect(kinds("rx")).toContain("legStatus");
    expect(kinds("rx")).toContain("commandReply");
    // Every status the brain printed was logged as received.
    expect(frames.filter((f) => f.dir === "rx" && decodeFrame(f)?.kind === "legStatus").length).toBeGreaterThanOrEqual(lines.length);
    expect(frames.every((f, i) => i === 0 || f.t >= frames[i - 1]!.t)).toBe(true);

    expect(log.entries.find((e) => e.type === "footTarget")).toMatchObject({ leg: 3, target: { x: 130, y: 0, z: -110 } });
    expect(log.entries.filter((e) => e.type === "sessionEvent").map((e) => e.kind)).toContain("identified");
  }, 10_000);

  it("reports a leg controller with no calibration file, and doesn't drive it", async () => {
    const empty = await mkdtemp(join(tmpdir(), "calibration-"));
    const brain = spawn(process.execPath, [BRAIN_CLI, "--interface", INTERFACE, "--json", "--feed-port=0", "--calibrations", empty, "--log-dir", await mkdtemp(join(tmpdir(), "logs-")), "--leg", "3", "--duration", "1"], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    brain.stderr.on("data", (chunk) => (stderr += chunk));
    const tap = await openSocketCan(INTERFACE);
    let setpoints = 0;
    tap.onFrame((frame) => {
      if (decodeFrame(frame)?.kind === "jointSetpoint") setpoints++;
    });
    try {
      await new Promise((resolve) => brain.on("exit", resolve));
    } finally {
      tap.close();
    }
    expect(setpoints).toBe(0);
    expect(stderr).toMatch(new RegExp(`no joint calibration for leg controller ${simulatedChipId(3)}`));
  }, 10_000);

  it("refuses an unreachable --foot target and sends the leg nothing", async () => {
    const tap = await openSocketCan(INTERFACE);
    let setpoints = 0;
    tap.onFrame((frame) => {
      if (decodeFrame(frame)?.kind === "jointSetpoint") setpoints++;
    });
    try {
      await runBrain(["--leg", "3", "--foot=400,0,0", "--duration", "1"], 1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(setpoints).toBe(0);
    } finally {
      tap.close();
    }
  }, 10_000);
});
