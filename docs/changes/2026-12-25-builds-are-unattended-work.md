# Builds count in the figures of unattended work

A fault of `2026-12-25-monthly-budget-stops-unattended-work.md` (#669) and `2026-12-25-all-limits-in-one-place.md`
(#670), found while designing the hours of unattended work.

## What was wrong

A build of the Implementer runs in a task, so the cost ledger has it under that task, as a person's work. The forecast
expected it under Bots. So "Unattended work" on AI and cost and on Home left builds out: what it cost, "about" and, in
"at most", what a build had used today. A build limit in tokens was worked out in euros with the price of the
Implementer's questions, which themselves counted against no limit in "at most".

The brake was right: it stops builds, and a build's own daily limit counts what the build itself keeps.

## Now

`src/main/budget/buildSessions.ts` knows a build's requests by its sessions (`Task.botSessions` and the build's rounds).
What a person did in the same task stays theirs. The Implementer's questions count under the project's bots.

## Known gaps

- A session a build's OpenCode agent starts for a helper has an id of its own, and is not counted here.
- The Cost report still has builds under "People's tasks": that is a question to the owner in the design of the hours.
