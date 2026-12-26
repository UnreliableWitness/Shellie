# Shellie learns from what its own reviewer keeps sending back

Follow-up 1 of `docs/superpowers/specs/2026-12-26-ways-by-moment-design.md`.

The Implementer's reviewer sends a build back until its findings are fixed. When it asks for the same thing in one work
item after another, the builder lacks a way of working. Nobody saw that: each build was looked at alone.

- **Where:** the weekly look at the ways, which ran already. So no extra AI call, but for a brain with fewer than two ways,
  which had no weekly look before (`findings.ts`, `waysHooks.ts`, skills 30).
- **What it sees:** the must-fix findings about the code of the last 90 days, at most 40 and 6 per work item. Not a
  criterion that was not met (that is about one item), nor what the builder answered with a reason.
- **What it may propose:** at most two new ways a week, with their moment. Shellie itself counts that one step rests on
  findings of two work items or more; else the way is dropped.
- **Then:** it waits on the Dreams tab as "From Shellie's own reviews", with the work items it was found in. A person says
  yes or no. The same findings never lead to a second proposal.
- The findings themselves stay on the computer: they are masked, not kept in the brain, and a way that copies eight words
  in a row of one is dropped. Telemetry: source `reviewer` on `brain.ways.look`.

## What was measured

The real skill (Haiku) on made-up findings: three times a subject that came back (money as decimals, a failure nobody
sees, a test that proves nothing), each run twice: 6 of 6 proposed one fitting way at the right moment. Four findings
that have nothing in common, twice: nothing proposed.

## Known gaps

- Only builds on this computer count.
- Not tried on real builds: there are too few yet.
