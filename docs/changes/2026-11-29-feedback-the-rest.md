# Feedback, step 3: the rest of the ten

Date: 2026-11-29. Step 3 of `docs/superpowers/specs/2026-11-29-feedback-pieces-design.md`; after
`2026-11-29-feedback-brain-settings-home.md`.

## What changed

- **Sprint, Week, Project's sprint band**: "The sprint could not be read." / "This week’s time could not be read."
  with Try again; Azure DevOps' own reason shows under it (`note`).
- **A brain page, Changes, the diff viewer, the wiki picker, Agents**: `Failed` instead of raw text ("This page
  could not be read.", "The changes could not be read.", "The diff viewer could not start.", "The project’s wikis
  could not be read.", "Which agents are installed could not be checked."), with Try again where reading again can
  help (not the diff viewer: its editor failing to load lasts the session).
- **Figures**: Stats, Budgets, a task's AI usage and its time say a failed read with Try again; AI usage shows "–"
  while reading instead of €0 (`useHomeStatsQuery`, `useBudgetQuery`, `useTaskUsageQuery`).
- **Finish**: says when the review notes could not be read ("… unresolved comments may be missing here.") with
  Try again; before, the reminder just disappeared.
- **Setup**: a task that no longer exists gets a page with Back to Home; steps that cannot be read say so with Try
  again (before: a notice and an empty list); Retry is busy while it runs; "Back to Sprint" says "Back to Home",
  where it always went.
- **Work item picker**: a failed sprint or search is said once in the list, with the reason and Try again (which
  reads both again), no notice.
- `Failed` takes a `note`: a reason meant for a person, shown as it is.
- `plainRemoteMessage` (`src/shared/errors.ts`, used by the preload) drops the error class name too ("AdoError:").

## Verified

- `npm run typecheck`, `npm run lint`, renderer tests (2263), the new shared test.
- A fresh review: its important findings fixed (the usage failure broke the panel's grid; the picker's sprint
  failure still raised a notice and Try again did not read the sprint again), and Azure DevOps reasons shown alike.
- In the running app (macOS, dark and light): every page in this step loads with nothing stuck; offline (a dead
  proxy) Sprint, Project's sprint and the picker said the failure with the reason and Try again, no notice; a gone
  task's Setup page with Back to Home. The "AdoError:" prefix it saw is fixed after it, not seen again.

## Known gaps

- A Copilot budget that fails to read shows nothing (the band appears only once it has usage); stepping to a month
  that fails leaves only Try again (the month arrows are inside the loaded view).
- The Try again in Setup's Failed has no busy state; the time card shows nothing while reading.
- Most new tests were written with their code; the budget band's never failed first.
