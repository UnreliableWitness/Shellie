# Bots: controls for the team (2026-12-07)

## Why

The concept review named things a team needs before it lets bots loose on real work: one ceiling on cost over all
projects, a brake any colleague can pull for everyone, a view of what the bots did on every computer, a way to watch
a new bot before it posts, and a CI fixer that only acts on the team's own pull requests. The owner said: "yes do
it". Built on the run driver (`2026-12-07-bots-run-driver.md`).

## 1. One daily limit for all projects on this computer

What the owner agreed to: one daily token limit per computer over all projects, on top of each project's own,
1 000 000 tokens by default, changeable next to the project's limit. When it is reached every bot on the computer
stops for the day, in every project.

What changed and how it works:

- `BotsAll.computerLimit` in this computer's settings (`settings.json`, beside `projects`): a setting of the computer,
  not of a project. Left out, it is `COMPUTER_LIMIT_DEFAULT` (1 000 000), read through `computerLimitOf`. Only
  `bot:computerLimit` writes it (a whole number above zero).
- `botLimit` adds up today's bot tokens of every project this computer keeps bot settings for (`computerUsage`),
  with what Claude Code runs reported themselves, and says whether there is room (`computerHasRoom`).
- The one check: the scheduler's `nextStep` waits with `computer-limit` before the project's own `limit`, so no bot
  of any of the five kinds starts. While a run goes, `withCeiling` holds it to whichever room is smaller, the
  project's or the computer's, and says which one stopped it ("Stopped at this computer's daily limit for all
  projects: … tokens were left for this run").
- A try by a person: today a try is held to the project's limit like a run (the setup says "A try counts too"). It
  is held to the computer's limit the same way, so a try at the limit does not start ("This computer's daily limit
  for all projects is used up"). An ask about a bot stays outside both, as before.
- The Bots page: the strip says "This computer reached its daily limit for all projects. The bots start again
  tomorrow." with "Change the limit". The Today tile keeps the project's numbers and, when the computer's limit is
  the nearer one (a larger share of it is used), says "all projects on this computer: 940 000 of 1 000 000 tokens"
  under them, and its meter shows that one.
- The setup's step 2 has a row "All projects" under the project's limit.
- Found on the way: the Bots page's "Today" numbers left out what Claude Code runs reported (the limit itself
  counted it). `main.ts` now passes `reported` to the view's `botLimit` as `startBots` does.

Verified: `limit.test.ts` (the sum over projects with reported use, room), `ceiling.test.ts` (no start, a stop that
names the computer's limit, a project without a limit still held), `scheduler.test.ts` (`computer-limit` before
`limit`, nothing looked at or run), `botHandlers.test.ts` (the view, saving, refusing bad numbers),
`botWords.test.ts` and `BotScreens.test.tsx` (the strip, the tile with both, the setup row).

## 2. A pause for the whole team

What the owner agreed to: a pause kept in the brain that any colleague can set and lift, with who, when and an
optional one-line reason. While it holds, no bot runs on any computer; a try by a person still works. The control is
a quieter second choice beside "Pause on this computer".

What changed and how it works:

- The file is `brain/bots-pause.json` (`teamPause.ts`): `{ "format": 1, "paused": { by, installId, at, reason } }`,
  or `"paused": null` after a resume. It sits beside `brain/bots.json`, not in `bots/`: every `.md` there is read as
  a bot, and a pause page would show as a broken bot on an older Shellie.
- It is read as committed (`HEAD`), like the bot pages. Only a file that is not in `HEAD` means not paused. A file
  this Shellie cannot read (a newer format, broken JSON), and any git failure while reading it, count as a pause by
  "a colleague": a brake that fails open would let bots run while someone meant them to stop. Resuming writes a
  readable file again.
- Writing is one commit by the person: "Brain: bot pause for the whole team" or "Brain: bot resume for the whole
  team". It shows in the brain's History like a bot change.
- Merge: a rule in the brain's merge table (`brain/share/merge.ts`). When two computers changed it at once, a pause
  wins over a resume, and of two pauses the later is kept. A side that cannot be read counts as a pause.
- The check: the scheduler's `nextStep` waits with `team-paused` (before this computer's own pause) on every turn, so
  before every run, from this computer's copy of the brain. Tries do not go through `nextStep` and still work.
- On the computer that pauses, a real run that is going stops at once (as a switch-off does); a try goes on. Other
  computers finish the run they are in.
- How long it takes to reach a colleague: after the commit, `afterBrainCommit` tells the screens, and a shared brain
  pushes by itself about 2 seconds after its git writes are quiet (`onBrainGitIdle`, `BrainSync.afterGit`). Another
  computer pulls every 15 minutes (and before a brain job), and its scheduler looks every minute. So a pause stops
  the other computers within about 16 minutes; a run that already started there finishes. There is no way to make a
  colleague's computer pull sooner; the box that asks for the reason says "within about 15 minutes".
- The Bots page: "Pause on this computer" stays in the header; the team's pause is a quiet link "Pause for the whole
  team…" in the This computer tile, under what this computer does (in the header a third button wrapped the header
  at 1440 wide). It opens the reason in place, "Why, in a line, if you like", with "Pause for everyone" and Cancel;
  Escape closes it. While paused, the strip says "Paused for the whole team by Anna, today 14:02. <reason>" with
  "Resume for everyone", the This computer tile says "Paused for the whole team", and the link is gone. A colleague whose computer runs no bots sees the strip
  too (the page is not shown as empty while the team is paused). The project page's Bots row says "Paused for the
  whole team".

Verified: `teamPause.test.ts` (one commit, reading HEAD not the folder, an unreadable file pauses, the merge rules),
`merge.test.ts` (a real clash: a local pause against a resume on the server keeps the pause; without the rule the
server's side would win), `scheduler.test.ts` (`team-paused`, nothing looked at or run), `botHandlers.test.ts` (who,
`me`, the brain commit sent, this computer's run stopped, a try left alone), `BotScreens.test.tsx` (the control and
the reason, the strip and Resume, a computer that runs no bots).

## 3. Shadow mode for a new bot

What the owner agreed to: a bot can be in shadow. It runs on real work as usual and posts nothing; each run is kept
as a try (outcome `tried`, so not billable), which a person can read and post. The mode is on the bot's page, so the
whole team agrees. A bot new to the crew starts in shadow; bots that exist today stay live. "Go live" turns it live
for everyone, and a live bot can be put back in shadow from the same place.

What changed and how it works:

- The page: a bot in shadow is written with `kind: shadow` and its real kind beside it (`shadow-of: triage`,
  `shadow-of: custom` with its blocks as before; `SHADOW_KIND`, `SHADOW_OF` in `shared/bots.ts`). This Shellie reads
  it as the real bot with `BotPage.shadow`. The released Shellie (90fd434d) calls any `kind` it does not know "needs
  a newer Shellie", so it neither runs a shadow bot live nor writes its page back without the shadow (below). A live
  bot is the plain page every version reads; going live writes that form again. A `kind: shadow` page without its
  real kind is unreadable. `botGrant` and `botSeen` leave shadow out, so going live or back needs nobody's tick
  again (the existing rule asks a tick only when a bot may do more).
- New bots: `bot:add` (a ready-made offer) and `bot:addMade` (Make a bot) write the shadow form. Pages already in a
  brain are plain and stay live. Saving a job or a draft keeps the form as it is.
- `bot:shadow` writes the page in either form, as one commit by the person ("Brain: bot <id>"), sent with the
  brain's next push like any bot edit. "Go live" asks once more in place ("Go live for the whole team?" Go live /
  Cancel); "Put it back in shadow" is one click.
- The run: the scheduler finds work for a shadow bot with the bot's own look, then runs it through the driver's
  `tryBot` with `job.shadow`. A shadow run takes no claim and writes nothing to Azure DevOps or the brain. It keeps
  to what a real run waits for (`due`: the reviewer's quiet period), and a target that is gone or not due is no run
  at all. The run record carries `shadow: true`. A failed shadow run carries its kind, so a setup that keeps failing
  backs off as for real runs; a person's try still carries none.
- The bound: as nothing in Azure DevOps keeps the other computers off, each computer runs a shadow bot at most 5
  times a day (`SHADOW_PER_DAY`, local day) and never twice on the same target (`shadowDone`, from the runs kept
  here). The look leaves out what it ran on; with 5 done today the bot does not look at all.
- How each bot behaves in shadow:
  - Triage and bots made of blocks on work items: they read and write their comment and tags into the run, as a try
    does. No claim tag, no comment, no tag on the item.
  - Pull request reviewer: as its try, but only once the version is quiet. One shadow run per pull request on a
    computer: the target is the pull request, so a later push is not read again in shadow here.
  - CI fixer: as its try (`tryFix`): it makes the fix and keeps it as one commit in the colleague's clone
    (`refs/shellie/fixes/<run>`), leaves no mark on the build. The fix is decided on (push, open, discard) on the
    run's own page, not under "Waiting for you". Its fixes count towards the two fixes a day per branch.
  - Brain keeper: `shadowKeeper` reads the closed item as a run would and proposes nothing to the brain. What it
    would have proposed or asked is kept on the run (`keeper.result` and the text as the run's comment) for a person
    to read. A keeper's shadow run cannot be posted afterwards: its post is a brain proposal, and a keeper has no try
    to post.
- Posting: the run's page now has "Post it to …" for a try or shadow run that would have said something (not a
  draft, not a fix, not the keeper). It is the existing `bot:postTry` step.
- The screens: the crew card shows a quiet "In shadow" tag and "3 runs in shadow on this computer" instead of the
  week. The bot's page shows "In shadow" beside its chip, and a row in the rail: what shadow means in two lines, the
  count, "Go live" and "For the whole team: it then posts what it finds. Nobody ticks again." A live bot's row says
  "It posts what it finds." with a quiet "Put it back in shadow". The tick card says a new bot is in shadow. Runs say
  "In shadow, nothing posted". The ready-made offers and Make a bot say a new bot starts in shadow. Nothing of a
  shadow run goes under "Waiting for you".

Verified: `bots.test.ts` (the shadow form; shadow, live and shadow again on this parser, also with blocks; a shadow
page without its real kind; the released Shellie's rule, copied into the test as `releasedParse` because that code
is no longer in the tree, calls a shadow page newer and reads a live one; the grant unchanged), `run/driver.test.ts` (due kept,
no claim, the mark, the kind on failure, posting it), `scheduler.test.ts` (routed to the try with `shadow`, never
twice on a target, five a day and a new day, the keeper's own shadow run), `keeper/keeper.test.ts` (no tag, no
comment, no brain commit, what it would propose kept on the run), `botHandlers.test.ts` (new bots in shadow, Go live
and back without a tick, the count, the mark, a shadow fix off the waiting list), `BotScreens.test.tsx` (the crew
tag, the bot's page, Go live and back, runs marked, posting from a run's page, a shadow fix decided on its page).

## 4. The CI fixer only on the team's pull requests

What the owner agreed to: a pull request's author controls the code and the log the fix agent reads, so every bot
that starts on a failed build acts on a pull request's build only when its author is a member of the project's team
in Azure DevOps, compared by identity id. Someone else's is left alone, silently in Azure DevOps. When the members
cannot be read, no pull request's build is taken (fail closed) and the status says why. Builds of a branch are
unchanged. A try by a person still works on any build.

What changed and how it works:

- The app read no team members before (it reads only the teams the token's user is in, for the sprint). New:
  `AdoClient.teamMemberIds(project)`: the project's teams (`/_apis/projects/<p>/teams`, at most 20, `TEAMS_READ`)
  and each team's members (`/teams/<id>/members`), the identity ids of all of them together. A request per team, so
  at most 21 requests, read at most once an hour per project (`fix/team.ts`, `memberCache`, shared by the looks and
  the try list; a failed read is not kept, so the next look asks again).
- The pull request's author: `failedBuilds` already read the pull request of each pull request build
  (`prBuildSource`); it now keeps `createdBy.id` as `BotBuild.prAuthorId`. No extra request.
- The look (`lookBuilds`): a pull request's build whose author is not a member, or has no id, is passed over
  without a run and without anything written. The member list is read once a look, and only when a pull request's
  build is there. When it cannot be read, the look takes the main branches' builds only and returns a note; the
  scheduler shows it like a failed look ("Cannot look for work: the team's members could not be read in Azure
  DevOps, so builds of pull requests are left alone" on the card and the bot's page). The look lists no skipped
  things anywhere else, so a build left alone for this reason is not named on this computer either.
- "Try it on a failed build" lists every build as before; a build a real run would leave alone says "a real run would
  skip it: not by a member of the team" (`BotPick.notTeam`).
- The bot's page: "Starts when" says "of a pull request by a member of the project's team"; "Cannot" has "Act on a
  pull request by someone outside the project's team in Azure DevOps: its author controls the code and the log";
  "Runs where" names Project and Team: Read. The ask's menu (`ask/prompt.ts`) says the same in its start rules.

Verified: `AdoClient.bots.test.ts` (members of every team by id, three requests for two teams, the author's id on a
pull request's build), `fix/team.test.ts` (once an hour, a failed read not kept, one read for two asks),
`fix/fix.test.ts` (a member's pull request taken, someone else's and an unnamed one left, the main branch's
unchanged, the list read once; unreadable members: main branch only, with the note), `scheduler.test.ts` (the note
shown as the bot's look reason, the build found still run, nothing counted), `botHandlers.test.ts` (the try list's
mark), `BotScreens.test.tsx` (the page's words, the try list's line).

## 5. What the bots did, for the whole team

What the owner agreed to: a calm view of what the bots did on every computer in the last 7 days, read from Azure
DevOps when a person opens it, so every computer shows the same. A link "The team this week" on the team tile of
the Bots page opens a simple list with its own loading, empty and failed states.

What changed and how it works:

- `bot:teamWeek` (`teamWeek.ts`, `readTeamWeek`) reads, in this order:
  - open pull requests and pull requests closed in the last 7 days (2 requests; `closedPullRequests` is new, and
    checks the closing date itself in case a server ignores the time range);
  - when the crew has a pull request bot, the statuses of at most 25 of them, newest first (1 each): every
    `checked` mark of the last 7 days, with the bot, the version and whose computer, from the mark's own words
    ("checked · Anna Peeters's computer");
  - when the crew has a failed-build bot, the project's repositories (1) and the bots' build marks in at most 10 of
    them (1 each, `refsWithCreator`: the ref's creator is whose name), then the marked builds by id (1,
    `buildsByIds`), kept when they finished in the last 7 days;
  - the fixes opened as pull requests (`bot/ci-fix-<build>`), from the pull requests already read, with the bot
    found from the build's mark;
  - when the crew has a work item bot, the items whose done tag (`triaged`, `brain-checked`, `<id>-checked`) is on
    and that changed in the last 7 days: one query and one read of at most 50 (`markedItems`). It counts as one
    bounded query, so they are in. Whose computer is not said for them: who last changed an item is not always the
    computer that marked it.
- The bound: at most 2 + 25 + 1 + 10 + 1 + 2 = 41 requests, a few at a time (5), only when the view is opened, never
  on a timer, and the answer is kept for 5 minutes per project. A part that cannot be read (a token without Build
  read) is left out and named under the list ("Could not read: failed builds."); when no part can be read, the view
  says it could not ask Azure DevOps, with Try again.
- Not shown, because Azure DevOps does not hold it: a fix kept on a computer (`refs/shellie/fixes/*` is in the
  colleague's clone only), and a fix pushed to a pull request's branch (a plain push). The list says so in a line.
  Pushed `bot/ci-fix-*` branches are not listed apart: Shellie only pushes one to open a pull request, and takes the
  branch back when that fails, so the opened pull request is the row.
- The screen (`BotTeamWeekScreen`, screen `bot-team`): When, Bot (its face and name), What ("Read pull request 12,
  version 2: Retry uploads", "Read the failed build CI 20261206.3", "Opened a fix as pull request 14: …", "Triaged
  #412: …"), Whose computer (only when Azure DevOps holds a name), and Open (in the browser). Empty: "The bots did
  nothing in the last week." The link on the team tile shows when the project has a bot.
- How many threads a review opened is not shown: it would be one more request per pull request.

Verified: `teamWeek.test.ts` (every kind of row, newest first, who; the requests asked and their bound with 80 pull
requests and 30 repositories; only what the crew can have done is asked; a part that fails is named; nothing
readable fails), `AdoClient.bots.test.ts` (closed pull requests and the date check, refs with their creator, builds
by id, the one query on the tags), `botHandlers.test.ts` (kept for five minutes, read again after),
`BotScreens.test.tsx` (the link, the list and Open, asked once, empty, failed and Try again).

## What an older Shellie does with all this

Colleagues update at different times. What the version before this one does:

- The limit for all projects is a setting of each computer: an older Shellie does not know it and drops it when it
  saves its settings. Nothing of it is in the brain.
- A pause for the whole team: an older Shellie does not read `brain/bots-pause.json`, so **its bots keep running
  while the team is paused**. It syncs the file like any other and, in a clash, takes the server's side. Pausing
  stops only the computers that run this version or later.
- A bot in shadow: the released Shellie reads `kind: shadow` as a kind it does not know and lists the page under
  "Waiting for you" as "The bot “<id>” needs a newer Shellie. A colleague added it with a newer version. It runs on
  their computers." Read in its code (90fd434d, `botHandlers.ts`, `scheduler.ts`), it then:
  - never runs it: the scheduler takes only pages that could be read;
  - cannot tick it: `bot:accept` and the switch-on tick only readable bots;
  - cannot edit it: Edit the job (`bot:saveJob`), Save the draft (`bot:draftSave`) and "Ask for a change"
    (`bot:ask`) look the bot up among the readable ones and refuse with "That bot is not in the brain";
  - cannot try it: `bot:try` refuses the same way;
  - does not offer the same ready-made bot again (an unreadable page with its id counts as taken), and Make a bot
    picks another id.
  So nothing in the released app writes the page. One thing it does not check: Make a bot there compares names only
  with the readable bots, so a colleague could add a new bot with the same name as a shadow one. Once a bot goes
  live, every version reads and runs it.
- A pull request's build by someone outside the team: an older CI fixer still takes it.
- The team week view reads only what every version already writes (statuses, marks, tags).

## What a colleague notices after updating

- A second limit under the project's in the setup ("All projects", 1 000 000 tokens a day), and, when it is reached,
  one line in the strip. The Today numbers now include Claude Code runs (they were left out before).
- A quiet "Pause for the whole team…" link in the This computer tile; when anyone uses it, a line in the strip with
  "Resume for everyone".
- A bot added to the crew from now on starts in shadow, with an "In shadow" tag, and posts nothing until someone says
  "Go live" on its page. Bots already in the crew stay as they were.
- The CI fixer leaves pull requests by people outside the project's teams alone.
- "The team this week" on the team tile.

## Looked at

In Chrome with the renderer and fake data, dark and light, 1440 wide: the Bots page paused for the whole team, at
the computer's limit, with a bot in shadow on the crew; that bot's page; the team's week, filled and empty; the setup
with both limits. From that look: the "All projects" row lines up with the project's limit, the team tile's link
sits where its words start, and the shadow row does not say "In shadow" twice. The team's pause first sat in the header
as a third button, which wrapped it at 1440 wide; it is now a link in the This computer tile (looked at again).

## Not run for real

- Nothing against Azure DevOps or a real agent; no `realRun.test.ts` was run (vitest collects them under
  `src/main/bots` and skips them without `SHELLIE_REAL_BOT`). `fix/realRun.test.ts` was changed only so it compiles
  (its deps get `members`).
- Not seen on the real service: the team members API (`/teams` and `/teams/<id>/members`) and whether the owner's
  token may read it; `createdBy.id` on a pull request being the same id as a team member's `identity.id` (both are
  documented as the identity's id); `searchCriteria.queryTimeRangeType=closed` with `minTime`; `creator` on a ref;
  `buildIds=` on the builds list.
- Not seen with two computers: a pause reaching another computer through the brain's sync, and a pause clashing with
  a resume on a real server (the merge rule was tested with real git repositories in `merge.test.ts`).
- Not on Windows. Nothing here adds a path, a shell or a spawn.
- Worth one real check each before colleagues get this: the team members read on the test project (and a pull
  request by a non-member left alone), a shadow Triage run on a new item (no tag, no comment) and posting it from its
  run page, and the team week view against the test project.

## Known gaps

- Older Shellies ignore the team pause (above). They show a shadow bot as "needs a newer Shellie" and leave it alone.
- The pause reaches other computers within about 16 minutes (their 15-minute pull and 1-minute look); a run already
  going there finishes.
- A shadow bot runs up to 5 times a day on each computer that runs it, the same work on several computers: the
  bound is per computer. "Never twice on a target" goes by the runs this computer keeps (200 per project).
- A shadow pull request reviewer reads a pull request once per computer, not each new version.
- A shadow CI fixer's fix stays in the clone until a person decides on its run page; it is not on the waiting list.
- A team member that is a group (a team inside a team) counts as the group only: its own members are not opened,
  so their pull requests are left alone. At most 20 teams are read.
- The CI fixer's member check is at the look: a run started from a look before someone left the team still runs.
- The check is by who opened the pull request: someone outside the team who can push to a member's branch is not
  caught. Ids are compared in lower case.
- A member removed from the team is trusted for up to an hour (the member list is kept that long). A list that
  reads fine but is empty is treated as one that cannot be read: no pull request's build, and the same note.
- The team week view reads the 100 newest build marks (by build id) when there are more.
- The team week view shows nothing of fixes kept on a computer or pushed to a pull request's branch, and no thread
  counts. It shows the bots' marks under their ids when a bot is no longer in the brain.
- No telemetry event was added: the bots have no app telemetry events yet to follow, so `docs/telemetry.md` is
  unchanged.
