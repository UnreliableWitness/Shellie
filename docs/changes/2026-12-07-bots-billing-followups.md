# Bots: bot cost goes to the cost server, and a try is not billed

2026-12-07. Two answers of the owner to what `2026-12-07-bots-owner-decisions.md` left open: "1 ok" (send bot cost
to the cost server) and "2 no" (a customer does not pay for a colleague trying a bot).

## What changed

- **Bot cost is sent.** The switch `botCostSending` (`src/main/ledger/serverRecord.ts`) is on. A bot's run on a
  work item is sent as that work item's cost (`level: 'task'`, `taskId: 'bot:<bot>:<work item>'`, `repo: ''`,
  `workItemType: null`); a run on a pull request or a failed build as its project's overhead (`level: 'repo'`,
  `repo: ''`). Runs kept since the bots shipped are sent at the next pass.
- **A server that does not know these records costs one request.** The shapes were never shown to the real server.
  So when the server refuses a bot's record, `CostSender` sends no more bot records until the next launch or a new
  connection (`botsHeld`), and shows no error: the developer's own cost keeps going as before. A server that learns
  the shapes later gets the kept records then.
- **A try is not billable.** `billableOf` asks the bots' store whether the session's run was a try (`triedOf`: the
  outcome `tried`, or a draft's try). A try that was posted after all became a run, and is billable. A run this
  computer does not know by its session (still going, or forgotten) keeps what was stored, so a try's record is
  billable for the minute it runs and not after. A try's record is still sent, as not billable, like a task's
  non-billable cost.
- The setup says it: the cost counts as the work item's AI cost, goes to a connected cost server, a try is not
  billed.

## Verified

- `CostSender.test.ts`: a refusing server gets one bot record alone and no more, no error, the other records sent.
- `LedgerService.test.ts`: a try is not billable; an unknown run keeps the stored value. `startBots.test.ts`:
  `triedOf` by outcome.
- `npm run typecheck`, `npm run lint`, the ledger, cost server, bots and home tests.

## Not run for real

- Nothing was sent to the real cost server. If it refuses the shapes, bot cost is in Shellie's report only, and
  nothing tells the developer: look for `[costServer] record rejected` in the log.

## Known gaps

- A failed try cannot be told from a failed run (both end as `failed`), so it stays billable.
- The hold is per launch: each launch asks the server once more with one bot record.
