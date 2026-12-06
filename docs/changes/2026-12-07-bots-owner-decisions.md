# Bots: the owner's six decisions after the two reviews (2026-12-07)

## Why

The concept and code review and the UX review of the bots left items for the owner (see
`2026-12-06-bots-review-fixes.md`, "What the lists left for the owner"). The owner decided six of them. This round
builds them. The earlier bots notes are left as they were; where they say otherwise, this note wins.

## 1. "Waiting for you" as one row per thing

The owner: "1 ok".

- Each thing that waits is one row: the bot's creature, one line ("CI fixer · CI 20261206.3 failed at Run tests · a
  fix is ready", "Brain keeper · a change to Orders", "Brain keeper · a question about #412"), and either its one-click
  step or Show.
- A state line (a bot that waits for its tick, a model to test, a switch-off) keeps its button ("Read its job", "Test
  the model"). A fix, a proposal or a question has only Show: it opens the card in place, Hide closes it, one at a
  time. When only one thing waits it is open. Show has `aria-expanded`.
- A fix is never pushed from a closed row: the push and "Open a pull request" are in the open card only. A proposal is
  not accepted from its row either: accepting changes the brain for everyone, so a person reads it first.
- An open card does not repeat the bot's face and title the row already shows (`inRow` on `FixCard`, `ProposalCard`,
  `QuestionCard`); the links, the reason, the change and the buttons are as they were. The bot pages still show the
  full cards.
- The header counts everything: "5 things wait for you" (`WaitingList.tsx`, `waitingCount`).
- The strip at the top no longer repeats the first waiting line (`stripLine` in `botWords.ts`): it says how the bots
  are doing as if nothing waited, and is gone when that would say nothing (bots switched off, every bot waiting for a
  tick, no tested model).

## 2. Euros

The owner: "2 euros also".

- "Today, on this computer" says "41 200 of 500 000 tokens · €0.15", and the crew cards' week lines end with the
  week's euros ("31k tokens · €0.12"), the keeper's card too. Today's euros come from the same usage as the limit
  (`d.usage(project).eur`); it is null when a model that was used has no price, and then only the tokens show. A week
  sums the runs' known euros, as the bot's page does.
- The setup hides the euro row of the limit until a model is chosen (`LimitStep`, so the dreams setup too: "Not
  available: Shellie has no price for the model" said nothing before a model).
- Once the model is tested, the setup says "Runs with this model cost about €0.03 on this computer so far (6 runs)",
  the average of the priced runs with that model on this computer, all projects, only with three or more
  (`modelCost`, `BotsView.modelCost`). The test's own cost is not said: the test call returns no usage, and its ledger
  record comes up to 30 seconds later without a run to tie it to. With fewer than three runs nothing about a number is
  said.

## 3. Empty states

The owner: "3 agree".

- With no brain, no bot yet, or bots not switched on here with nothing running and no runs here, the page has no
  tiles, no strip and no runs table. It says "Bots read new work items, pull requests or failed builds and leave a
  comment or a fix, on your computer, in your name." and the way on: New brain, or Let this computer run them (with
  where the bots run instead). With a brain and no bot, the crew's ready-made offers and Make a bot are the way on.
- The crew shows a bot that is not on here and did nothing without "Nothing on this computer this week". With no bot,
  the crew line has no "0 bots", and the offers show (before they showed only beside a bot, which left an empty crew).
- The runs table's column says "What it read" for every kind. A failed build in a try's list says "api · not read"
  (and "read on …" once read). Make a bot's try names what the draft starts on ("Try it on a pull request", "Try it on
  a failed build"), as the bot page does (`tryLabel`).

## 4. Bot cost is billable

The owner: "4 billable".

- `LedgerService.billableOf`: a bot record is billable. Brain and dream records stay not billable.
- The ledger keeps `level: 'bot'`. Only when sending, `serverRecord` (`src/main/ledger/serverRecord.ts`) says it in the
  server's words, since the cost server knows task, repo and none: a run on a work item is `level: 'task'` with
  `taskId: 'bot:<bot>:<work item>'`, the organization, project, work item and title, `workItemType: null`, `repo: ''`;
  a run on a pull request or a build is `level: 'repo'` with the organization and project and `repo: ''` (the
  project's overhead). A bot record whose connection is gone (organization '') or whose run was not known (`bot` '')
  is not sent. `LedgerStore.isLocalOnly` and `CostSender.work` both use it, so the dirty count does not count what is
  never sent. `markSent` gets the record as the ledger holds it, so the sent hash is the ledger's, as before.
- Opt-in stays: nothing is sent without a connected cost server.
- Every place that treated bot cost apart, and what it does now:
  - `LedgerService.billableOf`: billable (above).
  - `LedgerService` sweep and `attribute.raises`/`merge`: unchanged. A bot record's attribution stays frozen.
  - `LedgerStore.isLocalOnly`, `CostSender.work`: sent, through `serverRecord`.
  - `report.ts` (the cost report and its CSVs): a bot's run on a work item counts on that work item, as a row "Bot:
    Triage" beside the tasks; it does not add to the task count. A run with no work item or no connection is "not
    linked to a task", as before. The billable total now includes bot runs. The requests CSV fills in the work item
    for a bot run.
  - `homeStats.ts` (Home's "AI cost" tile and its per-project split): a bot run's billable cost counts, on its
    project's connection, without adding a task. `ledgerEurByTask` (task chips) is per task and leaves bot runs out.
  - The week page (`aiByTask` in `handlers.ts`): unchanged. It is a row per task, and a bot run is no task.
  - Budgets (`BudgetService`): unchanged. They read every transcript and OpenCode message whatever the attribution,
    so bot runs always counted against the Claude or Copilot budget.
  - `LedgerService.report` telemetry (`ledger.records`): unchanged, still counts the `bot` level.
- Bot records already in a ledger were kept with `billable: false`. The first pass after the update sweeps every
  stored record that has its input line and recomputes `billable` (the existing sweep, `repriceRates` on the first
  pass), so they become billable then and are sent. A record without an input line (a torn inputs file) keeps what
  it had. No migration was written.
- The setup's step 4 now says: "What a run costs is kept with the work item it was for, and counts as that work item's
  AI cost. If you connected a cost server, it is sent there like your own." The comment on the `bot` level in
  `src/shared/ledger.ts` says the same.

## 5. Only the changed bot waits

The owner: "5 only the changed bot".

- `nextStep` leaves out a bot that waits for a tick (new, may write more, or its since moved earlier). Every other
  accepted bot runs. Only when no bot is ticked is the project's wait `needs-tick`, so the first switch-on still needs
  ticking before anything runs, and a bot nobody ticked is never looked for nor run.
- The page names the bot that waits ("Pull request reviewer waits for your tick.") and says "The other bots keep
  running." while some are on; their cards stay "On here". The tick card on the bot's page says it too.

## 6. The pull request reviewer does not over-comment

The owner: "pr reviewer, put a delayed backoff or similar to prevent over commenting everybody hates that".

- A quiet period with backoff (`PR_LIMITS.quietMs`, `prQuietMs`, `isQuiet`): a version is read only once it has been
  the newest for 10 minutes before the first review, 30 minutes before the second, 2 hours before the third and later.
  A version's age is its creation time from `pullRequestVersions`. The reviews done are the earlier versions with the
  bot's `checked` mark (`reviewedVersions` in `pr/lock.ts`), so every computer counts the same. A run that finds a
  newer, not yet quiet version than its look saw starts nothing.
- A later review gets `since.diff` (from the last reviewed version's head to the new head) beside `change.diff`, and
  the prompt says which version it read and asks for only what is new, a summary that starts "Since version N:" in one
  or two sentences, or `{ "nothing": true }`. When the earlier head is not on this computer after the fetch (a force
  push), it gets the whole change and the same rules.
- A finding is left out when a thread with its text is on that file, or one of this bot's comments sits on the same
  file and line, or on the same file with the same words once spaces and case are set aside (`newFindings`; the
  thread's line now comes from `prThreadTexts`). A later review posts three comments at most (ten at the first). With
  nothing new it posts nothing, no summary either, and only puts the `checked` mark on the version. The run notes what
  was left out.
- Thread statuses are as they were: the summary a closed thread, comments on lines active, nothing resolved by the bot.
- "Try it on a pull request" ignores the quiet period and shows what a real run would post under these rules.
- The bot's page ("Starts when", "May write", "Cannot"), `mayWords` and the ask's menu (`ask/prompt.ts`) say it in a
  line each.

## What a colleague notices after updating

- "Waiting for you" is a short list of rows; a fix's change shows after Show.
- Euros beside tokens on the Bots page.
- A bots page with nothing on it yet is one sentence and one button.
- A bot added or widened by a colleague no longer stops the other bots on their computer.
- The Pull request reviewer comments later and less: not before a pull request has been quiet, and on a new push only
  what is new, or nothing.
- With a cost server connected, bot runs' cost starts going to it (also the runs kept before the update), and the cost
  report and Home's AI cost include it.

## Verified

- Tests first where I could: `serverRecord.test.ts`; `LedgerStore.test.ts`, `LedgerService.test.ts` (billable, sent,
  an old record recomputed at the first pass), `CostSender.test.ts` (sent in the server's words, marked as held),
  `report.test.ts`, `homeStats.test.ts`; `scheduler.test.ts` (only the waiting bot waits, none ticked runs nothing, a
  keeper nobody ticked is never looked for); `pr.test.ts` (not read before the quiet period, the growing wait, nothing
  new posts nothing and marks, the cap of three and "Since version 1", the near-duplicate rule, the whole change when
  the earlier head is gone, two computers still agree, a try shows the follow-up); `AdoClient.bots.test.ts` (a
  thread's line); `botHandlers.test.ts` (`modelCost`, today's euros); `botWords.test.ts` and `BotScreens.test.tsx`
  (rows, Show and Hide, one open, no push from a closed row, the count, the strip, the empty states, euros, the setup's
  average, the try's label, a build's pick, the reviewer's page).
- Looked at in Chrome with the renderer and fake data, dark and light, 1440 and 1000 wide: five things waiting, one
  open, the crew with euros, no brain, bots off here, the setup after a model test, the Pull request reviewer's page.

## Not run for real

- Nothing against Azure DevOps, a real agent or a real cost server. Whether the company's cost server takes a bot
  run as `task` with a `bot:` task id is not checked; the server is a separate project.
- The quiet period, `since.diff` and the follow-up prompt were not seen with a real model: whether a model keeps to
  "Since version N" and to `{ "nothing": true }` is not known. Not on Windows.

## Known gaps

- A bot record whose run was not known when it was first priced (`bot` '') keeps that attribution (bot level is
  frozen), so it is never sent.
- A first review that posted nothing still counts as a review: the next one waits 30 minutes and says "Since version
  N".
- The test call's own cost is not shown in the setup.
- A proposal row offers no Accept: it opens first.
- Home's AI cost tile now includes bot runs; its tooltip does not say which part is bots.

## From the review of the branch (this overrides what is said above where the two differ)

- **Bot cost is not sent to the cost server yet.** The two shapes a bot record is sent in were never shown to the
  real server. A server that refuses them would leave every connected colleague with a standing error and a retry
  of every bot record on each pass. So `serverRecord` holds every bot record back behind one switch,
  `botCostSending` in `src/main/ledger/serverRecord.ts`, which is **off**. Bot cost is billable in Shellie itself
  (the cost report, Home). **To do, by the owner:** check that the cost server takes a `task` record with
  `taskId: 'bot:<bot>:<work item>'`, `repo: ''` and `workItemType: null`, and a `repo` record with `repo: ''`; then
  set the switch on. The records kept until then are sent at the next pass, also runs from before this update.
  The setup's sentence says only what is true now: the cost counts as the work item's AI cost in Shellie's report.
- An ask about a bot and a model test (a bot record with no run) are not billable: they are the team's own, and
  never a work item's.
- A request made in a project's `ask` folder is never taken for the run that happens to be going: it could have put
  an ask's cost on another bot's work item.
- The thing that opened by itself in "Waiting for you" stays open when a second thing arrives, so what a person
  was typing is kept. When the thing a person opened is gone, the list is as if nothing was chosen.

Left, for the owner:

- A try of a bot, also of a draft that is still being made, is billable like a run. Whether a customer should pay
  for a colleague trying a bot is the owner's call.
- A follow-up finding is dropped when an earlier comment of the bot sits on the same file and line number, even
  after the code moved. It errs toward saying less.
- While colleagues are still on an older Shellie, their reviewer reads every push as before.
