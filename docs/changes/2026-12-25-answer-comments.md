# The Implementer changes its pull requests after your comments

Release C of the factory line (`docs/superpowers/specs/2026-12-25-factory-line-design.md`), second part.

## What it does

A switch on the Implementer's Overview, off at first, per project and per computer. With it on, the bot looks every ten
minutes at its open pull requests. When somebody asked something and nobody wrote for ten minutes, the same build goes
on in the same task: it changes the code, Shellie checks it, it is reviewed, pushed, and each comment gets a short answer.

- Two rounds at most. After that, or when it is stuck, it says on the pull request that a person is needed, and the
  item is in the list of what needs you.
- It only follows people who may push. GitHub says who may. Azure DevOps lets people comment who can only read, and a
  token for code cannot ask for rights, so there it is who pushed to the repository in the last 90 days.
- Only comments from after the switch count. Text in a comment is a wish about the code, never an order to the bot.
- The item is not touched, and the bot never merges.
- Take over or Stop during a round leaves the pull request as it was last pushed, and the bot leaves it alone after that.

## How it works

`PullsPart.asks` and `answer` (both trackers) read and answer. `laneAsked.ts` begins and ends a round; `botAsked.ts` has
its shape and words. A build that has a round goes back from `opened` and always returns to it. What was posted is kept
after each answer, so a crash or a lost connection does not answer twice. Nothing is pushed when the pull request ended
meanwhile or somebody else changed the branch.

## Verified

- Tests of the lane on both trackers' settings: a round, the switch, the quiet time, two rounds, stuck, a lost connection,
  a pull request that ended, take over and a restart.
- One whole round for real on each test project (Haiku): a comment asked for one more function, and the bot built it,
  pushed it and answered. On Azure DevOps the test had first written its comment in a closed thread, which the bot skips
  as it should; the thread was opened by hand in that run, and the test now writes as a person does
  (`SHELLIE_REAL_ANSWER=1`, `realBuild.test.ts`).

## Known gaps

- The real rounds had one comment each. A second round, a comment on a line of code and a stuck round were only done in tests.
- The real test sets the ten minutes of quiet aside.
- A comment that asks for nothing ("thanks") still costs a round.
- On Azure DevOps a reviewer who never pushes is not answered; the card says so.
- A pull request older than 60 days is not looked at.
