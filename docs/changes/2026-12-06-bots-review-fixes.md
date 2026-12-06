# Bots: the fix round after the two reviews (2026-12-06)

## Why

A concept and code review and a UX review of the bots (Triage, Brain keeper, bots made of blocks, the Pull request
reviewer and the CI fixer) left two fix lists. This round does the items the owner put in it. What the lists left for
the owner (T7, T10 to T12, the conceptual points, U1, U4, U13 and the setup sentence about cost) is untouched.

## What changed

### How bots run

- **T1. One bot's look that fails no longer stops the others.** Each bot's look runs on its own (`lookFor` in
  `scheduler.ts`). A failure is kept per bot and shown on its card ("Cannot look for work: …") and its page; the other
  bots carry on and nothing is counted against the project. Only when every bot's look fails (no network) is it the
  project's failure, as before. The reason comes to the screens as `BotCard.lookFailed`.
- **T6. A run that throws before it starts is no longer tried every five minutes.** A claim, a pull request lock or a
  build mark the server refuses threw out of the run, and the next look forgave it. The scheduler now catches what a
  run throws: a setup failure on that item, the item left for an hour, and only a run that posts takes the failure
  back. One catch in the scheduler covers all five engines, so the engines did not change.
- **T4. A fix run gives the build's mark back when this computer could not run it.** On a stop, sleep, quit, the
  limit, a fetch that failed or a missing agent, `fixItem` deletes `refs/shellie/bots/<bot>/build-<id>` again. The
  delete (`AdoClient.deleteRef`) is a ref update from the commit this computer wrote to zeros, so Azure DevOps refuses
  it when the ref holds something else. A failure that is the build's own (no report, only the pipeline touched, too
  large) keeps the mark: a build is still tried once for its own reasons. The ci-fixer note's "the mark is never taken
  back" is no longer true for this computer's own failures.
- **T5. Bots take turns in the line.** The queue takes one item of each bot in turn (`interleave`), and the bot that
  goes first moves on by one with every look, so with more bots than runs between two looks none waits for ever.
- **T8.** A fix run's cost no longer carries the build's key as a work item in the ledger.
- **T9.** A build's failed run shows no "Try again" (it only cleared this computer's skip; the mark stayed). The run's
  page offers "Try it on a failed build" instead.

### What a tick accepts

- **T3. A tick accepts the bots as the page showed them.** `bot:switchOn` now takes `{ botId: seen }` and `bot:accept`
  takes `seen` instead of `true`, where `seen` is `botSeen(bot)` (the grant and the since) as the screen had it. Only a
  bot that still matches is accepted. Switching on with a bot that changed between reading and ticking switches on and
  leaves that bot waiting for its own tick; a single tick for a changed bot is refused with "The bot changed since you
  read it. Read it again and tick."
- **T2. A since moved earlier waits for a tick.** The design: the grant strings stay as they are, and
  `BotsSettings.acceptedSince` keeps, per bot, the `since` the colleague accepted. A bot whose page now has an earlier
  since than that waits for a tick (`waitingForTick`); a later since does not. A bot accepted before this was kept has
  no recorded since: the scheduler records its current since at the next look (`unrecordedSince`, `noteSince`), once
  and without a tick. So nobody ticks again on update, and from then on nobody's computer works through an older
  backlog unseen. The tick card now says a bot may also "reach back to older work".

### The screens

- **U2.** In the runs table only the title is cut; the mark, the bot and the number stay, and the full title is the
  tooltip.
- **U3.** The CI fixer's try says "The fix it made" and "Nothing reaches Azure DevOps until you push the fix or open a
  pull request". A run's first line has one verb per kind: Triaged, Checked (keeper and custom), Reviewed, Read the
  build. Crew cards use the bot page's noun (`weekDone`: "3 pull requests read", "3 failed builds read", "5 items
  triaged"). The tick no longer says the rail is "to the right". The Bots page without a brain no longer says the bots
  are kept in it.
- **U9.** A run's header starts with the bot's face and name. A failed run hides the empty side panel, offers "Try
  again" (a build: "Try it on a failed build"), says "The bot finished without a result" and hides a bare `{}` in the
  log.
- **U8.** "On here" on the bot page too, "Discard" for "Throw away", "Anna's computer" everywhere, "Waiting for you" on
  the keeper's page, the try page's back link names the bot. A build is named by its pipeline and number
  (`CI 20261206.3`, read from its title by `itemName`), never by Azure DevOps' internal id; before its title the run
  shows only the word "Build".
- **U5.** While a bot waits for the tick, the header has no "Switch off here" and Try is a plain button. The tick heads
  the job's column, so the rail starts at the top of its own.
- **U6.** The bot pages' commands wrap to a second row in a narrow window (CSS only, no new menu).
- **U7.** "Starts when" says "A new work item in … this bot has not read yet" (and the closed and keeper forms). "May
  write" says "A tag so it never reads the same item twice", with the tag's name small and muted beside it, since a
  team may look for it in Azure DevOps. "Tags added" and a try's tags show only the tags the bot chose. The fixer's and
  the reviewer's marks are said in words too.
- **U10.** A fix's diff shows each file's name and its hunks, not `diff --git`, `index`, `---` and `+++`. One sentence
  everywhere a fix waits: "Shellie did not build or test this fix; the next build will. It stays on this computer until
  you push it." (or "until you open a pull request"). The commit message and the pull request description say the same.
- **U11.** While a draft is there the header's Try goes (the draft has its own). Ask rows say "Changed" or "Not
  changed".
- **U12.** Make a bot: the button says "Draft it", and three example asks fill the empty box. The line under the intro
  now names all three starts (it said a bot starts only on a work item).
- **U14.** Focus rings on cards, chips, run links and a try's picks. A failed run's mark is a diamond, one that posted
  nothing a hollow ring. On the try page Run is a plain button once a result is there, and a new result is scrolled
  into view when it is below the window.

## What a colleague notices after updating

- No tick is asked again for bots whose since did not change. A bot whose since a colleague moved earlier waits for a
  tick.
- A CI fixer whose token cannot read builds now only marks itself ("Cannot look for work: …"); the other bots keep
  running instead of the project backing off and switching off.
- Builds that were marked by a stopped or failed setup before this update stay marked: only marks taken from now on
  are given back.

## Verified

- Tests first for each technical finding, seen failing before the fix: `scheduler.test.ts` (one bot's look failing,
  every look failing, a run that throws, the turns in the line and the moving first place, the since recorded once
  and one moved earlier), `fix.test.ts` (the mark given back on a stop and a setup failure, kept on the build's own
  failure), `AdoClient.bots.test.ts` (the conditional delete against the fake server), `botHandlers.test.ts` (the
  card's look failure, a tick for the bots as shown, the since kept and moved earlier), `bots.test.ts`
  (`waitingForTick` with a since), `startBots.test.ts` (no work item for a fix run's cost).
- Renderer tests in `BotScreens.test.tsx` and `botWords.test.ts` pin the wording, the absent buttons, the classes of
  the runs table and the diff, the tick's seen grants and the examples.
- Looked at in Chrome with the renderer and fake data, dark and light, 1440 and 1000 wide: the Bots page with a fix
  and runs, a bot waiting for the tick, the CI fixer's try with a result, a failed run, Make a bot.
- Not run against Azure DevOps or a real agent, and not on Windows.

## Left

- The runs table's column still says "Work item" for pull requests and builds, and a build's pick says "not checked"
  (both known gaps of the earlier notes).
- A failed run's page leaves its right column empty rather than widening the main one.
- Marks left by failed setups before this update are not cleaned up.
- The status shapes and focus rings are CSS: seen in the shots, not pinned by a test.
