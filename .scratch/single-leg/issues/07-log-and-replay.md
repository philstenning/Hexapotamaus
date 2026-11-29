# 07 — Message log and replay in the viewer

Status: done
Type: AFK

## Parent

[Single-leg milestone spec](../spec.md)

## What to build

The brain logs every frame it sends and receives, with timestamps, to a simple log file per run. The viewer can load a log and replay it with play, pause, scrub and speed controls. It shows the leg, the switch states and the faults over time, so you can see why the leg did what it did.

## Acceptance criteria

- [x] Every brain run writes a log, in a documented format, that includes all frames in both directions.
- [x] Replaying a log in the viewer reproduces the live view: leg pose, state, switch states and faults.
- [x] Scrubbing to any moment shows the state at that moment.
- [x] Logs from the simulated and real leg replay the same way.

## Blocked by

- [04](04-viewer-tracer.md)

## Comments

2026-11-29: Done, on `main`. Notes for later slices:

- **Format:** JSON Lines, documented in [docs/frame-log.md](../../../docs/frame-log.md): a header (geometry, source interface, start time), then `frame` lines (`t` ms, `dir` tx/rx, hex `id` and `data`), `sessionEvent` lines and `footTarget` lines. Read and written by `packages/brain/src/frame-log-format.ts` (browser-safe, `@hexapotamaus/brain/frame-log-format`).
- **Logging** wraps the brain's frame transport (`createFrameRecorder(...).wrap`), so nothing reaches the bus unlogged and sim and real-leg logs are the same kind. Logs go to `logs/brain-<UTC start>.jsonl` (gitignored), `--log-dir` to move them. A failed write mid-run is reported once and the brain carries on.
- **Replay:** the viewer's **Open log…** button. `packages/dashboard/src/replay.ts` rebuilds the feed messages from the frames and runs them through the same reducer as the live client (`feed-state.ts`), with checkpoints so scrubbing is cheap. A test (`replay-matches-live.test.ts`) runs brain + simulated leg + live viewer and checks the replay shows the same statuses, session, fault and foot target.
- Only why the brain won't drive a leg (no or mismatched calibration) comes from session events: it never appears on the bus. Foot target rejections aren't logged.
- No real-leg log yet: re-check replay with a `can0` log in slice 09.
