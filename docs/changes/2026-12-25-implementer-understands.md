# The Implementer finds the cause first, and shows what proves its change (step 8, release B, part 1)

Design: `docs/superpowers/specs/2026-12-25-factory-line-design.md` §2, from `2026-12-24-how-we-work-design.md` ("The
Implementer") as redrawn in `2026-12-24-ways-as-ideas-design.md`.

## What changed

- **A step "Understand" before building.** The builder looks for the cause, says what it ran and saw, and makes a plan.
  It changes nothing yet. When it cannot tell, it gets stuck there: the comment on the item says what it saw and asks one
  question. After Try again it looks again, with the answers.
- **Evidence.** Its report no longer names only commands but what each showed. That is on the Bot tab ("What shows that it
  works") and in the pull request ("What was run and seen"). When it showed nothing, the page says so.
- **The route it took** is on the Bot tab: each part with the way of working it came from, how often work with that way
  ended well, or "Its own way", with why it left a way. Of a rule on this project it says which step it left out and why.
- **One "worth trying" way at a time** for a bot. Without trying one a new way never gets a record.

## How it works

- It is a call of its own in the first round, in the session that then builds (`understand` in `pipeline.ts`). Its tokens
  are the round's; its time has a limit of its own, 30 minutes. When that is over, or two reports cannot be read, the
  build goes on without: `Build.understanding.came` says which.
- `Build.step` stays `build` while it looks: an older Shellie does not know another step and could not read the build. It
  reads the new fields away and builds.
- A build that was already going goes on without the step.
- `Build.ideas` holds the ways its task was given, as they were then. A report names them `W1`, `W2`; any other name
  counts as its own way.
- The route is the builder's own word. Shellie checks the tests, and another agent reviews the change, as before.

## Verified

- Tests of the new step in the pipeline: in the same session, stuck and tried again, a report that is not taken, its
  time over, a limit, a session that is gone, and the run that is cut off at every moment. The whole lane with real git.
- `realAgent.test.ts` with real Claude Code (Haiku): it found the cause, changed nothing while it looked, built in the same
  session with tests seen failing and then passing, and the review agreed. Looking took 36 s and €0.06.
- The first real run got stuck: it asked the team for the name of a field in the code. The prompts now say that such a
  choice is the builder's own, and that it asks only for what a person alone can know.
- The page looked at with made-up data, light and dark.
- Not done: a build from item to pull request with ways of working from a real brain.

## Known gaps

- Nothing keeps the builder from changing files while it looks: it is told not to, and what it leaves is its own to commit.
- The step costs a call more per item. How much is in the figures of the build.
- "Tidy up the change before the review" is still a setting; it becomes a pinned way in the next part. The test on the
  past follows after that.
