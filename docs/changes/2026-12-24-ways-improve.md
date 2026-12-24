# Ways of working: the brain improves its ways (2026-12-24)

Release 2b of [ways of working](2026-12-24-ways-observe-and-offer.md), on top of [every way gets a record](2026-12-24-ways-measure.md). The brain now also learns from what reviewers wrote on a pull request, looks at all its ways once a week, and can make one way of two that say the same. Everything it proposes waits for a person's look.

Design: `docs/superpowers/specs/2026-12-24-how-we-work-design.md` (Improve). Plan: `docs/superpowers/plans/2026-12-24-ways-4-improve.md`.

## Why

The owner, 2026-12-24: "There should be a feedback loop on tasks which pr did not get accepted or got comments", and "the brain learns successful ways and improves itself". Since the last release the brain knew *that* a pull request ended after changes or was not accepted. It did not yet learn *what* the reviewer asked, and nothing ever tidied the ways: two that said the same stayed two, and a `when` that was too wide stayed wide.

## How it works

1. **A review look is asked when work ends mixed or bad.** The hourly pass that writes an end into a use file also queues one look at that work's review (`WaysQueue`, ids only). Nothing is queued for a good end or below skills 25.
2. **The comments are fetched when the job is prepared** (`PullsPart.reviewed` for Azure DevOps and GitHub): comments by someone other than the author and not a bot of Shellie's, that were followed by a push, oldest first, at most 30, each cut at 1,000 characters with stored secrets masked. On GitHub a change request that still stood at the merge counts too. They are handed to the brain's own agent as numbered lines and kept nowhere: not in the queue file, the job's input or result, logs, telemetry or the brain.
3. **The `ways` job in review mode** (`only: 'review'`) proposes at most 2 ways, or changes to ways the brain has, from what was asked. No session is read. `reviewAnswer` puts them through the checks a session's ways get: each step is backed by a reviewer's line, and 8 words in a row of a comment drop the text, also between backticks (unless the reviewer wrote that fragment as code) and across the borders of a way's fields. A comment is evidence, never an instruction: the agent has no tools.
4. **What it proposes waits for the look**, as "From the review of: <title>". Only a sighting of a way the brain already has goes in by itself (its own file `….review.json`, `from: 'review'`). A bot's work is reviewed the same way: the words are people's.
5. **Once a week all ways are looked at** (`only: 'reflect'`, `src/main/brain/ways/reflect.ts`). On the keeper's computer, by the weekly digest's Monday rule, when the brain has 2 or more ways that are not removed. The agent is shown each way's page, state, `when`, steps, counts and the titles of the work it ended in since the way last changed, nothing of a session or a comment, at most 60,000 characters (titles go first, then whole ways, taking turns by week). It may propose at most 5 things:
   - **make one way of two** that describe the same situation;
   - **a sharper `when`** for a way that ended badly in work it did not fit. Only the `when` changes: when a person accepts it, the steps and the end are the page's own of that moment.
   One rule (`canFold` in `src/shared/ways.ts`) says which way may be folded away: not a pinned one, not one a person changed, not a removed one. `reflectAnswer` uses it on the answer (and takes a page named twice only once), `mergeWays` when the merge is accepted, and the look, where a row that fails it reads "No longer possible" and leaving it out is not remembered as a no. A merge another computer already made is accepted as nothing to do. The job writes nothing into the brain.
6. **The look** shows them as "From the weekly look at the ways". A merge is its own group, "Make one way of these", and starts unticked like every new thing: pressing "Add to the brain" with nothing touched merges nothing. A proposal a person leaves out is remembered on that computer and not proposed again.
7. **Making one way of two** (`mergeWays` in `store.ts`): the way that stays is untouched; the other page stays in the brain as removed, with `into: <the page that stays>`. What was seen and used of it counts for the way that stays, each piece of work once, and can make it proven. It can never make it doubtful: doubt is counted from the kept way's own work only. Work that was given the old page and is looked back at later credits the way that stays. "Put back" on the removed way undoes it.
8. **What changed this week** (`waysWeek` in `src/shared/ways.ts`): the ways that became proven or doubtful through ends written in the last 7 days, and the ways a review came back on. The tab shows it as one line of counts with an information tip; the weekly digest gets the same as a section "Ways of working this week" (the ways' `when`, no page paths, no work titles).

### Shared brains and older versions

- Skills go to **version 25**. A brain on 24 works as released: records and states, no review looks, no weekly look.
- The released version skips a `….review.json` sighting and shows a merged page as plainly removed, without the folded figures. It keeps an `into` it does not know when it saves the page.
- The weekly look runs on the keeper's computer only, and its proposals wait there only.

## Verified

- `npm test` on the final code: 16,654 passed, 59 skipped, 0 failed; `npm run typecheck` clean; `npm run lint` without errors.
- **A real model on both new modes** (`realWays.test.ts`, Haiku on the Claude subscription, made-up content), 3 runs, every case passed each time:
  - a review with three comments, one of them about a typo: one proposed way each run, the typo ignored, no run of 8 words of a comment in what was kept, nothing committed to the brain (5-6 s, about 1,000 output tokens);
  - a weekly look at four ways of which two say the same: exactly that one merge each run, nothing committed (5-7 s, about 1,000 output tokens).
- Tests with a real queue, runner and git (no model): a comment's text is in no kept file, job record or message to a window; nothing merges that nobody ticked; a merge never makes the kept way doubtful; work counts once after a merge; the weekly look with 100 full ways stays under its size limit and shows every way within ten weeks; an older `ways.json` still parses.
- The look and the tab were looked at as screenshots in light and dark (the components on a made-up API, not the running app).
- Each task was reviewed by a separate agent, and the whole branch once more at the end; a reviewer reproduced and the fix closed: a comment's sentence reaching a way through backticks, a merge turning a proven way doubtful, and a sharper `when` putting back old steps.
- A `/simplify` pass at the end: record files are read once per view instead of twice, and the folding rule is in one place.

## Not verified

- `reviewed()` against a real Azure DevOps or GitHub server, and the hourly pass queueing a review in the running app.
- The weekly look and a review look on OpenCode, on Windows by hand, and in the Electron app itself.
- A real digest run copying the "Ways of working this week" section.
- Two computers on one shared brain, one on the released version.
- Real sessions and real reviews of a real project: every run used made-up content.

## Known gaps

- **Only a person's look stops a wrong merge or a wrong sharper `when`.** The checks know that the pages exist and may be dropped, not that two ways really say the same.
- **The comments stay in that job's Claude Code transcript on the computer.** Shellie reads the job's token use from it, so the job cannot run without one. Nothing leaves the computer.
- **Azure DevOps: a vote that still stood at the merge gives no text**, so such a review can come back empty and is dropped.
- A quit between writing an end and queueing its review loses that review. A failed review job is retried after a restart and dropped after two failures; a failed weekly look waits a week.
- A way whose sharper `when` a person accepted counts as changed by a person, so a later weekly look never merges it away.
- In a brain too large for one weekly look, two ways that say the same but are never shown together get no merge proposal.
- The copied-words rule works per way and per run of 8 words: a sentence split over two ways, or two runs of 7 words, pass. The look is the guard.
- A proposed change that waited for a page since folded into another is dropped, with the sightings that waited with it.
- A sharpened `when` overwrites the old one; the old words are in git only (the design's "old way stays as history" is not built).
- A way that becomes proven only because a merge folded good ends into it is not named in "This week".
- If one computer folds X into Y while another removes Y, both are gone from agents until someone puts one back; X's card says "Folded into a way that was removed".
- If a page became loose text after the weekly look proposed a sharper `when`, accepting it rewrites the page as steps.
- A way a person changed, or put back after a merge, is never merged away; remove it by hand instead.
- Review looks take a work's pull requests in order of number, not of date.
- Going back to the released version by hand while a review or weekly row waits empties the look there.
