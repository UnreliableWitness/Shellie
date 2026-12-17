# Bots 2 of 4: the engine (2026-12-05)

Spec: `docs/superpowers/specs/2026-12-05-bots-design.md`. Plan: `docs/superpowers/plans/2026-12-05-bots-2-engine.md`. The second of four changes. Everything a Triage bot does is here and tested; **no screen switches it on yet**, so in this version no bot runs for anyone (`settings.bots` is empty until the next change adds "Switch on").

## How a run works

A bot is a page in the project's brain, `bots/<id>.md`: a name, a kind, the moment it was added (`since`) and the job in the team's words. What a kind may read and write is in code (`BOT_KINDS`), never in the page.

1. **When** (`scheduler.ts`). Every minute, per project with bots on, `nextStep` checks in this order: on, not switched off by failures, not paused, a brain, a bot, nothing waiting for the colleague's tick, the chosen model (tested, and still in OpenCode's list), room under the day's limit, no back-off, no agent working (unless "whenever Shellie is open"), mains power, no dream running. One run at a time for the whole computer; projects take turns.
2. **Look**, at most every five minutes: new open items since the bot was added that carry none of the bot tags (at most 20, oldest first), without the items this computer failed on in the last hour; then claims older than 30 minutes that nobody finished.
3. **Claim** (`triage.ts`): after a random wait of up to 20 s, add `triaging` behind the item's revision. Azure DevOps lets one computer through; the other gets `'moved'` and leaves without running anything.
4. **Prepare** (`prepare.ts`) `<userData>/bots/<connectionId>/`: `work/item.md`, `work/items.md` (the 200 most recently changed items), `work/brain/` (index and wiki, markdown only), `work/repos/<name>/` (each linked repo at its fetched base branch, as a detached worktree that is kept and cleaned between runs; the colleague's own checkout is never moved), and an empty `out/`.
5. **Run** (`opencodeBot.ts`, `prompt.ts`): OpenCode in `work`, in the locked-down setup dreams use for their check run: read, search and list only, no shell, web or sub-agents, edits only in `out/`, the chosen model pinned. Title `Shellie bot <connectionId>: triage`. Ten minutes at most.
6. **Check** (`report.ts`): the agent's `out/report.json` is never trusted as a whole. A brain page or file that is not in the folder, a path that leaves it (also through a link), a work item that is not in `items.md`, the item itself, a line past five: dropped and counted. A line range that does not fit the file is dropped and the file kept. No valid size or risk, or no summary: the run fails.
7. **Post**: Shellie writes the comment (`src/shared/botComment.ts`), always `**Size L, risk medium.** …` first and `Triage, by Shellie` last. Model text is cut to length, stripped of addresses and escaped, so it cannot make a link, a mention, a picture or a heading; the only links are to work items that passed the check. Then the tags behind the revision as it is after the comment: `triaged`, `size-*`, `risk-*`, without `triaging`. A size or risk a person set stays.
8. **When it goes wrong.** The claim comes off. *The item's fault* (no usable report, a timeout): counted on this computer, skipped for an hour, and on the second failure tagged `triage-failed`, which no computer takes. *The setup's fault* (OpenCode missing or ending badly, sign-in, Azure DevOps): not counted against the item; two in a row hold the project back for an hour, five switch its bots off with the reason kept (`BotStore.setup`). Another model answering than the chosen one switches them off at once.

Things that are easy to get wrong and are pinned by tests:

- **A comment is never posted twice.** Before the run, and again before posting, the item's comments are read; one that is a bot's own (`triageOfComment`) means only the tags are finished, from that comment's first line.
- **A failure after the comment** (the tag write) is not the item's: the next computer that takes it finds the comment and finishes the tags.
- **A tag write that threw may have landed** (a timeout): the item is read, and if the tags are as wanted it counts as done.
- **A person changing the item mid-run** moves the revision: the tags are computed again on what is there then.
- **Sleep and quit** stop the run and take the claim off; a run a crash left "running" has its claim released at the next start, before the first look.
- **Stop** by the person also leaves the item alone for an hour.

Found by the review of the whole branch and fixed with a test each:

- **A claim is taken over only when it is old on the read made just before** (30 minutes), not because a list from minutes ago said so; otherwise two computers that looked in the same five minutes both ran the item.
- **A claim is released only while the item is still on the revision this computer's claim made** (`BotRun.claimRev`), so a computer that wakes up, or starts again after a crash, never takes off the claim of the computer that took the item over. After this computer's own comment the claim always comes off.
- **"Is the comment there already?" is a read that may not fail quietly**: when the comments cannot be read nothing is posted.
- **A stop during the wait before the claim claims nothing.**
- **A setup failure also leaves that item for an hour**, so one item OpenCode always ends badly on does not keep the others from their turn; **a look that fails once is forgotten by the next look that works**.
- Every git call of the run folder has a time limit (5 minutes) and the unattended settings; links committed in a repo are written as plain files (`core.symlinks=false`), so the agent cannot follow one out of the folder; repo folders are told apart whatever their case.
- Model text: an address glued to a digit or underscore, an entity (`&`) and `!123` are made inert too.

`tryItem` runs steps 4-6 on any item and posts nothing (outcome `tried`); `postTry` claims and posts a tried run's stored comment, and refuses plainly when the item was triaged meanwhile.

## Cost

- A bot's sessions carry their own title, so `botLimit` counts bots only (default 500 000 tokens a day per project); dreaming keeps its own limit. Task digests leave bot sessions out (`taskSessions`).
- New ledger level `bot`: a record made in the bots folder is the bot's, on the work item of its run (`botRunsFor`). Like a dream's it is frozen, never billable, never listed as dirty and never sent to the cost server. Without this a bot's usage would have been an unattributed record, and those are sent. `ledger.records` counts `bot` (`docs/telemetry.md`).
- Whether bot cost should be billable is still the owner's open question; this is the spec's default.

## Files

`src/shared/bots.ts`, `src/shared/botComment.ts`; `src/main/bots/`: `pages.ts` (the page and `brain/bots.json`, read from the brain's `HEAD`), `BotStore.ts` (`<userData>/bots.json`: 200 runs a project, item failures, setup failures, last look), `prepare.ts`, `opencodeBot.ts`, `prompt.ts`, `limit.ts`, `report.ts`, `triage.ts`, `scheduler.ts`, `startBots.ts`; brain merge rules for `bots/` and `brain/bots.json`, History kind `bot`; `main.ts` starts the scheduler beside dreams, suspends it on sleep and waits for a running bot on quit (at most 3 s); event `bot:changed`. `src/main/test-helpers/adoItems.ts` is an in-memory Azure DevOps for work items that refuses a stale revision exactly as the real one did (412, `VS403351`).

## Verified

- `src/main/bots/triage.test.ts` (18): a real `AdoClient` and tracker against the stand-in server, the real run folder on temp git repos, the fake OpenCode as a real process. Request order claim, comment, tags; the comment's exact text; every case in the list above; an item whose text says to ignore instructions with a report that repeats an address: nothing of it is in the comment.
- `src/main/bots/twoComputers.test.ts`: two computers with their own stores go for one item at the same moment, 50 rounds with different timing: always one comment, one set of tags, one `posted` and one `lost-claim`. Two schedulers on three items: each triaged once. With the revision check taken out of the stand-in both tests fail (both post), so they do test the claim.
- `scheduler.test.ts` (43), `prepare.test.ts` (9), `report.test.ts` (9), `BotStore.test.ts` (9), `opencodeBot.test.ts` (9), `pages.test.ts`, `botComment.test.ts` (11), ledger and cost server tests for the new level.
- The dev app on a fresh data folder (`SHELLIE_USER_DATA`): it starts with the scheduler wired in, no line about bots in the log, and quits in a second. No window was looked at; there is nothing of bots to see yet.

## Not verified

- **A real OpenCode run.** The prompt has never been answered by a model: whether a model finds the right pages and files, keeps to the shape and rates sensibly is unknown. The fake writes the report it is told to.
- **A real Azure DevOps run of a bot.** The calls were seen against the real project in change 1; the sequence as a whole only against the stand-in.
- **Windows.** The run folder (worktrees about 60 characters under `%APPDATA%`, `core.longpaths` set), the real-path check on a junction, and stopping an OpenCode process are tested on macOS only; CI runs the tests on Windows.
- **A bot in the running app**: needs the next change's screens.
- F5 of change 1 (an account that may not create tags) is still unseen: the first `triaging` write would throw, which counts as a setup failure.

## Known gaps

- A project whose only new item is one OpenCode always ends badly on still goes off after five tries (about five hours), on every computer; the reason is kept. Telling "this item" from "this setup" better needs a real run to learn from.
- A claim write that threw but landed leaves a claim without a run until it is taken over after 30 minutes. The same when a person edits an item during a run that then fails.
- A failed run's usage, read only during the project's next run, is put on that next run's work item.

- Progress lines of a run (`onLine`) are not sent anywhere yet; the run's `read` list stays empty until the screens ask for it.
- A run's cost is the project's bot sessions between its start and end; right while one bot runs at a time.
- One runnable bot per project is run (the first by id); a second Triage bot in the same brain would wait for a tick but never run alongside.
- A thrown look counts as a setup failure, so a brain repo that cannot be read five minutes in a row five times switches bots off with that reason.
- `releaseOwnClaims` only knows runs in this computer's store; a claim left by a wiped data folder is taken over by any computer after 30 minutes.
