# The live view starts at the running app, release 1: implementation plan

> **For agentic workers:** superpowers:executing-plans. The owner approved the spec with "yes go for it"; built in one session.

**Goal:** the live view opens at what runs, with figures of now, and zooms through the routes of a service to its code.

**Architecture:** main reads the shape from the brain and asks Application Insights each minute; pure functions lay services,
systems and code on one grid; the engine that is there draws it.

**Spec:** `docs/superpowers/specs/2026-12-30-live-view-from-the-app-design.md`

## Decisions

- A repository's code is one block under all services a person said come from it. So a repository with six services is there
  once, and every service still has its own place on it. A service without a repository has a place without code.
- Over a service lie two sheets: its figures, and under those its routes. Each fades as somebody comes nearer.
- One grid for services, systems, code and the calendar; calls run between its rows and columns, by one rule.
- "Now" is the ten minutes that ended five minutes ago: Application Insights is up to five minutes late, and a window that ends
  later would count too little.
- The answers go through `measure()`, with what the brain has as `known`: the same names, and nothing new to clean.
- A project of which the brain knows no service keeps the view it had.

## Review focus

- A service that logs nothing, or has no routes: it says so, and has no figure 0.
- A log that does not answer: the shape stays, with the reason in words and no pulses.
- Another environment chosen while an answer is on its way: that answer is dropped.
- No yes for the traffic, or a yes for another place: nothing is asked.
- Many services, or an api with more than 20 routes in one folder: still a view, with its routes by name.

## Tasks

- [ ] 1. `src/shared/liveRunning.ts`, `traffic/disk.ts` (`runningIn`), `traffic/ask.ts` (`askNow`), `src/main/live/running.ts`,
      `src/main/live/pulse.ts`, IPC `live:running` and `live:pulse`; tests on a brain in a folder with a made-up log
- [ ] 2. `src/renderer/live/grid.ts` (places and ways), `scene.ts`; tests: nothing overlaps, every call has a way
- [ ] 3. `engine.ts`, `lids.ts`: sheets over services, calls, fading; `LiveScreen.tsx`: environment, figures' time, whose code
- [ ] 4. Seen in a browser on a made-up shop; the frame time beside that of today's view
- [ ] 5. Change note, `docs/words.md` and `docs/telemetry.md` when they need it, all checks, pull request
