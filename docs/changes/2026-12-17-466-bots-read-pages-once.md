# Bot pages are read once per brain HEAD

Date: 2026-12-17, branch `agent/issues/466-bot-pages-re-read-with-git-every-minute`. Issue #466, found by the nightly
review of the day's merges.

## What changed

- **One reader** (`readBotPages` in `src/main/bots/pages.ts`): the brain's bot pages, split into the ones that can
  run and the broken ones. The scheduler and the bot screens (`pagesOf` in `botHandlers.ts`) both use it; each had
  its own copy of the split before.
- **Read once per HEAD.** It asks git for the brain's HEAD (`rev-parse`) and gives back the pages it read at that HEAD
  when nothing was committed since. Pages are read as committed, so the HEAD is all that can change them; no hook
  needs to clear it. When HEAD cannot be read it reads afresh, as before.
- **The scheduler reads no pages for a project whose connection is gone**; it used to read them before finding that
  out.

## Why

Every minute the scheduler ran a `git ls-tree` and one `git show` per bot page for each project with bots on, also
when the bots were paused or over the limit; every bot screen view ran them again. Each is a git process on the main
process, which is costly on Windows (#388, #296, #334). Now an idle or paused computer runs one `git rev-parse` per
project per minute.

What a person sees does not change: the status keeps the broken pages while paused, as it did.

## Not in this change

- Pages are still read for the waits that need none (off, paused, limit, battery): the status shows the broken pages
  then, and the read now costs one `rev-parse`.
- The `git log -1` per bot on the bot screens, and the 60 s tick.
- No telemetry events changed.

## Verified

- `pages.test.ts`: two reads at one HEAD run `ls-tree` and `show` once; a new commit reads them again; broken pages
  come back as broken; a HEAD that cannot be read reads afresh each time. Scheduler tests pass with the renamed dep.
- `npm test`, `npm run typecheck`, `npm run lint`.

## Not verified

- The running app, and Windows (CI only).
