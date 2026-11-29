import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { parseFrameLog } from "@hexapotamaus/brain/frame-log-format";
import { LEG_POSITIONS, type LegPosition } from "@hexapotamaus/protocol";
import type { FeedClient } from "./feed-client.ts";
import { LegScene } from "./LegScene.tsx";
import { advancePlayback, seekPlayback, startPlayback, togglePlayback } from "./playback.ts";
import { OpenLogButton, ReplayBar, ReplayEvents } from "./ReplayControls.tsx";
import { createReplay, type Replay } from "./replay.ts";
import { StatusPanel } from "./StatusPanel.tsx";

/** A leg whose last status is older than this is shown as silent. Status comes every 20 ms. */
const STALE_AFTER_MS = 200;
/** How many of the brain's session events a replay lists. */
const EVENTS_SHOWN = 6;

interface LoadedLog {
  readonly replay: Replay;
  readonly fileName: string;
}

export function App({ client }: { client: FeedClient }) {
  const liveFeed = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [log, setLog] = useState<LoadedLog | undefined>();
  const [logError, setLogError] = useState<string | undefined>();
  const [playback, setPlayback] = useState(startPlayback);
  const duration = log?.replay.duration ?? 0;
  useAnimationFrames(log !== undefined && playback.playing, (elapsed) => setPlayback((p) => advancePlayback(p, elapsed, duration)));

  // A replay shows what the live view showed at that moment of the log, on the log's clock.
  const feed = useMemo(() => (log ? log.replay.snapshotAt(playback.time) : liveFeed), [log, playback.time, liveFeed]);
  const wallNow = useNow(100);
  const now = log ? playback.time : wallNow;

  const reported = LEG_POSITIONS.filter((leg) => feed.legs[leg]);
  const [chosen, setChosen] = useState<LegPosition | undefined>();
  const selected = chosen !== undefined && feed.legs[chosen] ? chosen : reported[0];
  const report = selected === undefined ? undefined : feed.legs[selected];
  const live = feed.connection === "connected" && report !== undefined && now - report.receivedAt < STALE_AFTER_MS;

  async function openLog(file: File) {
    try {
      const replay = createReplay(parseFrameLog(await file.text()));
      setLog({ replay, fileName: file.name });
      setLogError(undefined);
      setPlayback(togglePlayback(startPlayback, replay.duration));
    } catch (error) {
      setLogError((error as Error).message);
    }
  }

  const waiting = log
    ? "No leg has reported yet at this point in the log."
    : feed.connection === "connected"
      ? "Connected. Waiting for a leg to report…"
      : "Waiting for the brain…";

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <main className="relative min-h-0 flex-1">
        {feed.geometry && report ? (
          <LegScene geometry={feed.geometry} report={report} live={live} commanded={feed.commanded[report.leg]} />
        ) : (
          <div className="flex h-full items-center justify-center text-slate-400">{waiting}</div>
        )}
        {log && (
          <ReplayBar
            replay={log.replay}
            fileName={log.fileName}
            playback={playback}
            onToggle={() => setPlayback((p) => togglePlayback(p, duration))}
            onSeek={(time) => setPlayback((p) => seekPlayback(p, time, duration))}
            onSpeed={(speed) => setPlayback((p) => ({ ...p, speed }))}
            onClose={() => setLog(undefined)}
          />
        )}
      </main>
      <StatusPanel
        connection={log ? "replay" : feed.connection}
        geometry={feed.geometry}
        legs={reported}
        selected={selected}
        onSelect={setChosen}
        report={report}
        session={selected === undefined ? undefined : feed.sessions[selected]}
        live={live}
        ageMs={report ? now - report.receivedAt : undefined}
        commanded={selected === undefined ? undefined : feed.commanded[selected]}
        footTarget={selected === undefined ? undefined : feed.footTargets[selected]}
        rejection={feed.rejection && (feed.rejection.leg === undefined || feed.rejection.leg === selected) ? feed.rejection : undefined}
        canSetFootTarget={!log && feed.connection === "connected" && selected !== undefined}
        onSetFootTarget={(target) => selected !== undefined && client.setFootTarget(selected, target)}
      >
        <OpenLogButton onOpen={(file) => void openLog(file)} error={logError} />
        {log && <ReplayEvents events={log.replay.eventsAt(playback.time, EVENTS_SHOWN)} />}
      </StatusPanel>
    </div>
  );
}

/** performance.now(), refreshed every `periodMs`. */
function useNow(periodMs: number): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const handle = setInterval(() => setNow(performance.now()), periodMs);
    return () => clearInterval(handle);
  }, [periodMs]);
  return now;
}

/** Calls `onFrame` with the ms since the last frame, every animation frame while `active`. */
function useAnimationFrames(active: boolean, onFrame: (elapsedMs: number) => void): void {
  const [callback] = useState(() => ({ current: onFrame }));
  callback.current = onFrame;
  useEffect(() => {
    if (!active) return;
    let last = performance.now();
    let handle = requestAnimationFrame(function frame(time) {
      callback.current(time - last);
      last = time;
      handle = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(handle);
  }, [active, callback]);
}
