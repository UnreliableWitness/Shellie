# First run tells the story: setup

Design: `docs/superpowers/specs/2026-12-28-first-run-story-design.md`, approved by the owner on 2026-12-28. This is release 1 of 3.

## What changed

- **The order is** This computer, Connect, Brain, Repositories, First task. The brain comes before the repositories, so a
  repository is added to the project in it.
- **The brain step is one question and one button.** "What should every agent know that is not in the code?" can stay empty.
  Name, folder, agent and wiki are folded under "More choices".
- **It says how many runs of your agent it takes, before the press:** two per text or document, one to write it up and one to
  check the brain, and one for the first order of the pages. Pictures in a document can take one more, which it says too. An empty question runs nothing. When the agent is not found or not signed in, what was given is kept as
  a source and nothing runs.
- **The brain step cannot be skipped.** Somebody who skipped it in an earlier version sees it again in Get started.
  "Skip for now" for the whole setup is still there.
- **A team's brain comes first:** Join is the button, a new brain is a link.
- **Setup ends in a first task:** up to three small items of your own from the current sprint. `size-s` first, then an estimate
  of up to 4 hours, then the rest; `size-l`, epics and features are left out.
- **A repository on another site than the work items** (code on GitHub, items on Azure DevOps) is linked to the project
  setup is about.
- Get started's texts say what Shellie is: a brain, tasks, and every task teaches the brain.

## How it works

- `src/renderer/onboardingState.ts` says which steps are done and which page is next. The first task step is done with any task,
  so people who already work with Shellie do not see it.
- `src/renderer/components/brain/BrainStart.tsx` makes the brain, then adds what was given. What the brain refuses (a text that looks like
  a secret) stays in the box with the reason; "Go on without it" goes on.
- `src/renderer/screens/FirstTaskScreen.tsx` asks the tracker again when it opens, and says nothing about "nothing to do" before it answered.
- `brain:addFiles` takes `{ capture: false }`, as `brain:addText` did.

- Create waits up to 8 seconds for the search for a team's brain, so nobody makes a second one by being quick. From the press
  on the project is fixed and joining is gone.

## Known gaps

- The brain's upkeep (tidy) can add a run later when a check finds something; the line before the press does not name it.
- "Add documents…" cannot be reached by keyboard, as on the Add page.
- Somebody who skips Connect sees it once more before the first task.
- A GitHub project without a current sprint also reads "in this sprint".

- A mail cannot be added in the brain step: it has attachments to choose from. The brain's Add page takes it.
- With several projects connected at once setup makes a brain for one. An offer on Home for the others is release 2.
- `onboarding.brain: 'none'` stays in old settings files and is read by nothing.
