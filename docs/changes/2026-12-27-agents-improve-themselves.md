# The agents on GitHub look back each week, and learn

Asked by the owner on 2026-12-27. Design: `docs/superpowers/specs/2026-12-27-agents-improve-themselves-design.md`. How it runs: `docs/agents.md`, "The weekly agent". Branch `agents-improve-themselves`.

## What changed

- **A weekly run**, `agents-weekly.yml` (Sunday 00:17 UTC): the look back, performance, product, garden, safety. New repo variable `AGENTS_WEEKLY_MODE`: unset is `shadow` (everything runs, nothing is written), `live`, `off`.
- **Every agent on GitHub now gets `CLAUDE.md`.** They never had it: `--restricted` leaves it out, although triage's and the implementer's instructions said it was in their context. Measured on 2.1.310 (the runners) and 2.1.358 by asking for a date that only stands there. `runClaude` now hands over the agent's skill, `CLAUDE.md` and `.claude/rules/learned.md` as one text, read from the script's own checkout and not from the pull request the agent looks at. It costs about 2,500 tokens a run.
- **Learned rules** (`learned.mjs`): one marked section in a skill, or `.claude/rules/learned.md`. At most 3 a week and 8 for each agent.
- **Trying a rule on past work** (`replay.mjs`): triage and review are repeated whole, the implementer makes only a plan. A second run compares the two answers without knowing which had the rule. For triage and review, a case that went well has to stay good.
- **Triage never sends an idea with `source:product` to the implementer**: it writes the spec and asks the owner. `agent:go` then builds from that spec.
- The nightly run's telemetry queries now run at the same time.

## What was verified

All five looks ran for real on 2026-12-27, from a computer, with nothing written:

- **Look back**, 68 pull requests, 11 runs. It proposed three rules. On past work, two helped (triage on #498, a repository rule about caches on #547) and one did not change the answer (the implementer on #438), so that one would be left out. A first run had all three refused by checks that were too strict: a rule may now also name pull requests the agent found in the history, and "skipping a read, check what…" no longer reads as skipping a check. Those texts are tests now.
- **Performance** found two: the brain's History reads 600 commits again after nearly every brain commit (mean 594 to 1,508 ms in four weeks), and `tasks:gitSummary` costs the most time of all.
- **Product**: its first idea said Finish does not mention dreaming, which is wrong. Its instructions now ask it to search before it calls something missing; the second run named what it did not know.
- **Garden** found a race behind a flaky test. **Safety** found nothing in this week's part.
- Tests in `tools/agents`, typecheck, lint, `actionlint`.
- Not run before the merge: the workflow on GitHub, opening the pull request with rules, uploading an alert.

## Known gaps

- **One run for each side of a trial.** Models differ from run to run, so "helped" is a sign and no proof. The pull request says so.
- **The same history teaches a rule and tests it.** Whether a rule helps on new work shows only in the weeks after, in the table of each look back.
- Rules for the fixer, the verifier and the weekly and nightly agents are not tried; the pull request says that too.
- A replayed agent stands in the old code, but its `git log` could reach newer commits when asked for them.
- The look back sees the agents' pull requests, not those from people's sessions, which are most of the merges.
- The safety look reads code; it runs nothing. GitHub's own CodeQL scan is not switched on for this repository.
- When the upload of the alerts fails after a good look, that week's merges are not looked at again (the area of the week comes round).
- An alert keeps its line from when it was found; when the code moves, the line can be off.
