import type { ViewerFeedMessage, ViewerRequest } from "@hexapotamaus/brain/viewer-feed-messages";
import type { Point3 } from "@hexapotamaus/kinematics";
import type { LegPosition } from "@hexapotamaus/protocol";
import { applyFeedMessage, initialFeedSnapshot, type FeedSnapshot } from "./feed-state.ts";

export * from "./feed-state.ts";

export interface FeedClient {
  /** The current snapshot. A new object whenever anything changes, so it works with useSyncExternalStore. */
  getSnapshot(): FeedSnapshot;
  /** Calls `listener` after every change. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /**
   * Asks the brain to move `leg`'s foot to `target`, in the leg's frame (mm). The answer
   * arrives in the snapshot as a foot target or a rejection. False if not connected.
   */
  setFootTarget(leg: LegPosition, target: Point3): boolean;
  /** Disconnects and stops reconnecting. */
  close(): void;
}

export interface FeedClientOptions {
  /** The brain's feed, e.g. ws://localhost:8787. */
  url: string;
  /** How long to wait before trying again after the connection drops or fails. Default 1000 ms. */
  retryMs?: number;
}

/**
 * The viewer's connection to the brain's feed. It reconnects whenever the connection
 * drops, so a restarted brain is picked up without reloading the page.
 */
export function createFeedClient(options: FeedClientOptions): FeedClient {
  const retryMs = options.retryMs ?? 1000;
  const listeners = new Set<() => void>();
  let snapshot = initialFeedSnapshot("connecting");
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  function update(change: Partial<FeedSnapshot>): void {
    snapshot = { ...snapshot, ...change };
    for (const listener of [...listeners]) listener();
  }

  function receive(message: ViewerFeedMessage): void {
    update(applyFeedMessage(snapshot, message, performance.now()));
  }

  function connect(): void {
    retry = undefined;
    update({ connection: "connecting" });
    const ws = new WebSocket(options.url);
    socket = ws;
    ws.addEventListener("open", () => update({ connection: "connected" }));
    ws.addEventListener("message", (event) => {
      let message: ViewerFeedMessage;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return; // not a feed message
      }
      receive(message);
    });
    // A failed connection fires "error" then "close"; a dropped one fires "close".
    ws.addEventListener("close", () => {
      if (socket !== ws || closed) return;
      socket = undefined;
      update({ connection: "disconnected" });
      retry = setTimeout(connect, retryMs);
    });
  }

  connect();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setFootTarget(leg, target) {
      if (socket?.readyState !== WebSocket.OPEN) return false;
      const request: ViewerRequest = { type: "setFootTarget", leg, target };
      socket.send(JSON.stringify(request));
      return true;
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(retry);
      socket?.close();
      socket = undefined;
      update({ connection: "closed" });
    },
  };
}
