# A shared brain no longer says what work cost

Date: 2026-12-30. Asked by the owner, after the privacy page of the website was checked against the code.

## Why

Since skills 26 the record of a piece of work in the brain (`sources/way-uses/`) held what it cost, in tokens and euros. A
brain can be shared, also with a customer in their own Azure DevOps. Cost left the work items in October for that reason.

## What changed

- **What work cost stays on the computer that did it**: `shellie-way-costs.json` in the brain's `.git` folder. No commit,
  push or Teams bundle takes that along (`src/main/brain/ways/costs.ts`).
- **Records that have it are cleaned**, those of colleagues too, in one commit per brain: after the hourly look at how work
  ended, the first a few minutes after launch. The figures are kept on this computer first; when that fails the records
  stay as they are until the next look.
- **A way is still called costly.** In a shared brain that now rests on the work done on this computer, plus what was cleaned
  here. The tip beside the figures says so.
- The size, the days, the rounds and the title of the work stay in the record.
- README and `docs/telemetry.md` name the right place of the usage data switch: Settings › User › About.

## Known gaps

- **The brain's git history still has the old figures.** Taking them out means rewriting the history of every copy.
- A colleague on an older Shellie writes the cost again; a newer one cleans it within the hour.
- An archived brain, or one whose skills are of another version, is not cleaned until it is in use again.
- Two colleagues can see a different state for the same way, as each compares other work.
- A brain without a `.git` folder of its own keeps no cost at all.
- A brain that is cloned anew starts without the figures.
- The test on past work (`bots/implement/past`) copies the records without the cost, so no way is costly there.

## Verified

Tests with real git: no file and no commit has the cost, a clone does not have it, old records are cleaned once and still
count, a failed write leaves them, a damaged file starts again. The app itself was not run, and nothing was tried on a real
shared brain or by hand on Windows.
