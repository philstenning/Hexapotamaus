import { afterEach, describe, expect, it } from "vitest";
import {
  FRAME_LOG_FORMAT,
  FRAME_LOG_VERSION,
  createFootTargets,
  createFrameRecorder,
  formatFrameLogEntry,
  parseFrameLog,
  startControlLoop,
  startLegSessions,
  startStatusMonitor,
  startViewerFeed,
  type FrameLogEntry,
  type ViewerFeed,
  type ViewerFeedMessage,
} from "@hexapotamaus/brain";
import { JOINTS, createInProcessBus, encodeEmergencyStop, systemClock } from "@hexapotamaus/protocol";
import { simulatedChipId, startSimulatedLeg } from "@hexapotamaus/sim";
import { createFeedClient, type FeedClient, type FeedSnapshot } from "./feed-client.ts";
import { createReplay, replayFeedMessages } from "./replay.ts";

// A brain driving the simulated leg in real time, logging as the brain CLI does, watched
// live by a viewer. Replaying the log must show what the viewer showed.

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const ranges = { coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 150 } };
const calibration = {
  coxa: { servoId: 1, direction: 1, offset: 0, scale: 1, ...ranges.coxa },
  femur: { servoId: 2, direction: 1, offset: 0, scale: 1, ...ranges.femur },
  tibia: { servoId: 3, direction: 1, offset: 0, scale: 1, ...ranges.tibia },
} as const;

async function until(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

describe("replaying a brain's frame log", () => {
  it("reproduces the live view: leg pose, state, switch states, faults, chip ID, commanded angles and foot target", async () => {
    const lines: string[] = [];
    const write = (entry: FrameLogEntry) => lines.push(formatFrameLogEntry(entry));
    write({ type: "header", format: FRAME_LOG_FORMAT, version: FRAME_LOG_VERSION, startedAt: new Date().toISOString(), source: "in-process", geometry });
    const recorder = createFrameRecorder({ clock: systemClock, write });

    const bus = createInProcessBus();
    const brain = recorder.wrap(bus.connect());
    const monitor = startStatusMonitor(brain);
    const footTargets = createFootTargets({ geometry, ranges });
    const sessions = startLegSessions({
      transport: brain,
      clock: systemClock,
      calibrations: (chipId) => (chipId === simulatedChipId(1) ? { chipId, leg: 1, joints: calibration } : undefined),
    });
    sessions.onEvent((event) => recorder.sessionEvent(event));
    const loop = startControlLoop({ transport: brain, clock: systemClock, setpoints: (now) => sessions.setpoints(footTargets.setpoints(), now) });
    const feed: ViewerFeed = await startViewerFeed({
      statuses: monitor,
      setpoints: loop,
      sessions,
      footTargets: recorder.footTargets(footTargets),
      geometry,
      port: 0,
    });
    stops.push(() => feed.close(), () => loop.stop(), () => sessions.stop());

    // Every message the live viewer is sent, and what it shows.
    const raw = new WebSocket(feed.url);
    const sent: ViewerFeedMessage[] = [];
    raw.addEventListener("message", (event) => sent.push(JSON.parse(String(event.data))));
    await new Promise((resolve) => raw.addEventListener("open", resolve));
    stops.push(() => raw.close());
    const client: FeedClient = createFeedClient({ url: feed.url });
    stops.push(() => client.close());
    await until(() => client.getSnapshot().geometry !== undefined);

    // The leg starts at the stance, is driven to a foot target, touches the ground, then faults.
    const sim = startSimulatedLeg({ transport: bus.connect(), clock: systemClock, leg: 1, initialAngles: { coxa: 0, femur: 16, tibia: 109 } });
    stops.push(() => sim.stop());
    await until(() => client.getSnapshot().legs[1]?.state === "Ready");
    client.setFootTarget(1, { x: 132, y: 4, z: -108 });
    await until(() => client.getSnapshot().footTargets[1] !== undefined);
    await new Promise((resolve) => setTimeout(resolve, 300)); // ramping slowly towards it
    sim.setFootTravel(3);
    await until(() => client.getSnapshot().legs[1]?.switches.footTouch === true);
    sim.setLimitSwitch("femur", true);
    await until(() => client.getSnapshot().legs[1]?.state === "Fault" && client.getSnapshot().sessions[1]?.fault !== undefined);
    bus.connect().send(encodeEmergencyStop());

    // Stop everything, and let the viewer catch up with the last frame.
    loop.stop();
    sim.stop();
    const lastStatus = () => monitor.latest(1)!;
    await until(() => JSON.stringify(client.getSnapshot().legs[1]?.angles) === JSON.stringify(lastStatus().angles));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const live = client.getSnapshot();

    // Through text and back, as from a log file.
    const log = parseFrameLog(lines.map((line) => `${line}\n`).join(""));
    const replay = createReplay(log);
    const replayed = replay.snapshotAt(replay.duration);

    // Every status the viewer was sent, in order, is in the replay, the same.
    const statuses = (messages: ViewerFeedMessage[]) => messages.filter((m) => m.type === "legStatus");
    expect(statuses(replayFeedMessages(log).map((m) => m.message))).toEqual(statuses(sent));
    expect(statuses(sent).length).toBeGreaterThan(10);

    const comparable = ({ legs, sessions, footTargets, geometry }: FeedSnapshot) => ({
      leg: legs[1] && { ...legs[1], receivedAt: undefined },
      session: sessions[1],
      footTarget: footTargets[1],
      geometry,
    });
    expect(comparable(replayed)).toEqual(comparable(live));
    expect(replayed.legs[1]?.state).toBe("Fault");
    expect(replayed.legs[1]?.switches).toMatchObject({ femurLimit: true, footTouch: true });
    expect(replayed.sessions[1]).toMatchObject({ chipId: simulatedChipId(1), fault: { fault: "LimitSwitch", joint: "femur" } });
    // Setpoint frames carry 0.01°; the live feed has them at full precision.
    for (const joint of JOINTS) expect(replayed.commanded[1]![joint]).toBeCloseTo(live.commanded[1]![joint], 2);
  });
});
