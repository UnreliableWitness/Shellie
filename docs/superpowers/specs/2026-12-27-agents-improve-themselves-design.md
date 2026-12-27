# The agents improve the app, and themselves

Asked by the owner on 2026-12-27: "Can we have RSI on shellie? I know we have some agent checks nightly but is it enough?", then, on the four gaps Claude named: "Do all please; include performance and safety".

## Why

The nightly agent repairs the app. Nothing looked at whether the repairs held, and nothing improved the agents that make them. Leftover worktrees were filed and fixed four times, and closed once as not a bug, before a session found the cause.

## What it does

Once a week, on the owner's Claude subscription:

1. **Look back.** Code gathers how the agents' pull requests of six weeks ended. An agent finds what went wrong more than once and proposes at most three rules. Each rule is tried on a past case, with and without it. What helped, or could not be tried, goes into one pull request.
2. **Performance.** What creeps up over eight weeks, or costs the most time in all.
3. **Product.** What the use of the app says about it: at most one idea, always the owner's choice.
4. **Garden.** Flaky tests, known gaps that can be closed now, docs that are no longer true.
5. **Safety.** Weaknesses in the week's merges and in one part of the app, a different part each week.

## What stays with the owner

- **Only the owner merges a rule.** Its pull request has the label `agent:learned` and never `agent-pr`, so the poller neither reviews, fixes nor merges it. While one waits, no new one is made.
- **A rule only adds.** Code writes rules into one marked section at the end of an agent's `SKILL.md`, or into `.claude/rules/learned.md`. The rest of the file cannot change. A rule that reads as taking a check away is refused before the owner sees it.
- Models, limits, workflows and what agents may touch are not learned: only people change those.

## Approaches

- **Let the agents edit their own instructions freely, with an automatic score as the gate.** Not chosen: a score can be met by weakening the check behind it, and the agents' work reaches every user within hours.
- **A person reads the results and writes the rules.** What happened until now, in sessions, when somebody thought of it.
- **Chosen: the agents propose, code limits what a proposal can be, past work tests it, the owner decides.**

## Where the two loops meet

The app's brain learns ways of working from people's sessions; the agents on GitHub learn from pull requests. They cannot read each other's memory: a brain holds a company's own facts, and this repository is public. They meet in the repository's rules. A rule that holds for the code goes to `.claude/rules/learned.md`, which people's Claude Code sessions read by themselves, which Shellie counts as a rule of the repository (`src/shared/ruleFiles.ts`), and which every agent on GitHub now gets. The other way round, a pinned way that a dream turns into a rule of this repository in `CLAUDE.md` reaches the agents too.

## Safety findings are private

The repository is public, and so are its issues, logs, run summaries and artifacts. A finding is uploaded as a code scanning alert, which only people with write access can read. The run's own lines hold counts.
