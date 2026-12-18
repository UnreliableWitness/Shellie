# The brain job runner no longer names tidy or ontology

Date: 2026-12-17, branch `agent/issues/506-job-runner-hard-codes-tidy-and-map-map-n`. Issue #506, found by the
nightly review of the day's merges.

## What changed

- **Hooks say what a job with nothing to do reads.** A `promptFor` hook returns `{ skip: text }` instead of `null`;
  the runner ends the job done with that text and runs no agent. The tidy hook says `Nothing to tidy`, the settle
  and picture hooks `Nothing to re-evaluate`. The runner's own kind chain for these texts is gone.
- **`unattended` dep.** Which jobs have a half-done run put back when they fail after their agent started is now a
  `BrainJobDeps.unattended(job)` that main passes (tidy and ontology), not a kind check inside the runner.
- **main.ts asks each hook in turn** for the prompt and takes the first answer that is not undefined, in place of the
  nested ternary over the kinds. Every hook already answers undefined for kinds that are not its own.

## Why

The generic runner had grown kind-specific cases each time a feature needed one. They now live with the feature's
hooks. What a person sees does not change.

## Not in this change

- The issue's map parts (the map notes inside `job.result`, the System screen's `mapped:` split): the map pass and
  the System screen were removed (#507, 2026-12-16-system-screen-removed), so there is nothing left to move.
- `stamp` and `afterJob` are still wired one hook at a time: only the reads hook has a `stamp`, and the `afterJob`
  calls differ in their error handling.
- The per-kind timeouts and the capture/lessons handling in the runner. No telemetry events changed.

## Verified

- `jobs.test.ts`: a `{ skip }` ends the job done with its text, with no agent run and no commit; a failed job is put
  back only when `unattended` says so. `tidyHooks.test.ts` and `settleHooks.test.ts` expect `{ skip }`.
- `npm test`, `npm run typecheck`, `npm run lint`.

## Not verified

- The running app, and Windows (CI only).
