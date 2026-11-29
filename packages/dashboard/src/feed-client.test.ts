import { afterEach, describe, expect, it } from "vitest";
import { createFootTargets, startControlLoop, startLegSessions, startStatusMonitor, startViewerFeed, type ViewerFeed } from "@hexapotamaus/brain";
import { forwardKinematics, type Point3 } from "@hexapotamaus/kinematics";
import { LegState, createInProcessBus, encodeEmergencyStop, encodeLegStatus, systemClock, type LegStatus } from "@hexapotamaus/protocol";
import { simulatedChipId, startSimulatedLeg } from "@hexapotamaus/sim";
import { createFeedClient, type FeedClient } from "./feed-client.ts";

// The viewer's side of the brain's WebSocket feed, against the brain's real feed server.

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const switches = { coxaLimit: false, femurLimit: false, tibiaLimit: false, footTouch: true, footLoaded: false };
const RETRY_MS = 20;

/** A brain's feed on `port`, with a leg on an in-process bus behind it. */
async function startBrain(port = 0, legGeometry = geometry) {
  const bus = createInProcessBus();
  const leg = bus.connect();
  const feed = await startViewerFeed({ statuses: startStatusMonitor(bus.connect()), geometry: legGeometry, port });
  feeds.push(feed);
  const report = (status: LegStatus) => leg.send(encodeLegStatus(status));
  return { feed, port: Number(new URL(feed.url).port), report };
}

async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const ranges = { coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 150 } };
const distance = (a: Point3, b: Point3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const calibration = {
  coxa: { servoId: 1, direction: 1, offset: 0, scale: 1, ...ranges.coxa },
  femur: { servoId: 2, direction: 1, offset: 0, scale: 1, ...ranges.femur },
  tibia: { servoId: 3, direction: 1, offset: 0, scale: 1, ...ranges.tibia },
} as const;

/**
 * A brain streaming foot targets to an error-free simulated leg 1, in real time. The leg
 * starts at the default stance, so the brain's slow start-up ramp is short.
 */
async function startBrainWithSimulatedLeg(options: { calibrated?: boolean } = {}) {
  const bus = createInProcessBus();
  const sim = startSimulatedLeg({ transport: bus.connect(), clock: systemClock, leg: 1, initialAngles: { coxa: 0, femur: 16, tibia: 109 } });
  const brain = bus.connect();
  const footTargets = createFootTargets({ geometry, ranges });
  const records = options.calibrated === false ? [] : [{ chipId: simulatedChipId(1), leg: 1 as const, joints: calibration }];
  const sessions = startLegSessions({ transport: brain, clock: systemClock, calibrations: (chipId) => records.find((r) => r.chipId === chipId) });
  const loop = startControlLoop({ transport: brain, clock: systemClock, setpoints: (now) => sessions.setpoints(footTargets.setpoints(), now) });
  const feed = await startViewerFeed({ statuses: startStatusMonitor(brain), setpoints: loop, sessions, footTargets, geometry, port: 0 });
  feeds.push(feed);
  stops.push(() => loop.stop(), () => sessions.stop(), () => sim.stop());
  return { feed, emergencyStop: () => bus.connect().send(encodeEmergencyStop()) };
}

let stops: (() => void)[] = [];
let feeds: ViewerFeed[] = [];
let client: FeedClient | undefined;
afterEach(async () => {
  client?.close();
  client = undefined;
  await Promise.all(feeds.map((f) => f.close().catch(() => {})));
  feeds = [];
  for (const stop of stops) stop();
  stops = [];
});

describe("feed client", () => {
  it("shows the leg geometry and each leg's latest status from the brain", async () => {
    const brain = await startBrain();
    client = createFeedClient({ url: brain.feed.url, retryMs: RETRY_MS });
    const updates: unknown[] = [];
    client.subscribe(() => updates.push(client!.getSnapshot()));
    await until(() => client!.getSnapshot().geometry !== undefined);
    expect(client.getSnapshot()).toMatchObject({ connection: "connected", geometry, legs: {} });

    brain.report({ leg: 2, angles: { coxa: 1, femur: 2, tibia: 3 }, state: LegState.Ready, switches, setpointClamped: false });
    brain.report({ leg: 2, angles: { coxa: 4, femur: 5, tibia: 6 }, state: LegState.Hold, switches, setpointClamped: false });
    await until(() => client!.getSnapshot().legs[2]?.state === "Hold");
    expect(client.getSnapshot().legs[2]).toMatchObject({ leg: 2, angles: { coxa: 4, femur: 5, tibia: 6 }, state: "Hold", switches });
    expect(updates.length).toBeGreaterThanOrEqual(3);
  });

  it("reconnects after the brain restarts, and starts afresh from the new brain", async () => {
    const first = await startBrain();
    client = createFeedClient({ url: first.feed.url, retryMs: RETRY_MS });
    await until(() => client!.getSnapshot().geometry !== undefined);
    first.report({ leg: 1, angles: { coxa: 10, femur: 0, tibia: 0 }, state: LegState.Ready, switches, setpointClamped: false });
    await until(() => client!.getSnapshot().legs[1] !== undefined);

    await first.feed.close();
    await until(() => client!.getSnapshot().connection === "disconnected");
    // While the brain is away the last status stays, so the viewer can show it greyed out.
    expect(client.getSnapshot().legs[1]).toMatchObject({ angles: { coxa: 10 } });

    const restartedGeometry = { ...geometry, tibia: 140 };
    const second = await startBrain(first.port, restartedGeometry);
    await until(() => client!.getSnapshot().connection === "connected" && client!.getSnapshot().geometry?.tibia === 140);
    expect(client.getSnapshot().legs).toEqual({});

    second.report({ leg: 1, angles: { coxa: -5, femur: 0, tibia: 0 }, state: LegState.Fault, switches, setpointClamped: false });
    await until(() => client!.getSnapshot().legs[1]?.state === "Fault");
  });

  it("keeps trying until the brain starts", async () => {
    const placeholder = await startBrain();
    const { port } = placeholder;
    await placeholder.feed.close();

    client = createFeedClient({ url: `ws://127.0.0.1:${port}`, retryMs: RETRY_MS });
    await new Promise((resolve) => setTimeout(resolve, 5 * RETRY_MS));
    expect(client.getSnapshot().connection).not.toBe("connected");

    await startBrain(port);
    await until(() => client!.getSnapshot().connection === "connected");
  });

  it("stops reconnecting once closed", async () => {
    const placeholder = await startBrain();
    const { port } = placeholder;
    await placeholder.feed.close();

    client = createFeedClient({ url: `ws://127.0.0.1:${port}`, retryMs: RETRY_MS });
    client.close();
    await startBrain(port);
    await new Promise((resolve) => setTimeout(resolve, 5 * RETRY_MS));
    expect(client.getSnapshot().connection).toBe("closed");
  });

  it("sets a foot target that moves the simulated leg there, with commanded and actual feet coinciding", async () => {
    const brain = await startBrainWithSimulatedLeg();
    client = createFeedClient({ url: brain.feed.url, retryMs: RETRY_MS });
    await until(() => client!.getSnapshot().connection === "connected" && client!.getSnapshot().geometry !== undefined);

    const target = { x: 131.3, y: 17.7, z: -104.9 };
    expect(client.setFootTarget(1, target)).toBe(true);
    await until(() => client!.getSnapshot().footTargets[1] !== undefined);
    expect(client.getSnapshot().footTargets[1]).toEqual(target);

    const footOf = (angles: Parameters<typeof forwardKinematics>[1] | undefined) =>
      angles ? forwardKinematics(geometry, angles).foot : { x: Infinity, y: 0, z: 0 };
    await until(() => distance(footOf(client!.getSnapshot().legs[1]?.angles), target) < 0.1);
    const snapshot = client.getSnapshot();
    expect(distance(footOf(snapshot.commanded[1]), target)).toBeLessThan(0.01);
    expect(distance(footOf(snapshot.commanded[1]), footOf(snapshot.legs[1]!.angles))).toBeLessThan(0.1);
    expect(snapshot.rejection).toBeUndefined();
  });

  it("shows why the brain refused a foot target, until one is accepted", async () => {
    const brain = await startBrainWithSimulatedLeg();
    client = createFeedClient({ url: brain.feed.url, retryMs: RETRY_MS });
    await until(() => client!.getSnapshot().connection === "connected");

    client.setFootTarget(1, { x: 400, y: 0, z: 0 });
    await until(() => client!.getSnapshot().rejection !== undefined);
    expect(client.getSnapshot().rejection).toMatchObject({ leg: 1, reason: "tooFar" });
    expect(client.getSnapshot().footTargets[1]).toBeUndefined();
    expect(client.getSnapshot().commanded[1]).toBeUndefined(); // the brain sent the leg nothing

    client.setFootTarget(1, { x: 130, y: 0, z: -110 });
    await until(() => client!.getSnapshot().footTargets[1] !== undefined);
    expect(client.getSnapshot().rejection).toBeUndefined();
  });

  it("shows each leg's chip ID, and why it faulted", async () => {
    const brain = await startBrainWithSimulatedLeg();
    client = createFeedClient({ url: brain.feed.url, retryMs: RETRY_MS });
    await until(() => client!.getSnapshot().legs[1]?.state === "Ready");
    expect(client.getSnapshot().sessions[1]).toMatchObject({ chipId: simulatedChipId(1) });
    expect(client.getSnapshot().sessions[1]?.problem).toBeUndefined();

    brain.emergencyStop();
    await until(() => client!.getSnapshot().legs[1]?.state === "Fault" && client!.getSnapshot().sessions[1]?.fault !== undefined);
    expect(client.getSnapshot().sessions[1]?.fault).toEqual({ fault: "EmergencyStop" });
  });

  it("shows why the brain won't drive a leg", async () => {
    const brain = await startBrainWithSimulatedLeg({ calibrated: false });
    client = createFeedClient({ url: brain.feed.url, retryMs: RETRY_MS });
    await until(() => client!.getSnapshot().sessions[1]?.problem !== undefined);
    expect(client.getSnapshot().sessions[1]?.problem).toMatchObject({ kind: "noCalibration" });
    expect(client.getSnapshot().legs[1]?.state).toBe("Uncalibrated");
  });

  it("can't set a foot target while disconnected", async () => {
    const placeholder = await startBrain();
    await placeholder.feed.close();
    client = createFeedClient({ url: `ws://127.0.0.1:${placeholder.port}`, retryMs: RETRY_MS });
    expect(client.setFootTarget(1, { x: 130, y: 0, z: -110 })).toBe(false);
  });
});
