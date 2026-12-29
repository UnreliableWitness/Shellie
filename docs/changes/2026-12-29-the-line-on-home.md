# The line on Home

Release 3 of `docs/superpowers/specs/2026-12-28-first-run-story-design.md`; plan
`docs/superpowers/plans/2026-12-29-first-run-story-3-line-on-home.md`.

## What changed

Home has one row above My tasks for the active project: "Webshop, from item to merged", with how much work stands in each
stage. A press on a stage opens the Overview with that stage chosen. A project without a Triage bot has three stages.

## How it works

- `LineRow` (`src/renderer/components/home/`) asks `line:get`, the call and the five-minute memory of the Overview. It asks
  once Home's own reading is there, never on a timer, so it holds nothing up.
- Its place is kept while it is read. It is not there while Get started has steps left, when every stage is empty, when
  nothing could be read, or without a project.
- The screen `project` takes a `stage`. The stage words and what the counts are made of are shared (`lineWords.tsx`).
- `useGetStarted` is null until it is known whether first steps are left, so the row does not flash for a new person.

## Known gaps

- A project with nothing on its line has the row for a moment, until that is known.
- When part of the tracker could not be read the row says so, as a zero may then be wrong.
- The counts follow the next time Home is opened, not while it stays open.
