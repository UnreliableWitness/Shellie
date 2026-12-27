# Take over a build for a while, and hand it back

Spec: `docs/superpowers/specs/2026-12-27-implementer-hand-back-design.md`.

A build of the Implementer that goes the wrong way can be steered now: take it over, put it right in the bot's own
conversation, and hand it back. The bot goes on with what you said and changed.

## What a person sees

- **Take over is for a while.** The bot stops, a terminal opens in its conversation, and a bar above the task says that
  you have it. **Keep it** on that bar is the take over of before: the build ends and the task is yours. While the bot
  still makes the task there is only **Keep the task**.
- **Hand back** asks for anything else it should know, and says how many files are not committed and whether the agent in
  the terminal still works. Then the Bot tab shows "You steered it", with what you decided. The pull request names it too.
- Handed back with nothing said or changed, the build is what it was: ready, stuck or going on.
- A build you have and forgot comes in Needs you after an hour.
- **Hours in the cost report:** with "Billable only" on, a person's hours in a build that practises count now, in the
  report and in the Work items file. Also in builds that nobody took over.

## How it works

- `Build.has` says that a person has it, `Build.steers` keeps each time that is over. The state gets no new value, so an
  older Shellie can still read the build.
- At Hand back the worktrees, the item and the lane are checked first. Then the tab is closed, so that never two agents
  write in one conversation, and up to three new rounds may follow.
- The first call after it writes down the direction and a new plan, and no code. The direction goes before the item and
  what done means, for the builder and for the reviewer.
- What the agent uses while you have the build is your work, not the bot's, in cost, hours and the daily limit.
- A steered build that is merged ends `mixed` in the record, not `bad`.

## What was verified

With real agents on macOS, Claude Code (Haiku) and OpenCode (Big Pickle), first in a test (`realHandBack.test.ts`): what
the bot was told before and what a person typed in the tab are both known in the bot's next call. 4 of 4 runs for each.

Then in the app, on the test project, with items that forbid the built-in way and a person who says to use it:

|                              | Claude Code                                    | OpenCode                                              |
| ---------------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| Taken over while it builds   | 0.3 s; direction in 17 s; ready after 3 rounds | 0.3 s; direction in 31 s; ready after 2 rounds        |
| Taken over when stuck        | ready 2 min after Hand back                    | ready 2.5 min after Hand back                         |
| Ready, handed back untouched | ready again, no new round                      | ready again, no new round                             |
| Ready, steered               | ready 1.5 min after Hand back                  | became stuck on what only a person knew, as it should |

- The reviewer never asked for the old way. The bot committed the file that was left uncommitted, each time. No branch was
  on the server before the pull request was opened.
- The requests made while a person had the build were exactly those under "person" in the cost report, for both agents.
- The steered OpenCode agent first refused in the terminal, "unless the work item itself is updated". After Hand back it
  did what the person said.

Put right on the way:

- Claude Code asking to trust the folder counted as something said, so an untouched ready build was built again.
- That build then got stuck, as the bot found nothing the person had said. Saying nothing is no reason to stop any more.
- After a stuck hand back and a second one, the direction was asked twice. It is asked once, for both.
- A direction left out that a rule of the item no longer held, when that was built already. It begins with that now.

## Known gaps

- Never tried in the running app, only in the automatic tests: Keep it, the reminder after an hour, a restart while you
  have a build, and a build that practises. A stuck build with Claude Code was tried only before the second and third point
  of "Put right on the way" were put right.
- **Windows** is covered by the automatic tests only. When the terminal host was lost there, Hand back stays refused until
  Shellie restarts. Keep it works.
- After a restart while you have a build, it gets new rounds at Hand back, also when you did nothing.
- A Try again from before a later hand back is not shown on the line.
- Dreaming does not use directions yet.
- A person's hours in a practising build can drop out of an old month that is exported again after 200 newer builds are
  finished. For builds that are no longer kept, AI cost between two runs of the bot counts as the person's, also after a
  run that was lost in a crash.
- Claude Code asks in the terminal whether it may use the brain's folder, at every take over, and once per repository
  whether you trust it. What you type before you answer does not reach it, and the answer it proposes for the repository closes it.
- What the agent decides to do in the terminal is its own: told to answer in one sentence, Haiku once built and committed
  it all there.
- The Bot tab can show too high a price for a long run of Haiku (up to 5 times): the sum of a run is priced as one large
  request. This was so before. The Cost page is right.
- A person's hours while they have a build were tried in the automatic tests only: the app was driven from outside, so its
  window was not in front.
