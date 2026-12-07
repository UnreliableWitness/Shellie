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
