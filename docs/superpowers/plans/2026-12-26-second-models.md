# A second model for bots and brains: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A bot and a brain can get a second agent and model. When a budget holds the first, what Shellie starts by itself runs on the second, and the run says so.

**Architecture:** The scheduler (`runsWith`) and the brain's job runner (`insteadOf`) settle the model right before a run. They take the second only when a budget, and nothing else, holds the first, and nothing holds the second.

**Spec:** `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md` (section 3, "Chores"; release 5).

## Global Constraints

- Shellie never picks a model nobody approved: the second is picked and tested like the first.
- What a person starts runs on the first model.
- Without a second, or when that one is held too, it waits and says what it said before.
- The run's page says which model did it, and why.
- Out of this release, and said in the change note: the Implementer (its OK is per model), dreams (their switch-off and limit are tied to one model), pictures (a second may not see images).

## Review Focus

- The second is paid from the same budget as the first; is gone from OpenCode's list; failed before; has no price under a limit in euros.
- The second model fails: the first is not switched off for it, and the queue keeps what runs on another model.
- A brain on Claude Code with a second on OpenCode: the agent, its rights and its skills are those of the second.
- A queued job that waited, then a second is chosen: it starts.
- A bot that is removed, renamed or made: its second goes along or goes away.
