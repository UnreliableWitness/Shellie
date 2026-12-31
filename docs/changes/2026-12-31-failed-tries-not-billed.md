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
  pass, within half a minute. The start of a try is not: it has no session yet, so nothing stored can change.

| Kind of run                | Went well         | Failed or stopped | Posted later |
| -------------------------- | ----------------- | ----------------- | ------------ |
| A person's try, or a draft | no                | was yes, now no   | yes          |
| A practice run             | no                | was yes, now no   | yes          |
| A real run                 | yes               | yes               | -            |

A draft cannot be posted. Builds of the Implementer keep their own rule (`isUnbilled`).

## Records already in the ledger

No ledger is rewritten, but the ledger works out `billable` again for every record it has, at the first passes after a
start. So some old records change by themselves once this version runs.

**From billable to not billable**

- A bot's record whose run failed or was stopped, when all of this holds:
  - the run is still in `bots.json` (the newest 200 per bot);
  - it says it was a practice run (`shadow`, kept since 2026-12-07, v1.171.0) or a person's try (`try`, kept since
    2026-12-21, v1.210.0);
  - it has a session, so a call of the agent returned: the report was unusable, another model answered, the run was
    stopped after the answer, or a second call failed (then only the first call's records change).
- A finished try, or a try of a draft whose session is known, that still stands as billable. The rule had these right
  before; the ledger just did not look again until something else changed.

**From not billable to billable**

- A try that was posted and still stands as not billable, for the same reason.

**What follows from it**

- The hours of a bot's run count where its record counts. Reports with "Billable only" on, also of past months, lose
  the hours of such a try with its cost, or gain those of a posted one.
- A changed record goes to the cost server again when one is connected, however old it is: also one of a month that was
  invoiced. There is no limit on age.

**What does not change**

- A try whose first call failed or was stopped: its session was never kept. It stays billable.
- A failed or stopped try of a person from before v1.210.0, which does not say it was a try, and any run that is no
  longer kept.
- Real runs, asks, builds of the Implementer, and what a person's own sessions cost.
- The tokens, the price, the bot and the work item of a record: only `billable` moves.

## Known gaps

- What a **real** run asked last, when it fails, is often read after it ended. Its session is not known, so that part
  goes to no bot and is not billed. This is as it was, and left so on purpose: billing it is a choice of its own.
- An agent stopped before it names its session is not known as the try's. Claude Code names it before it asks anything;
  OpenCode at its first step, so what a request cut off before that cost (if OpenCode counts it) stays as it was read.
- A try that is thrown away before its last requests are read is no longer known. When another run of the project is
  going by then, those requests are taken for that run's, and are billed if it is a real one. Older than this change.
- Not run with a real agent, nor on Windows.

## Verified

Tests, seen to fail first. `triesNotBilled.test.ts` goes from the agent's call to the stored record through the real
driver, bots' store and ledger, for both agents: a person's try, a draft and a practice run that go well, fail or are
stopped, during the run, after it and after a restart; a try that is posted; a failed real run; an old record.
