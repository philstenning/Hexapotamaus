import { afterEach, describe, expect, it } from "vitest";
import { LegState, ManualClock, createInProcessBus, encodeEmergencyStop, encodeLegStatus, type LegStatus } from "@hexapotamaus/protocol";
import { simulatedChipId, startSimulatedLeg } from "@hexapotamaus/sim";
import {
  createFootTargets,
  startControlLoop,
  startLegSessions,
  startStatusMonitor,
  startViewerFeed,
  type ViewerFeed,
  type ViewerFeedMessage,
  type ViewerRequest,
} from "./index.ts";

const geometry = { coxa: 50, femur: 90, tibia: 135, tibiaOffset: 0 };
const ranges = { coxa: { min: -60, max: 60 }, femur: { min: -60, max: 90 }, tibia: { min: 0, max: 150 } };
const switches = { coxaLimit: false, femurLimit: true, tibiaLimit: false, footTouch: true, footLoaded: false };

/** A browser-like viewer: Node's own WebSocket client, collecting every message it receives. */
async function connectViewer(url: string) {
  const socket = new WebSocket(url);
  const messages: ViewerFeedMessage[] = [];
  socket.addEventListener("message", (event) => messages.push(JSON.parse(String(event.data))));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  const closed = new Promise<void>((resolve) => socket.addEventListener("close", () => resolve()));
  const request = (message: ViewerRequest | object) => socket.send(JSON.stringify(message));
  return { socket, messages, closed, request, waitFor: (count: number) => until(() => messages.length >= count) };
}

async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function setup() {
  const bus = createInProcessBus();
  const leg = bus.connect();
  const monitor = startStatusMonitor(bus.connect());
  const report = (status: LegStatus) => leg.send(encodeLegStatus(status));
  return { monitor, report };
}

let feed: ViewerFeed | undefined;
afterEach(async () => {
  await feed?.close();
  feed = undefined;
});

describe("viewer feed", () => {
  it("greets each viewer with the leg geometry, then forwards every status frame", async () => {
    const { monitor, report } = setup();
    feed = await startViewerFeed({ statuses: monitor, geometry, port: 0 });
    const viewer = await connectViewer(feed.url);
    await viewer.waitFor(1);

    report({ leg: 3, angles: { coxa: 1.5, femur: -20, tibia: 100.25 }, state: LegState.Ready, switches, setpointClamped: true });
    report({ leg: 3, angles: { coxa: 2, femur: -20, tibia: 100 }, state: LegState.Fault, switches, setpointClamped: false });
    await viewer.waitFor(3);

    expect(viewer.messages).toEqual([
      { type: "hello", geometry },
      { type: "legStatus", leg: 3, angles: { coxa: 1.5, femur: -20, tibia: 100.25 }, state: "Ready", switches, setpointClamped: true },
      { type: "legStatus", leg: 3, angles: { coxa: 2, femur: -20, tibia: 100 }, state: "Fault", switches, setpointClamped: false },
    ]);
  });

  it("serves several viewers, and carries on when one leaves", async () => {
    const { monitor, report } = setup();
    feed = await startViewerFeed({ statuses: monitor, geometry, port: 0 });
    const first = await connectViewer(feed.url);
    const second = await connectViewer(feed.url);
    await Promise.all([first.waitFor(1), second.waitFor(1)]);

    first.socket.close();
    await first.closed;
    report({ leg: 1, angles: { coxa: 0, femur: 0, tibia: 0 }, state: LegState.Hold, switches, setpointClamped: false });
    await second.waitFor(2);
    expect(second.messages[1]).toMatchObject({ type: "legStatus", leg: 1, state: "Hold" });
    expect(first.messages).toHaveLength(1);
  });

  it("disconnects its viewers and stops listening when closed", async () => {
    const { monitor } = setup();
    feed = await startViewerFeed({ statuses: monitor, geometry, port: 0 });
    const viewer = await connectViewer(feed.url);
    const url = feed.url;
    await feed.close();
    feed = undefined;
    await viewer.closed;
    await expect(connectViewer(url)).rejects.toBeDefined();
  });

  it("tells every viewer each joint setpoint the brain sends: the commanded angles", async () => {
    const bus = createInProcessBus();
    const clock = new ManualClock();
    const loop = startControlLoop({ transport: bus.connect(), clock, setpoints: () => ({ 4: { coxa: 1.234, femur: 5, tibia: 99.5 } }) });
    feed = await startViewerFeed({ statuses: startStatusMonitor(bus.connect()), setpoints: loop, geometry, port: 0 });
    const viewer = await connectViewer(feed.url);
    await viewer.waitFor(1);

    await clock.sleep(20);
    await viewer.waitFor(2);
    expect(viewer.messages[1]).toEqual({ type: "legSetpoint", leg: 4, angles: { coxa: 1.234, femur: 5, tibia: 99.5 } });
    loop.stop();
  });

  it("lets a viewer set a foot target, and tells every viewer the joint angles it became", async () => {
    const { monitor } = setup();
    const footTargets = createFootTargets({ geometry, ranges });
    feed = await startViewerFeed({ statuses: monitor, footTargets, geometry, port: 0 });
    const asker = await connectViewer(feed.url);
    const watcher = await connectViewer(feed.url);
    await Promise.all([asker.waitFor(1), watcher.waitFor(1)]);

    const target = { x: 130, y: 0, z: -110 };
    asker.request({ type: "setFootTarget", leg: 1, target });
    await Promise.all([asker.waitFor(2), watcher.waitFor(2)]);

    const angles = footTargets.get(1)!.angles;
    expect(angles.femur).toBeCloseTo(16, 0);
    expect(asker.messages[1]).toEqual({ type: "footTarget", leg: 1, target, angles });
    expect(watcher.messages[1]).toEqual({ type: "footTarget", leg: 1, target, angles });
  });

  it("refuses an unreachable foot target, telling only the viewer that asked why", async () => {
    const { monitor } = setup();
    const footTargets = createFootTargets({ geometry, ranges });
    feed = await startViewerFeed({ statuses: monitor, footTargets, geometry, port: 0 });
    const asker = await connectViewer(feed.url);
    const watcher = await connectViewer(feed.url);
    await Promise.all([asker.waitFor(1), watcher.waitFor(1)]);

    asker.request({ type: "setFootTarget", leg: 1, target: { x: 400, y: 0, z: 0 } });
    await asker.waitFor(2);
    expect(asker.messages[1]).toMatchObject({
      type: "footTargetRejected",
      leg: 1,
      target: { x: 400, y: 0, z: 0 },
      reason: "tooFar",
      message: expect.stringMatching(/beyond the leg's 225 mm reach/),
    });
    expect(footTargets.get(1)).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(watcher.messages).toHaveLength(1);
  });

  it.each([
    ["not JSON", "{oops"],
    ["an unknown request", JSON.stringify({ type: "dance" })],
    ["a bad leg", JSON.stringify({ type: "setFootTarget", leg: 7, target: { x: 130, y: 0, z: -110 } })],
    ["a target with a missing coordinate", JSON.stringify({ type: "setFootTarget", leg: 1, target: { x: 130, y: 0 } })],
  ])("answers %s with an invalid-request rejection", async (_, raw) => {
    const { monitor } = setup();
    const footTargets = createFootTargets({ geometry, ranges });
    feed = await startViewerFeed({ statuses: monitor, footTargets, geometry, port: 0 });
    const viewer = await connectViewer(feed.url);
    await viewer.waitFor(1);
    viewer.socket.send(raw);
    await viewer.waitFor(2);
    expect(viewer.messages[1]).toMatchObject({ type: "footTargetRejected", reason: "invalidRequest" });
    expect(footTargets.setpoints()).toEqual({});
  });

  it("tells every viewer each leg's session: its chip ID, why the brain won't drive it, and its fault", async () => {
    const bus = createInProcessBus();
    const clock = new ManualClock();
    startSimulatedLeg({ transport: bus.connect(), clock, leg: 2 });
    const brain = bus.connect();
    const sessions = startLegSessions({ transport: brain, clock, calibrations: () => undefined });
    feed = await startViewerFeed({ statuses: startStatusMonitor(brain), sessions, geometry, port: 0 });
    const viewer = await connectViewer(feed.url);
    await viewer.waitFor(1);

    await clock.sleep(20);
    const session = () => viewer.messages.filter((m) => m.type === "legSession").at(-1);
    await until(() => session()?.problem !== undefined);
    expect(session()).toEqual({
      type: "legSession",
      leg: 2,
      chipId: simulatedChipId(2),
      problem: { kind: "noCalibration", message: expect.stringMatching(/no joint calibration/) },
    });

    bus.connect().send(encodeEmergencyStop());
    await until(() => session()?.fault !== undefined);
    expect(session()).toMatchObject({ leg: 2, fault: { fault: "EmergencyStop" } });

    // A viewer that connects later is told at once.
    const late = await connectViewer(feed.url);
    await until(() => late.messages.some((m) => m.type === "legSession"));
    expect(late.messages[1]).toMatchObject({ type: "legSession", leg: 2, chipId: simulatedChipId(2), fault: { fault: "EmergencyStop" } });
  });

  it("refuses foot targets when the brain isn't taking them", async () => {
    const { monitor } = setup();
    feed = await startViewerFeed({ statuses: monitor, geometry, port: 0 });
    const viewer = await connectViewer(feed.url);
    await viewer.waitFor(1);
    viewer.request({ type: "setFootTarget", leg: 1, target: { x: 130, y: 0, z: -110 } });
    await viewer.waitFor(2);
    expect(viewer.messages[1]).toMatchObject({ type: "footTargetRejected", reason: "notTakingTargets" });
  });
});
