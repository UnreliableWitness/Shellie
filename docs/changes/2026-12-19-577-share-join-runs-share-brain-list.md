# Share and join runs read the one brain list

Issue #577, branch `agent/issues/577-share-and-join-runs-re-fetch-brain-list`. Found by the nightly simplify review. Users see no difference; a share or join sends fewer `brain:list` calls.

## What changed

Since #571, each share run (`shareWait.listen`) and each followed join (`joinRun.follow`) had its own `brain:changed` listener that called `brain:list` on every event, with no debounce. A share or join writes many files, so each open run sent one full list per event.

Now `src/renderer/hooks/useBrains.ts` exports `watchBrainList(fn)`, a plain subscription to the window's one brain list that the hooks already share (one `brain:changed` listener, 200 ms debounce, out-of-order answers dropped). `fn` gets each new answer with the number of its call; failed answers are skipped. Both stores use it:

- `shareWait.listen` keeps the same check (the brain is gone, archived, or no longer shared after a share that ended shared). Two things keep the old behaviour now that the list is not asked per event: the list its start asks for is ignored (before, only a `brain:changed` led to a look), and a list asked before the share ended does not count as "no longer shared". For that, a run records `listsBefore`, the number of `brain:list` calls made when it ended (`brainListAsks()`).
- `joinRun.follow` looks at each new list with the same find and `succeed`. The separate first look is gone: subscribing asks for a fresh list.

Not changed: `brain:list` and `brain:changed` in main, the 200 ms debounce, `useBrainState`'s own `brain:list` call, `useBrainChanged` and `useBrainQuery`. No telemetry events changed.

## Tests

`useBrains.test.tsx`: two watchers and a burst of five `brain:changed` events make one more `brain:list`, both get the answer, and after the last one leaves an event asks nothing; a failed answer is not passed on. `ShareTeams.test.tsx`: a share run and a followed join together make one `brain:list` for a burst; a list asked before the share ended does not take away its shared result (checked to fail without `listsBefore`); the tests that emit `brain:changed` now wait out the debounce. `JoinGit.test.tsx` passes unchanged.

## Not verified

Not run in the app, and not run on Windows. The burst test was not run against the old code to watch it fail.
