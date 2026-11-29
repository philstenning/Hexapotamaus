import type { ChangeEvent } from "react";
import type { FrameLogSessionEvent } from "@hexapotamaus/brain/frame-log-format";
import { PLAYBACK_SPEEDS, formatPlaybackTime, type Playback } from "./playback.ts";
import type { Replay } from "./replay.ts";

/** A button that picks a brain frame log (logs/brain-*.jsonl) to replay. */
export function OpenLogButton({ onOpen, error }: { onOpen: (file: File) => void; error: string | undefined }) {
  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // so choosing the same file again reloads it
    if (file) onOpen(file);
  }
  return (
    <div className="flex flex-col gap-1">
      <label className="cursor-pointer self-start rounded bg-slate-800 px-2.5 py-1 hover:bg-slate-700">
        Open log…
        <input type="file" accept=".jsonl,application/jsonl,text/plain" onChange={choose} className="sr-only" />
      </label>
      {error && <p className="text-red-300">Can't replay that file: {error}</p>}
    </div>
  );
}

interface ReplayBarProps {
  replay: Replay;
  fileName: string;
  playback: Playback;
  onToggle: () => void;
  onSeek: (time: number) => void;
  onSpeed: (speed: number) => void;
  onClose: () => void;
}

/** Play, pause, scrub and speed for the log being replayed. */
export function ReplayBar({ replay, fileName, playback, onToggle, onSeek, onSpeed, onClose }: ReplayBarProps) {
  const { header, duration } = replay;
  return (
    <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 border-t border-slate-800 bg-slate-900/90 p-3 text-sm backdrop-blur">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="rounded bg-sky-500/20 px-2 py-0.5 text-xs text-sky-300">Replay</span>
        <span className="truncate font-mono text-xs text-slate-300" title={fileName}>
          {fileName}
        </span>
        <span className="text-xs text-slate-500">
          {header.source}, started {new Date(header.startedAt).toLocaleString()}
        </span>
        <button type="button" onClick={onClose} className="ml-auto rounded bg-slate-800 px-2.5 py-1 hover:bg-slate-700">
          Back to live
        </button>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onToggle}
          aria-label={playback.playing ? "Pause" : "Play"}
          className="w-16 rounded bg-sky-400 px-2.5 py-1 font-medium text-slate-900 hover:bg-sky-300"
        >
          {playback.playing ? "Pause" : "Play"}
        </button>
        <input
          type="range"
          min={0}
          max={duration}
          step="any"
          value={playback.time}
          onChange={(event) => onSeek(Number(event.target.value))}
          aria-label="Time in the log"
          className="min-w-0 flex-1 accent-sky-400"
        />
        <span className="font-mono text-xs whitespace-nowrap text-slate-300 tabular-nums">
          {formatPlaybackTime(playback.time)} / {formatPlaybackTime(duration)}
        </span>
        <select
          value={playback.speed}
          onChange={(event) => onSpeed(Number(event.target.value))}
          aria-label="Speed"
          className="rounded bg-slate-800 px-1.5 py-1"
        >
          {PLAYBACK_SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}×
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** The brain's newest session events up to the replay's moment: why it did what it did. */
export function ReplayEvents({ events }: { events: FrameLogSessionEvent[] }) {
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">Brain events</h2>
      {events.length === 0 ? (
        <p className="text-slate-500">None yet</p>
      ) : (
        <ol className="space-y-1 text-xs">
          {events.map((event, index) => (
            <li key={`${event.t}-${index}`} className="flex gap-2">
              <span className="font-mono text-slate-500 tabular-nums">{formatPlaybackTime(event.t)}</span>
              <span className="text-slate-300">{event.message}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
