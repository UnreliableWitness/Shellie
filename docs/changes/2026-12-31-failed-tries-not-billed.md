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

Whether it is billed, for runs from this version on:

| Kind of run                | Went well         | Failed or stopped | Posted later |
| -------------------------- | ----------------- | ----------------- | ------------ |
| A person's try, or a draft | no                | was yes, now no   | yes          |
| A practice run             | no                | was yes, now no   | yes          |
| A real run                 | yes               | yes               | -            |

A draft cannot be posted. Builds of the Implementer keep their own rule (`isUnbilled`).

## Records already in the ledger

The owner decided on 2026-12-31: what the ledger has of failed and stopped tries from before the update stays as it is.
Customers may have been invoiced from it.

- **How the two are told apart.** A person's try and a practice run made from now on carry `unbilledUntilPosted` in
  `bots.json`. A failed or stopped one without it is from before.
- **What stays.** For such an old run the ledger keeps the `billable` it has. The record does not change, is not sent to
  the cost server again, and reports of past months keep its cost and its hours. A request of it that is read only after
  the update gets what it got before: billable when the run's session was kept. Without a session it is no bot's and not
  billable, unless a run of the project is going or the cut-off run is not closed yet: then it is taken for that run's,
  and is billable.
- **Tries from before 2026-12-21** do not say that they were tries, so the ledger takes a failed or stopped one as a real
  run, billable, as before.
- **What is still put right.** The older rule stays: a try that ended well and any try of a draft are not billable, and a
  posted try is. An old record that did not follow it yet was changed at some later look of the ledger; that now happens
  at the first passes after the update. The owner was told that these may be put right either way. Such a record goes to
  a connected cost server again, however old it is, and the hours of the run move with it in reports with "Billable only"
  on.
- Only `billable` moves, never the tokens, the price, the bot or the work item.

## Known gaps

- What a **real** run asked last, when it fails, is often read after it ended. Its session is not known, so that part
  goes to no bot and is not billed. This is as it was, and left so on purpose: billing it is a choice of its own.
- An agent stopped before it names its session is not known as the try's. Claude Code names it before it asks anything;
  OpenCode at its first step, so what a request cut off before that cost (if OpenCode counts it) stays as it was read.
- The ledger can read a try's first request before the session it named is on disk, as on a slow disk. That request is
  billable until the next look, at most half a minute later, and is then put right by itself. A connected cost server
  can get it as billable in between; it gets the corrected record after that, in place of the first. Only
  when Shellie is killed before the session is on disk does it stay billable.
- A request whose session no run has is taken for the run of the project that is going, or that was cut off and is not
  closed yet, and is billed, also when that run is a try: its session is not that run's. This can happen to the last
  requests of a try that was thrown away before they were read, and of an old run whose session was never kept. Older
  than this change.
- An older Shellie reads a run with the new mark, and drops the mark when it saves. After going back a version and
  forward again, failed tries made meanwhile count as from before; what the ledger has of them then stays. The older one
  itself bills a failed try whose session is known.
- Not run with a real agent, nor on Windows.

## Verified

The tests of the new rule were seen to fail first. Those of the older rule (finished, draft and posted tries from before
the update) and of a field this version does not know passed from the start: they guard what must stay.
`triesNotBilled.test.ts` goes from the agent's call to the stored record through the real driver, bots' store and
ledger, for both agents: a person's try, a draft and a practice run that go well, fail or are stopped, during the run,
after it and after a restart; a try that is posted; a failed real run. For runs from before the update: the record and
its sent mark stay, and the older rule is applied.
