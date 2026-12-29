# What a task taught, and two offers on Home

Release 2 of `docs/superpowers/specs/2026-12-28-first-run-story-design.md`; plan
`docs/superpowers/plans/2026-12-29-first-run-story-2-taught.md`.

## What changed

- **A finished task's page has a line "What this taught the brain"**: what went in, what waits for an answer, what goes in once
  the work is accepted, or that there was nothing new. While Shellie still looks back it says so, and when something holds
  it, what: a sign-in, the daily limit, a budget. "Look" opens the brain where the answer is given or the way stands.
- **Home offers a brain** for a project without one, once per project, and **sharing the brain** after the first finished task,
  once. Still one offer at a time: brain, colleague, dreaming, triage.
- **A project added from Settings** goes on to its brain, unless it has one or a guide asked for the project.

## How it works

- `WaysQueue` (`ways.json`) keeps per brain and task the ids of what a look back found and what became of each (`taught`, the
  500 newest). No words, and it never leaves the computer. It counts what happened then: a way taken back later still went in.
- `brain:taught` puts that together with the work that still waits and its jobs (`lookAt` in `waysHooks.ts`, `taught` in
  `training.ts`). Types in `src/shared/taught.ts`, words in `src/renderer/taughtWords.ts`.
- A build of the Implementer has the line too, as its task is looked back at the same way. What its review taught later is added.
- The offer of a brain is remembered in `brainOfferAnswered` (connection ids), the others in `offersAnswered`.

## Known gaps

- Tasks that were looked back at before this have no line.
- Rules for a repository come from a dream over several tasks, so they are not in a task's line. The `ⓘ` says so.
- With several projects added at once, only the first leads to its brain; the others get the offer on Home.
