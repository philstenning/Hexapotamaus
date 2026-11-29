import { describe, expect, it } from "vitest";
import { advancePlayback, formatPlaybackTime, seekPlayback, startPlayback, togglePlayback } from "./playback.ts";

describe("playback", () => {
  it("moves on with the wall clock at its speed while playing, not while paused", () => {
    const playing = togglePlayback(startPlayback, 10_000);
    expect(advancePlayback(playing, 100, 10_000).time).toBe(100);
    expect(advancePlayback({ ...playing, speed: 4 }, 100, 10_000).time).toBe(400);
    expect(advancePlayback({ ...playing, speed: 0.25 }, 100, 10_000).time).toBe(25);
    expect(advancePlayback(startPlayback, 100, 10_000)).toBe(startPlayback);
  });

  it("stops at the end, and plays again from the start", () => {
    const end = advancePlayback({ time: 9_950, playing: true, speed: 1 }, 100, 10_000);
    expect(end).toEqual({ time: 10_000, playing: false, speed: 1 });
    expect(togglePlayback(end, 10_000)).toEqual({ time: 0, playing: true, speed: 1 });
    expect(togglePlayback({ time: 500, playing: true, speed: 1 }, 10_000)).toEqual({ time: 500, playing: false, speed: 1 });
  });

  it("scrubs to any moment within the log, carrying on playing if it was", () => {
    expect(seekPlayback({ time: 0, playing: true, speed: 2 }, 4_000, 10_000)).toEqual({ time: 4_000, playing: true, speed: 2 });
    expect(seekPlayback(startPlayback, -5, 10_000).time).toBe(0);
    expect(seekPlayback(startPlayback, 20_000, 10_000).time).toBe(10_000);
  });

  it("shows times as minutes and seconds", () => {
    expect(formatPlaybackTime(0)).toBe("0:00.0");
    expect(formatPlaybackTime(65_349)).toBe("1:05.3");
    expect(formatPlaybackTime(600_000)).toBe("10:00.0");
  });
});
