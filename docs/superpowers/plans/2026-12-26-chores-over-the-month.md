# Unattended work spread over the month: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Bots, dreams and the brain's own jobs start only while today's share of their monthly budget lasts, and every screen that shows them says so.

**Architecture:** `createBrake` stays the one gate; it answers `month`, `today` or null instead of yes or no. Its three callers (bots, dreams, brain jobs) keep the answer as their reason to wait.

**Spec:** `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md` (sections 2 and 4; release 3 of its order).

## Global Constraints

- What a person starts always runs. Work that runs is not stopped; a build that has begun goes on, a new one waits.
- `BudgetSettings.spread` absent means on. The company's cost server sets the amount, never this.
- `budget.json` gets no new alert kind: an older Shellie must still read it.

## Review Focus

- A month that a person let go on: today's share is then 0 and must not stop it after all.
- Midnight: what waited goes on without a click.
- A budget without an amount, or a model whose budget is not known: nothing waits.
- The notice: once a day per budget, not again after a restart, not on top of "used up".
- Work that waits for two reasons at once names the one that lasts longest.

## Tasks

- [ ] 1. `brake.stops(vendor): BudgetStop | null`, `shareIsUsed(view)` shared with `budgetToday`, `BudgetSettings.spread`. Tests in `brake.test.ts`.
- [ ] 2. Bots (`BotHold` `budget-today`, `buildBlock` for a new build only), dreams (`DreamWait` `budget-today`), brain jobs (`waitsFor: 'today'`). Tests in each scheduler.
- [ ] 3. Words where each is seen, Home's band, the setting, the notice. Tests beside each.
- [ ] 4. `docs/words.md`, `docs/telemetry.md`, change note; whole suite, a look at the screens, reviewer, pull request.
