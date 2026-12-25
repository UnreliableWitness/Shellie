# Hours for work nobody attended

Release A of `docs/superpowers/specs/2026-12-25-unattended-hours-design.md`, step 6 of the one-story plan. A company
invoices from person hours, agent hours and AI cost; bots, dreams and the brain had only the cost.

## What changed

- **Every agent Shellie starts without a tab has its hours**: a bot's run, a build and its reviews, a dream, a brain job
  and a question to the brain. From the start of the agent to its end; not the setup, the tests, git, or the wait for
  a turn. A failed or stopped run counts for as long as it ran.
- **Builds of the Implementer count under Bots** instead of People's tasks, cost and hours, on the same work item
  (owner, 2026-12-25). This also changes earlier months that are exported again, for builds Shellie still knows; the
  totals stay the same. A build counts as one run, with its reviews.
- **AI and cost**: Agent h has a figure on the lines of bots, dreams and the brain, the Time tile counts them, and the
  split by kind shows hours beside cost.
- **Summary and Work items files**: three new columns at the end, `bot hours`, `dream hours`, `brain hours`. The columns
  that were there keep their place; `Claude Code hours` holds people's tasks only.

## How it works

- `agentClock` (`src/main/time/AgentRuns.ts`) stands around the one function that starts agents without a tab
  (`runWithInput` in the pty host). Who starts an agent says so with `agent`; a test run or a setup has none and is not
  counted. A gap of five minutes without a beat is a computer that slept, and is left out. On quit the runs that are
  going count until then.
- `AgentRunStore` keeps a line per run in `usage/runs/runs-YYYY-MM.jsonl`: agent, session, stretches, and the build it
  was for. Nothing is trimmed.
- **Hours follow the cost.** `runWork` (`src/main/ledger/runHours.ts`) finds a request of the run's session in the ledger
  and counts the hours where that request counts: same customer, work item, kind and billable. So a practice build's
  hours become billable when its cost does.
- **No hour twice.** A build's agent time also reaches its task (Home, Week and the Usage tab show it there, as before).
  The report takes the time of the build's runs out of the task's agent time.
- `buildOfRecords` knows a build's requests by session until the build ended: a person who takes it over goes on in the
  same session, and that is their work. A helper of OpenCode is known by the session that started it.

## Verified

- Tests for the clock (failed, stopped, asleep, quit), the store (a line cut by a crash), a build in its task, a run over
  the end of a month, and that the page and both files give the same totals.
- Two real Claude Code runs through the clock, one as a bot's and one with a brain job's flags: the session they reported, and a
  time within 2 ms.
- The page in dark and light with made-up data.

## Known gaps

- Runs from before this version keep a dash. A month in which it was installed has the hours from then on.
- Builds from before it: their agent time stays under `Claude Code hours`, though their cost moved to Bots.
- A run that Shellie itself crashed in is lost; its cost is not.
- The brain's own terminal, where a person sits, has cost and no hours.
- A person's agent that works in a build's task at the same moment as the build loses that overlap.
- Not run for real: a build, a dream, and OpenCode through the clock.
- Release B splits attended from unattended time.
