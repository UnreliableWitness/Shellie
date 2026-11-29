# Cost, step 3: one number

Date: 2026-11-29. Step 3 of `docs/superpowers/specs/2026-11-29-cost-and-time-design.md` ("One number"). The owner
chose option 1: totals from the ledger, the Usage tab keeps its session detail from the usage store.

## What changed

- `usage:costs` (the task cost chips: nav, Home, Recently finished, the cost button, the Sprint page's cells) and
  `home:stats` (Home's cost, Project's "AI cost this month") read the cost ledger: billable task records, each at the
  euros it was priced at, so they agree with the report, the timesheet and the cost server, and a new euro rate
  leaves earlier months as they were. The usage store stays the source where main has no ledger (tests).
- `usage:costs` takes a range: Project's Sprint chip counts cost inside the sprint's days (`useTaskCosts(ids, range)`).
- Done and Finish show the ledger's total (the tab's when the ledger has none for the task).
- The Usage tab says "€x as invoiced" when the ledger's total differs by a cent or more, once no request came for a
  minute (the ledger reads Claude Code's session files on its 30 s pass; the tab counts what Claude Code reported live).
- A task removed since still counts for its project (organization and project matched to a connection).
- Readers of the ledger wait for it to load after a launch (`LedgerService.ready`); the window hears
  `ledger:changed` once it has, and the cost hooks (and Home's stats) refetch on it.

## Verified

- `npm run typecheck`, `npm run lint`, renderer (2282) and main (3787) tests (one git clone flake in
  `merge.test.ts` passed on a rerun).
- A fresh review: its findings fixed (an empty ledger at launch, Home not hearing the ledger, the Sprint page, Done and
  Finish still on the usage store, the invoiced line flickering while an agent works, removed tasks' cost leaving
  their project, a copy of 75k records per read).

## Known gaps

- Not seen in the running app: the scratch ledger has almost no task-linked records, so the agreeing figures and the
  "as invoiced" line were checked by tests only.
- The Done and Finish per-tool lines still come from the usage store, under the ledger's total.
- Each cost hook walks the ledger (no index by task); fine at today's sizes.
