# A transcript listing is shared for 100 ms after it starts, also once finished

Issue #727, branch `agent/issues/727-flaky-two-transcript-readers-sometimes-l`.

The budget and the ledger each follow every Claude Code transcript, and start their passes in the same moment, so they
were meant to share one listing of the files. A second pass only joined a listing that was still running: it was dropped
the moment it finished. Each pass checks its folder first, so when the listing was quick the second pass came too late and
listed everything again. The test 'two readers that start together ask for each file once' failed now and then (1 retry
in 23 CI runs) for that reason.

## How it works

`listTranscripts` in `src/main/budget/claudeTranscripts.ts` keeps a listing for `JOIN_MS` (100 ms) after it starts,
running or finished, and a pass that starts in that window gets it. A pass then sees the file sizes of that listing; what
was written since is read by the next pass. A listing that fails is not shared.

The tests move `performance.now` past the window before a pass that has to see new lines, and a new test has a second
reader start after the first one's listing finished: it lists once.

## Verified

`npx vitest run src/main/budget/claudeTranscripts.test.ts --repeats 200`, no failures; `npm test`, `npm run typecheck`,
`npm run lint`.

## Known gaps

- Not run in the app, and not on Windows.
- A pass within 100 ms of an earlier listing misses lines written in between until the next pass; the budget and the ledger
  pass much less often than that.
