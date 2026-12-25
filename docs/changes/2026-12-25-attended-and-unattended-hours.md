# Agent hours that nobody attended

Release B of `docs/superpowers/specs/2026-12-25-unattended-hours-design.md`, on top of
`2026-12-25-hours-of-unattended-work.md`. How much of the agents' work is done with nobody there says how far the
factory has come.

## What changed

- **AI and cost**: under the agent hours in the Time tile, "of which 7.40 h nobody attended". The split by kind says it
  for people's tasks and the brain, which people attend in part; bots and dreams are all unattended.
- **Summary and Work items files**: a last column, `unattended hours`. It is a part of the other agent columns, not to be
  added to them.

## What counts

- A bot's run, a build, a dream, and the brain's own work: all of it. A question a person asks the brain: none.
- A person's task: the time its agents worked while that person was not active in the task in Shellie
  (`PeriodTime.aloneSeconds`). Both are measured since long, so this also holds for tasks from before the update that
  still exist. Two agents at work with nobody there count twice, as in the agent hours.

## Verified

- Tests: the overlap of person and agents, a question to the brain, and the page and both files with the same total. The
  page in dark and light with made-up data.

## Known gaps

- A person who watches an agent from another task or outside Shellie counts as not there.
- A brain job started by hand counts as unattended: nobody has to wait for it.
- A bot or a model tried by hand is a run like any other, and counts as unattended.
