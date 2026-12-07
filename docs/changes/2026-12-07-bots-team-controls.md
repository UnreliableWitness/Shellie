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
- It is read as committed (`HEAD`), like the bot pages. A file this Shellie cannot read (a newer format, broken JSON)
  counts as a pause by "a colleague": a brake that fails open would let bots run while someone meant them to stop.
  Resuming writes a readable file again.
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
- The Bots page: the header has a quiet ghost button "Pause for the whole team…" after the other commands. It opens a
  small card asking "Why, in a line, if you like" with "Pause for everyone" and Cancel. While paused, the strip says
  "Paused for the whole team by Anna, today 14:02. <reason>" with "Resume for everyone", the This computer tile says
  "Paused for the whole team", and the ghost button is gone. A colleague whose computer runs no bots sees the strip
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

- The page: `shadow: true` in the front matter (`BotPage.shadow`, `parseBotPage`, `renderBotPage`). Left out, or any
  other value, the bot is live. `botGrant` and `botSeen` leave it out, so going live or back needs nobody's tick
  again (the existing rule asks a tick only when a bot may do more).
- New bots: `bot:add` (a ready-made offer) and `bot:addMade` (Make a bot) write `shadow: true`. Pages already in a
  brain have no such line and stay live. Saving a job or a draft keeps the line as it is.
- `bot:shadow` writes the page with or without the line, as one commit by the person ("Brain: bot <id>"), sent with
  the brain's next push like any bot edit.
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

Verified: `bots.test.ts` (the line, any other value is live, the grant unchanged), `run/driver.test.ts` (due kept,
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
