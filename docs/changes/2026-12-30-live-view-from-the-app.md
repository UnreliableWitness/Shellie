# The live view starts at the running app

Spec: `docs/superpowers/specs/2026-12-30-live-view-from-the-app-design.md`, plan: `docs/superpowers/plans/2026-12-30-live-view-from-the-app-1.md` (release 1 of 2).

The live view (still only behind typing "live view" in full) opens at what runs in an environment: each service with its requests, the
systems it uses, and who calls whom. Coming nearer to a service gives its routes, then its code, down to a line. The people, the
checks, the releases and the calendar lie below. A project of which the brain knows no service keeps the view it had.

## How it works

- **The shape** is the brain's (`live:running`, `src/main/live/running.ts`): files only, no sign-in. It opens at the environment
  that was looked at last, else at production.
- **What goes on now** is asked of Application Insights each minute (`live:pulse`), only while the figures are on the canvas and only
  where "Read its traffic" is on. It is of ten minutes that ended five minutes ago, for a log is late. The answers go through the
  same `measure()` as the daily read, with what the brain has as known: only names the brain already has come out. They are kept in
  memory only; the pass for a log too, for half an hour. A log that does not answer is left alone for five minutes.
- **One block of code per repository, under all services that come from it** (`src/renderer/live/grid.ts`), so a repository with
  six services is there once. A service of which nobody said where its code is stops at its routes, and the heading offers to say it.
- **Red** is at least three failures, 5% or more, and twice what is usual.
- A pulse on a line is a call, at most one each 0.7 seconds; as many of them are red as calls fail.
- A sheet's words are drawn again only when they changed; before, all were drawn five times a second.

## Verified

- Tests: names and figures from a made-up log on a real brain folder, no question without a yes, the rest after a refusal, one pass
  for many questions; for one to 24 services nothing overlaps and every call has a way that crosses no other service.
- Looked at in Chrome with a made-up shop of eight services on real code: all levels, two environments, playing, 960 × 600, and a
  project without services. Drawing a frame took 6.5 ms, and 4.7 ms for the view without services (headless, on a Mac).

## Known gaps

- Never run on a real project whose services call each other, with a real log, on Windows, or by hand in the app.
- It keeps drawing while there are calls to show, where the earlier view rested.
- Release 2 is not built: failures on the line that caused them.
