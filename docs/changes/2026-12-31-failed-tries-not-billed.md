# A try of a bot that fails or is stopped is not billed

The owner's rule of 2026-12-07: a customer does not pay for a colleague trying a bot. It held only for a try that went
well. One that failed or was stopped was billed, a known gap of `2026-12-07-bots-billing-followups.md`: a failed try
could not be told from a failed run then. Since 2026-12-21 the run says that it was a try, but the ledger did not ask.

## What was wrong

- **The rule** (`triedOf`) looked at the outcome `tried` or a draft, not at who started the run.
- **The session of a failed call was not kept.** It came with the answer, and a call that fails gives none. So the
  ledger did not know whose the cost was, and left it billable.
- **The ledger did not look again.** It reads a request while the try runs, and changes it later only when something it
  watches changed. A try that ended, or that was posted, was not watched: a try that went well could stay billable until
  a restart, a new task or the like.

## What changed

- **One rule**, `isUnpostedTry` in `src/shared/botFigures.ts`: not posted, and a person's try, a draft's try or a
  practice run (shadow), however it ended and also while it runs. The screens' `isTry` is the same rule without practice
  runs. The Implementer's design says the same of practice runs: not billable until a person posts them, as tries are.
- **The session of a try is kept as soon as the agent names it**, in its first line, for Claude Code and OpenCode
  (`onSession` of the agent's call in `run/driver.ts`; `projectCalls.ts` tells it).
- **The ledger watches the tries** (`triesKey`): a try that got its session, or was posted, is looked at in the next
  pass, within half a minute.

| Kind of run                | Went well         | Failed or stopped | Posted later |
| -------------------------- | ----------------- | ----------------- | ------------ |
| A person's try, or a draft | no                | was yes, now no   | yes          |
| A practice run             | no                | was yes, now no   | yes          |
| A real run                 | yes               | yes               | -            |

A draft cannot be posted. Builds of the Implementer keep their own rule (`isUnbilled`).

## Records already in the ledger

- **Corrected by itself after the update**, when the run is still in `bots.json`, says it was a try or a practice run,
  and has its session. That is a try whose agent answered and whose report was of no use. The changed record goes to the
  cost server again, also one of a month that was invoiced.
- **Stays billable**: a try whose call failed or was stopped, as its session was never kept, one from before
  2026-12-21 that does not say it was a try, and one whose run is no longer kept (200 per bot). No ledger is rewritten:
  for these nobody can say for sure which records they are.

## Known gaps

- What a **real** run asked last, when it fails, is often read after it ended. Its session is not known, so that part
  goes to no bot and is not billed. This is as it was, and left so on purpose: billing it is a choice of its own.
- An agent stopped before it names its session is not known as the try's. Claude Code names it before it asks anything;
  OpenCode at its first step, so what a request cut off before that cost (if OpenCode counts it) stays as it was read.
- Not run with a real agent, nor on Windows.

## Verified

Tests, seen to fail first. `triesNotBilled.test.ts` goes from the agent's call to the stored record through the real
driver, bots' store and ledger, for both agents: a person's try, a draft and a practice run that go well, fail or are
stopped, during the run, after it and after a restart; a try that is posted; a failed real run; an old record.
