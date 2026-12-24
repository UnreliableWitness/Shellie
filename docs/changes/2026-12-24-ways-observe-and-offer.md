# Ways of working, release 1: observe and offer (2026-12-24)

> Changed before it was released: a way now has steps, and waits for a person's look before it enters the brain. See [ways as routes with steps](2026-12-24-ways-as-scenarios.md).

A project's brain now learns small habits, called ways, from what people ask of Claude Code and OpenCode: when a habit applies, and what to do. It learns once from the sessions already on a computer and again each time a task is finished. The ways are on a new tab, Ways of working, and the ones that fit a piece of work are given to the agents and bots that do it.

Design: `docs/superpowers/specs/2026-12-24-how-we-work-design.md`. Plan: `docs/superpowers/plans/2026-12-24-ways-1-observe-and-offer.md`. This is release 1 without "the test on the past", which gets a plan of its own once there are ways.

## How it works

- **What is kept.** A way is a page, `wiki/way-<name>.md`. Where it was seen is a small file in `sources/ways/`, one per piece of work and computer, so two colleagues never write the same file. How often a way was seen is counted from those files when it is read (`src/main/brain/ways/store.ts`).
- **States.** Seen in one task: new. In two or more: worth trying. A person can pin a way, remove it, put it back or change its words. Learning never rewrites a page that is there.
- **The job.** `ways` is a brain job on the brain's own agent and model. The agent has no tools. It gets a digest of one piece of work: what the person typed, what the agent answered and the commands it ran, never their output. Stored secrets and what looks like one are masked first (`src/main/sessions/workDigest.ts`).
- **Proof.** For each way the agent quotes the person. Shellie looks the quote up in what was typed and drops the way when it is not there (`waysAnswer.ts`). It also drops a way whose own words repeat the quote, or six words in a row of anything the person typed in that work. At most 6 ways per piece of work. An answer that holds something like a secret is thrown away whole. The quote is not written to the brain, to Shellie's queue or to the job's result.
- **At Finish.** "Learn from how I worked" is ticked by default, and unticking is remembered per project on this computer. The task's own sessions go in a queue (`ways.json` in Shellie's data folder), without the bots' sessions. What they show goes straight into the brain.
- **The training.** A person starts it on the tab, which first says how many tasks and sessions it would read. It reads sessions with three or more messages of a person, and not Shellie's own runs that it knows of. What it finds waits on the tab until a person has looked. It goes on after a restart.
- **Whose session it is.** Git is asked about each folder that still exists; lying inside a repository's folder is not enough. A folder that is gone is placed by a path Shellie stored. The rest is listed and not read until a person says it is this project's (`src/main/sessions/placeSessions.ts`).
- **Who gets them.** Pinned ways are given as how people here work, the others marked "worth trying", at most 8 and only those that fit the work. An agent in a task reads them in `task.md`; a bot that reads the brain gets `ways.md`. The Implementer's check names the ways its approach follows, and the result shows them as "Works as".
- **Update skills.** It needs skills version 23. Below that the tab offers the update and nothing is learned.
- **Telemetry.** `brain.ways`, `view-ways` and the `ways-*` actions, and `ways` on `bot.implement`: counts and fixed words only (`docs/telemetry.md`).

## Different from the design

- The page type is `shellieWay` and the relation `shellieRefines`, not `way` and `refines`. Kind names count for the whole brain, and a brain's own module may have those two already.
- A way is a page named `wiki/way-*.md` that also says `type: shellieWay`. A brain's own page with such a name, `way-of-working.md` for example, stays an ordinary page. Agents are denied the name all the same, so a brain job cannot change that page.
- The key of a piece of work, also in the names of the files in `sources/ways/`, is `item-<project>-<id>`: the Azure DevOps project or the GitHub repository, whose numbers would clash without it. It is `item-<id>` when the project is not known, and `branch-<name>` without a work item.
- The states proven and doubtful are not there: they need the outcome of the work, which is release 2.

## Verified

- Unit tests for each part, with real git repositories for the brain, for syncing and for placing sessions. The agent in them is a stand-in.
- The type check and the lint are clean. The whole suite ran once, while the tab was still being changed: 16,108 tests passed and 6 failed. Three expected the Implementer's event without its new number; they were corrected and pass. One about OpenCode folders (`startBots.test.ts`) passed when run again by itself. Two in `useLiveQuery.test.tsx` fail on the change to the tab that was not finished then. The whole suite was not run again after that.
- After the fixes of the last review (what counts as a way, the work key, copied sentences, the keeper and the dreams, hidden characters): the type check, the lint and the whole suite ran, 16,135 tests passed, 56 were skipped, none failed. The real job below was not run again.
- One real job with Claude Code Haiku on a scratch brain and a made-up session in which the developer asks twice, in other words, for real data from the API before guessing (`src/main/brain/ways/realWays.test.ts`). It passed: a way about the API, one record of where it was seen, and neither the developer's sentences nor the agent's quotes in the brain's files, its git history, the queue or the job's result. The whole test took 5.4 seconds, making the brain included. The number of tokens is not known: the test runner hid what a passing test prints. The test can write its numbers to a file since then, and was not run again.
- The tab in headless Chrome on made-up data, at 1280 and 1920 wide, dark and light.

## Not verified

- The real app was not driven by hand: Finish, the training and the tab were not tried in it, and the wiring in `src/main.ts` is only type-checked.
- No real training was run, and no real session or OpenCode database was read. No real OpenCode job was run.
- No agent or bot has worked with real ways yet.
- Nothing was run on Windows. Windows paths are covered by tests on macOS.

## Known gaps

**Learning**

- A way is given to agents only once it was seen in two tasks, or when somebody pinned it. Right after the first tasks there is little to give.
- Two pages can say the same. Only the weekly run of release 2 will make one of them.
- Work whose learning failed twice is given up: a new training skips it too, and only finishing its task again takes it up. A usage limit or an ended sign-in does not count as a failure: the training then shows as paused, with Go on.
- Finishing a task that was reopened reads its sessions again. That costs tokens, but the task still counts once.
- When OpenCode's sessions cannot be read, Finish learns from the task's Claude Code sessions only, and the training counts only those. Neither says so.
- A way learned at Finish is shared with colleagues without anyone looking first: only the checks decide.
- A task that is finished while the training reads it can make a second page for a way that was waiting for the look.
- The training queues one job per task at once, and shows no cost before Start.
- Preparing a job reads OpenCode's database on the main thread. The first look at the sessions after a launch reads every Claude Code transcript in the main process.
- Finish and the training can disagree on the brain, for a work item of another project on the same connection.
- A session of the Implementer's builder whose build record is gone counts as a person's in a later training.
- A way that waits for the look is dropped when a person removed its page meanwhile: it is not shown.
- "Try again" in Health cannot clear a finding on a way's page.
- The test with a real agent only checks that `ANTHROPIC_API_KEY` is unset, not the other settings that could bill.
- What a Finish learned is in no event of its own; telemetry only has the job.
- A private key that is cut off is masked by a broad rule, which can also mask other long text that looks like base64. A remainder of one or two lines is not recognised.
- A stored secret that itself contains a line break is not matched.

**Placing sessions**

- A session is placed only where git confirms it, so more folders than expected can be listed as not placed. The scratch folder of a task without a repository cannot be placed at all while it exists, not by hand either.
- A folder given by hand is exactly that folder, not the ones below it.
- Sessions on `main` or `master`, or without a branch, count as one task per day, unless they are placed through a task. For folders given by hand that is one task per day for all of them together.
- Another repository's clone inside a task's folder that was itself deleted is counted with the task.
- A folder given by hand that later holds a brain Shellie no longer lists is still read.
- Shellie knows no branch for an OpenCode session, so outside Shellie's tasks those of one repository and one day count as one task too, whatever branch they were on.

**Giving**

- The Implementer's builder gets the ways through `task.md` only. With the brain's context in `task.md` switched off it gets none.
- Ways are left out of `index.md`. A brain shared through a Teams folder keeps old lines about them until another page changes.
- An agent in a task reads the brain's folder itself, so it can still come across a new or removed way when it searches there. Bots get a copy without those.

- The design's "when nothing fits, the agent says so" is not built.
- Every task setup and every bot run reads all the ways.
- The Implementer's builder is told not to follow a way that needs a system outside the repositories. Nothing but that sentence holds it to that.
- A brain's own page with the name of a way is still offered to the tidy and the tagging, whose agents are denied it: those runs leave it as it is.

**Sharing**

- With an older and a newer Shellie on one shared brain, `index.md` is rewritten back and forth until everyone has updated.
- A hand edit to a way's page while another brain job runs fails that job and sets its output aside.
- Once a shared brain has the new skills, a colleague on an older Shellie can read it, but their brain jobs wait until Shellie is updated.
