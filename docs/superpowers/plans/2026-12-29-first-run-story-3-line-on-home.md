# First run story, release 3: the line on Home

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Tests first, red then green.

**Goal:** one row on Home shows how much work of the active project stands in each stage, from item to merged.

**Architecture:** `components/home/LineRow.tsx` asks `line:get`, the call and five-minute memory of the Overview. A press opens
the Overview with that stage chosen (`Screen` `project` gets `stage?`).

**Spec:** `docs/superpowers/specs/2026-12-28-first-run-story-design.md`, part 4.

## Global Constraints

- Above My tasks. Not while Get started has steps left, not when every stage is empty or nothing could be read.
- Asked once Home itself is there, never on a timer; it holds nothing up.
- Its place is kept while it loads, so My tasks does not jump down.

## Review Focus

- Another project chosen while the first answer is under way: the first never shows under the second's name.
- The tracker gave only a part (`more`): the count has its `+`. A read with a `problem` and items shows the items.
- The stage pressed on Home is chosen on the Overview; opened by the menu it has none.
- A project without a Triage bot has three stages.
- No project: no row, no call.

### Task 1: `LineRow` and its place in `HomeScreen`; `LINE_STAGE` words and `LineHelp` shared with `LineBand`.
### Task 2: `stage` on the Overview.
### Task 3: `home.clicked` band `line` in `docs/telemetry.md`, change note, checks, the real screens, review, pull request.
