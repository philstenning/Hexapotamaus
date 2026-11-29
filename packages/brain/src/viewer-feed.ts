import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import type { LegGeometry, Point3 } from "@hexapotamaus/kinematics";
import { LEG_POSITIONS, faultName, isLegPosition, legStateName } from "@hexapotamaus/protocol";
import type { ControlLoop } from "./control-loop.ts";
import { UnreachableTargetError, type FootTargets } from "./foot-targets.ts";
import type { LegSessionInfo, LegSessions } from "./leg-session.ts";
import type { StatusMonitor } from "./status-monitor.ts";
import type { LegSessionMessage, LegStatusMessage, SetFootTargetRequest, ViewerFeedMessage } from "./viewer-feed-messages.ts";

export * from "./viewer-feed-messages.ts";

export interface ViewerFeedOptions {
  /** Where the leg status comes from. */
  statuses: Pick<StatusMonitor, "onStatus">;
  /** Where the commanded joint angles come from. Without it, viewers see only what the legs report. */
  setpoints?: Pick<ControlLoop, "onSetpoint">;
  /** Where each leg's chip ID, calibration problem and fault come from. */
  sessions?: Pick<LegSessions, "onEvent" | "info">;
  /** Takes viewers' foot targets. Without it, the brain refuses them. */
  footTargets?: Pick<FootTargets, "set">;
  /** Sent to each viewer when it connects, to draw the legs with. */
  geometry: LegGeometry;
  /** 0 picks a free port. */
  port: number;
  /** Default 127.0.0.1: only this machine. Use 0.0.0.0 to let other machines watch. */
  host?: string;
}

export interface ViewerFeed {
  /** The feed's address, e.g. ws://127.0.0.1:8787. */
  readonly url: string;
  /** Disconnects every viewer and stops listening. */
  close(): Promise<void>;
}

/** A viewer that has fallen this far behind misses status messages until it catches up. */
const MAX_BUFFERED_BYTES = 64 * 1024;

/**
 * The brain's WebSocket feed for the viewer: a hello with the leg geometry, then every
 * leg status frame and joint setpoint. Viewers can send foot targets back; the brain
 * tells every viewer the ones it accepts, and only the asker the ones it refuses.
 */
export async function startViewerFeed(options: ViewerFeedOptions): Promise<ViewerFeed> {
  const host = options.host ?? "127.0.0.1";
  const server = new WebSocketServer({ port: options.port, host });
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  // After startup, a socket error only affects that viewer; never let it reach the brain.
  server.on("error", (error) => console.error("viewer feed:", error));

  const send = (socket: WebSocket, message: ViewerFeedMessage) => {
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > MAX_BUFFERED_BYTES) return;
    socket.send(JSON.stringify(message));
  };

  const broadcast = (message: ViewerFeedMessage) => {
    for (const socket of server.clients) send(socket, message);
  };

  function receive(socket: WebSocket, raw: string): void {
    const request = parseRequest(raw);
    if (typeof request === "string") {
      send(socket, { type: "footTargetRejected", reason: "invalidRequest", message: request });
      return;
    }
    const { leg, target } = request;
    if (!options.footTargets) {
      send(socket, { type: "footTargetRejected", leg, target, reason: "notTakingTargets", message: "this brain isn't taking foot targets" });
      return;
    }
    try {
      const angles = options.footTargets.set(leg, target);
      broadcast({ type: "footTarget", leg, target, angles });
    } catch (error) {
      if (error instanceof UnreachableTargetError) {
        send(socket, { type: "footTargetRejected", leg, target, reason: error.reason, message: error.message });
        return;
      }
      // A bug, not a bad request: report it, but never let one viewer's request stop the brain.
      console.error("viewer feed: foot target failed:", error);
      send(socket, { type: "footTargetRejected", leg, target, reason: "invalidRequest", message: "the brain failed to handle this target" });
    }
  }

  server.on("connection", (socket) => {
    socket.on("error", () => socket.terminate());
    socket.on("message", (data, isBinary) => {
      if (isBinary) send(socket, { type: "footTargetRejected", reason: "invalidRequest", message: "requests are JSON text" });
      else receive(socket, data.toString());
    });
    send(socket, { type: "hello", geometry: options.geometry });
    for (const leg of LEG_POSITIONS) {
      const info = options.sessions?.info(leg);
      if (info) send(socket, sessionMessage(info));
    }
  });

  const unsubscribe = options.statuses.onStatus((status) => {
    const message: LegStatusMessage = {
      type: "legStatus",
      leg: status.leg,
      angles: status.angles,
      state: legStateName(status.state),
      switches: status.switches,
      setpointClamped: status.setpointClamped,
    };
    broadcast(message);
  });
  const unsubscribeSessions =
    options.sessions?.onEvent(({ leg }) => {
      const info = options.sessions!.info(leg);
      if (info) broadcast(sessionMessage(info));
    }) ?? (() => {});
  const unsubscribeSetpoints =
    options.setpoints?.onSetpoint(({ leg, angles }) => broadcast({ type: "legSetpoint", leg, angles })) ?? (() => {});

  const { port } = server.address() as AddressInfo;
  return {
    url: `ws://${host.includes(":") ? `[${host}]` : host}:${port}`,
    close() {
      unsubscribe();
      unsubscribeSetpoints();
      unsubscribeSessions();
      for (const socket of server.clients) socket.terminate();
      return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

function sessionMessage({ leg, chipId, problem, fault }: LegSessionInfo): LegSessionMessage {
  return {
    type: "legSession",
    leg,
    ...(chipId && { chipId }),
    ...(problem && { problem }),
    ...(fault && { fault: { fault: faultName(fault.fault), ...(fault.joint && { joint: fault.joint }) } }),
  };
}

/** A viewer's request, or a sentence saying why it isn't one. */
function parseRequest(raw: string): SetFootTargetRequest | string {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return "a request must be a JSON object";
  }
  const request = value as Record<string, unknown> | null;
  if (typeof request !== "object" || request === null || request.type !== "setFootTarget") {
    return `unknown request ${JSON.stringify(request?.type ?? value)}`;
  }
  if (typeof request.leg !== "number" || !isLegPosition(request.leg)) return `leg must be 1–6, not ${JSON.stringify(request.leg)}`;
  const target = request.target as Record<string, unknown> | null;
  const coordinate = (axis: keyof Point3) => target?.[axis];
  const [x, y, z] = (["x", "y", "z"] as const).map(coordinate);
  if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") {
    return `target must be { x, y, z } in mm, not ${JSON.stringify(target)}`;
  }
  return { type: "setFootTarget", leg: request.leg, target: { x, y, z } };
}
