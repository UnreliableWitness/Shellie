# Bots: one run driver for all five bots (2026-12-07)

## Why

The concept review found five hand-written copies of the same run steps (Triage, Brain keeper, bots made of blocks,
the Pull request reviewer, the CI fixer), three lock mechanisms and retry rules that had drifted apart. It advised one
target type and one lock interface before a seventh bot is added. The owner said: do it.

This is a refactor. What a bot reads, writes to Azure DevOps, keeps in `bots.json`, shows and sends over IPC is as
it was, except the small differences listed below, which are now one rule.

## The shape

- `src/main/bots/run/lock.ts`: `Lock<T>` (`jitterMs`, `claim(target, { takeOver, posting })` gives a `Held` or null)
  and `Held` (`record`, `done?`, `release(wrote)`, `failed(count)`). What a lock writes is its own.
- Three locks behind it, unchanged in what they write:
  - `run/itemLock.ts`, `itemLock(d, adoProject, ops)`: the work item tags with this computer's mark, read back, and
    `claimRev`. `writeTags`, `release` and `releaseOwnClaims` moved here from `triage.ts` as they were.
  - `pr/lock.ts`, `prLock(...)`: the pull request statuses (`claimPr`, `donePr` tried twice, `failedPr`, `releasePr`).
  - `fix/lock.ts`, `buildLock(...)`: the build's ref mark (`createRef`; `deleteRef` only while it holds this
    computer's commit).
- `src/main/bots/run/driver.ts`:
  - `BotJob` and `BotResult` (were `TriageJob` and `TriageResult`, which stay as names in `triage.ts`), `RunDeps`
    (store, agent call, usage, clock, ids).
  - `BotPath<T, F, M>`: what one bot is. `find`, `gone`, `due?`, `lock`, `about`, `already?`, `prepare`, `prompt`,
    `isReport?`, `edit?`, `decide`, `record`, `post?`, `tried?`.
  - `runBot(d, path, job)`: a real run. `tryBot`: a try. `postTried`: posting a try.
  - `failure(signal, e, wrote)`: the one rule for what went wrong.
- The order of a run: wait (the lock's jitter), stop check, find, due, claim, new run record, `already`, prepare,
  agent call, wrong-model check, report (file or said), decide, stop check, post, the lock's done, end `posted`,
  forget the target's failures here. A try: find, new run record, prepare, call, report, decide, end `tried`.
- The rule when it goes wrong:
  - stopped (the person, sleep, quit) before anything was written: the claim is given back, outcome `stopped`;
  - this computer's reason (agent, sign-in, Azure DevOps, git, another model) or anything after the bot wrote: the
    claim is given back (`release(wrote)`), outcome `failed`, kind `setup`, nothing counted against the target;
  - the target's own reason (no usable report, commits that cannot be fetched): counted on this computer
    (`itemFailed`, which also leaves it for an hour), then `held.failed(count)`, outcome `failed`, kind `item`.
- The one retry rule: the driver counts a target's failure on this computer and hands the count to the lock. What
  the lock leaves is its own and is as before: a work item gets its failed tag at the second failure here; a pull
  request version gets a `failed` status each time and three leave it alone, on every computer; a build keeps its
  mark, so it is tried once.
- Whether a bot may run at all (switched on, the model tested, room under the limit) stays the scheduler's
  (`nextStep`). The day's ceiling during a run stays in the agent call (`withCeiling` in `startBots.ts`).

## Where each bot lives now

- Triage: `triage.ts`, `triagePath`. Its `already` step finishes the tags from a comment that is already there.
- Brain keeper: `keeper/keeper.ts`, `keeperPath`. Its post is the brain's keeper file, then `brain-checked`.
  "Nothing left to read" is a result from `prepare`, without the agent. `lookClosed` is unchanged.
- Bots made of blocks: `custom/custom.ts`, `customPath(d, adoProject, bot)`, built for the bot as its page has it.
- Pull request reviewer: `pr/pr.ts`, `prPath(d, bot)`. The quiet period is `due`; the version's mark is the lock's
  `done`. `lookPrs`, `newFindings` and `forgivePr` are unchanged.
- CI fixer: `fix/fix.ts`, `fixPath(d, job)`. It has no post: the fix waits for its colleague (`act.ts`, unchanged).
  "Failed again today" and "the branch moved" are results from `prepare`.
- `scheduler.ts` and `startBots.ts` call the same exported functions as before (`triageItem`, `tryPr`, `postCustomTry`
  and so on); only their imports changed.

## How to add a bot now

Write a `BotPath`: a target and how it is found, a lock (one of the three, or a new one behind `Lock`), a folder and a
prompt, a report check in `decide`, and a `post`. Then `runBot`, `tryBot` and `postTried` do the rest. The test "a new
bot is this small" in `run/driver.test.ts` builds a sixth one (a changelog line per release) in about forty lines,
and two computers racing for it post once. The scheduler still needs its look and its routing (`lookFor`, the
`d.pr`/`d.fix` style fields): that part was left as it was.

## The differences found, and the rule chosen

Before is what the bots did; after is what all of them do now. "Seen" says whether a colleague could notice it.

| Difference | Before | After | Seen |
| --- | --- | --- | --- |
| A stop that comes after the bot wrote (a comment, the brain), with a later step failing | Triage, blocks: `stopped`. Keeper, reviewer: `failed` (setup). Fixer: nothing is written. | `failed` (setup), as the keeper and the reviewer. The claim comes off either way. | Hardly: it needs a tag write that fails at the moment of a stop. Such a run now counts as one setup failure. |
| The claim after the bot wrote and a later step failed | Triage, blocks: always off (their comment moved the item). Keeper: off only while the item was still on the claim's revision. | Always off, for every work item bot. | Rarely: a keeper whose done tag failed after the brain had its result, on an item a person changed meanwhile, is now free at once instead of after 30 minutes. It then runs again, as it would have then. |
| A failing write of the new run record (`bots.json`) at the start of a run | Triage, keeper, blocks: thrown out with the claim still on. Reviewer, fixer: the claim given back. | Given back, and the run reported `failed` (setup). | No. |
| A failing write of the new run record at the start of a try | Triage, blocks, reviewer: thrown out of the try. Fixer: ended as a failed try. | Ended as a failed try. | No. |
| A stop while the keeper found nothing left to read | Still marked `brain-checked` and ended `posted`. | Stopped like any run before its post: the claim comes off, the item is looked at again. | Rarely. |
| The target's failures here after a run that ends `posted` | Forgotten, except by the fixer. | Forgotten by every bot. | No: a posted build is never run again. |
| The target's failures here after a posted try | Forgotten by Triage and blocks, not by the reviewer. | Forgotten by every bot that can post a try. | Rarely: a pull request that failed here and whose try a person then posted is no longer left alone for the rest of the hour. |
| Posting a try that fails before anything was written | Triage, blocks: the claim always came off. Reviewer: its status came off. | Work items: off only while the item is still on the claim's revision, as in a run. After the comment went up: always off, as before. Reviewer: as before. | No. |
| The order of giving back and ending a failed run | Fixer: ended the run, then gave back the mark or counted the failure. Others: the other way round. | Count, give back, then end the run, for all. | No. |
| The order of ending a posted run and forgetting its failures | Reviewer: forgot first, then ended. Others: the other way round. | End, then forget, for all. | No. |

No test pinned any of these, and none had to change.

## Kept as they were, on purpose

- The jitter before a claim: up to 20 seconds for a work item (its claim needs the revision to settle a race), 2
  seconds for a pull request or a build (their locks pick one winner by themselves). It is the lock's `jitterMs`.
- Where the retry count lives: per lock (above).
- Triage's look for its own comment before the run: only Triage has that step (`already`).
- The keeper proposes to the brain instead of commenting: its post.
- The reviewer's quiet period: its `due`. A try ignores it, as before.
- A fix is never posted without a person: the fixer has no `post`, and no try of it can be posted.
- When a stop counts as "after a write": Triage and blocks mark it at their comment; the reviewer only once its whole
  post returned, so a reviewer post that broke off halfway can still end `stopped` (the next run adds the missing
  comments, as before).
- Posting a try of a work item claims plainly: an item with a failed tag may still be posted by a person, while a run
  never takes one. A pull request version with three failures is refused, with its own words.
- A try never claims, never posts and its failure carries no kind, as before.

## Left out of the driver, and why

- The looks (`lookClosed`, `lookPrs`, `lookBuilds`, the scheduler's look for Triage and blocks) and the scheduler's
  routing by kind and start. They differ in what they ask Azure DevOps, and `scheduler.test.ts` pins the shape of the
  scheduler's dependencies. A seventh bot still adds a look and a line of routing there.
- `releaseOwnClaims` after a quit or a crash knows only work item claims (`claimRev`). A pull request claim's status
  id and a build's mark were never kept on the run, and giving them back would be a new write.
- `stillOurs` on the lock: no bot asks whether its claim still holds before posting (each looks for its own earlier
  post instead), and adding it would add a read. Not added.
- What the fixer's colleague does with a fix (`act.ts`) and `forgivePr` are steps a person takes, not a run.
- The scheduler's own rules after a run (a setup failure clears the line, leaves the target for an hour and counts
  towards the back-off; another model switches bots off) are unchanged.

## Verified

- `npx vitest run src/main/bots`: every existing test of the five bots, the scheduler, `startBots`, two computers and
  the handlers passes unchanged. New: `run/driver.test.ts` (the order, lost claims, a stop before the claim, between
  the agent and the post and during the agent, a setup failure, another model, the target's own failure counted
  and forgotten after a post, any failure after a write, a failing done mark, a try, posting a try and its failure,
  and the sixth bot).
- `npm run typecheck`, `npm run lint`, and the bots, ledger, shared, services, renderer screens, bot components and
  home tests.

## Not run for real

- Nothing against Azure DevOps or a real agent; no `realRun.test.ts` was run. The three locks are the same code as
  before, but the steps around them moved.
- Most at risk, and worth one real run each before colleagues get this: Triage (the claim, the comment, the tags,
  and a stop during a run giving the claim back), the CI fixer (the mark given back on a stop, kept on the build's own
  failure) and posting a reviewer's try.

## Line counts

- The five bots and the pull request lock, before: 2 700 lines (2 375 without comments and blank lines).
- After, the five bots, the three locks, the lock shape and the driver: 2 582 lines (2 134 without comments and blank
  lines). The driver is 432 lines, most of it the comment that says the order and the rule.
- `run/driver.test.ts` adds about 460 lines of tests.
