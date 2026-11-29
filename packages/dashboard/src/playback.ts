/** Where a replay is, and whether it is playing. Times are ms into the log. */
export interface Playback {
  readonly time: number;
  readonly playing: boolean;
  /** 1 is real time. */
  readonly speed: number;
}

export const PLAYBACK_SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4] as const;

export const startPlayback: Playback = { time: 0, playing: false, speed: 1 };

/** `elapsedMs` of wall-clock time later. Stops at the end of the log. */
export function advancePlayback(playback: Playback, elapsedMs: number, duration: number): Playback {
  if (!playback.playing) return playback;
  const time = Math.min(duration, playback.time + elapsedMs * playback.speed);
  return { ...playback, time, playing: time < duration };
}

/** Goes to `time`, kept within the log. Playing carries on from there. */
export function seekPlayback(playback: Playback, time: number, duration: number): Playback {
  return { ...playback, time: Math.min(duration, Math.max(0, time)) };
}

/** Play from where it is, or from the start if it has reached the end; or pause. */
export function togglePlayback(playback: Playback, duration: number): Playback {
  if (playback.playing) return { ...playback, playing: false };
  return { ...playback, playing: true, time: playback.time >= duration ? 0 : playback.time };
}

/** "m:ss.s", e.g. 1:05.3. */
export function formatPlaybackTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = (tenths % 600) / 10;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}
