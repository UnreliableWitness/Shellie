# One model picker, a model for each kind of brain work, and the last fifth for the person

Release C, the last of step 5 of `docs/superpowers/plans/2026-12-25-one-story.md`. Spec:
`docs/superpowers/specs/2026-12-25-ai-and-cost-design.md`.

## What changed

- **AI and cost, "Limits and models"** lists what every brain and bot on this computer runs on, each changed there.
- **One picker** (`ModelChoice`) for a bot, this computer's default and a brain: a model is tried with one real call and
  kept only when it answers. Before, a brain's model was saved untested in Settings, which now leads here.
- **A brain can have another model for each of eight kinds of work.** Nothing changes until one is chosen: all of it
  runs on the brain's model, and connections on Haiku, as before.
- **The last fifth of a brain's daily limit is kept for the person.** What Shellie starts by itself, dreams too, stops at
  80%; it waits for tomorrow and Activity says so. What a person asks for goes on to 100%.

## How it works

- `src/shared/brainWork.ts`: which job is which work (`WORK_OF`) and the model it runs on (`workModel`). A choice is
  kept in the brain's options (`workModels`) as agent and model in one string; one for the agent the brain no longer
  runs on is kept but not used.
- `brain:model` tests and keeps. Under a limit in euros a model without a price is refused.
- `BrainJobRunner.markWaiting` holds Shellie's own jobs (`waitsFor: 'limit'`) without pausing the queue, so a person's
  job passes them. `OWN_WORK_SHARE` is the 80%, for dreams in `limitChecks` too.
- The monthly budget is checked for the model of the job's kind of work, so an OpenCode brain on two providers is held
  only for the work that budget pays.
- A failed job names the model it ran on and offers "Choose another model".

## Verified

Tests for the kinds of work, the channel, the runner at 80% and just below, dreams, and the page. The models part seen in
dark and light at 960 wide with made-up data. The test of a brain's model was not run against the real CLIs; it is the
call the bots' picker has used since 2026-12-21.

## Known gaps

- Once a model is chosen for an OpenCode brain, "OpenCode's own default" cannot be chosen again, and a model cannot be
  typed when OpenCode's list cannot be read.
- "Capture with" on the brain's Add does not test its model: it is for one add, which shows at once whether it answers.
- The trial of Haiku for checking and structure (2026-12-21) still needs two real brains.
