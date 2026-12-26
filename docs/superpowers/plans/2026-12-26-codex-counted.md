# Codex counted (release A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a plain Codex tab whose every request is priced, on the right task, with its hours, and in the OpenAI budget.

**Architecture:** a card in `AGENTS`, a reader of Codex's session files beside the one for Claude Code (used by both the budget and the ledger), and a timer fed by the terminal's own status signals. Everything after a `BudgetRecord` stays as it is.

**Tech Stack:** Electron 45 (Node 24, which reads zstd itself), TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-codex-design.md`

## Global Constraints

- One request is one record, id `cx:<response_id>`; only `token_usage_record` lines count.
- New tokens = `input_tokens` − `cached_input_tokens` − `cache_write_input_tokens`; reasoning is part of the output.
- Shellie changes nothing in the person's Codex folder.
- CSV: Codex columns at the very end; existing columns keep their place.
- Older `state.json`, `time.json`, `cursors.json` and `budget.json` load unchanged.
- Bots, dreams, brain work and briefings are not on Codex (release B and later).

## What reading Codex's source added (0.180.0)

- Each request has a line of its own, `token_usage_record`, with `response_id`, `model` (since 2026-11-30) and `usage`. It exists since **0.153**. An older Codex writes only `token_count`, which forks copy: those would be counted twice, so they are not counted but reported.
- Fast mode (double the price) is not on that line. `thread_settings_applied` carries `service_tier`: `fast` or `priority` is fast.
- The folder is on `turn_context` (`cwd`), before it on `session_meta`.
- A helper agent has a file of its own; its `session_meta.session_id` is the root's, `id` its own.
- After 7 days a file may become `<name>.jsonl.zst`; an archived one moves to `archived_sessions/`.

## Review Focus

- A request read again (compressed, archived, resumed or forked file) counts once.
- A file read in two passes keeps the folder, model and fast mode said in the first.
- A line written half is read whole in the next pass.
- A computer that sleeps while Codex works does not add the night to its hours.
- A Codex too old to count says so on the Cost page.

### Task 1: The card, the tab and the setup check

**Files:** `shared/{agents,agentTools,terminals,time,types,setup}.ts`, `main/platform/{Platform,darwin,windows,setupWays}.ts`, `main/setup/{recipes,probes,SetupCheck}.ts`, `main/tasks/{agentLaunch,newTask}.ts`, renderer places the type checker names, `styles/tokens.css`, fixtures.

**Interfaces:** Produces agent id `codex`, tool `codex`, setup flag `openCodex`, `Platform.codexCommand(): Command`.

- [ ] Tests first: an older setup, default-terminals choice and time booking without Codex load, with Codex off or 0 s; `codexCommand` on both systems; `codex login status` exit 0 is signed in, "Not logged in" is signed out; install ways.
- [ ] Implement; `openCodex` on both task inputs. Commit.

### Task 2: The reader

**Files:** create `main/budget/codexSessions.ts` and its test.

**Interfaces:** Produces
`class CodexSessionReader { constructor(home: string, opts?: { since?: number }); read(cursors: Record<string, CodexCursor>): Promise<{ records: BudgetRecord[]; cursors: Record<string, CodexCursor>; found: boolean; tooOld: number }> }`,
`type CodexCursor = FileCursor & { said: { session; parent; cwd; provider; model; fast; counted; old } }`, `codexHome(env, home)`.
A cursor's key is the file's name without `.zst` and without its folder.

- [ ] Tests first, one per line of Review Focus 1–3, tokens split, custom provider, model from `turn_context` when absent, `tooOld`.
- [ ] Implement, commit.

### Task 3: Budget, ledger, prices

**Files:** `main/budget/{BudgetService,BudgetStore}.ts`, `main/ledger/{LedgerService,attribute}.ts`, `shared/{budget,budgetView}.ts`, `main/pricing/officialRates.ts`, `main.ts`.

**Interfaces:** both services take `codex: { read: CodexSessionReader['read'] }`; cursors `codex` / `codexCursors`, absent in older files; `LedgerService.codexTooOld(): number`.

- [ ] Tests first: a Codex request in a task's worktree within its open period is the task's, else the repo's; it reaches the Usage tab; the OpenAI budget counts it; older cursor files load; each OpenAI price with its long and fast tier.
- [ ] Implement, commit.

### Task 4: Hours

**Files:** create `main/time/AgentStateTimer.ts` and its test; `main.ts`.

**Interfaces:** `class AgentStateTimer { status(terminalId, state); tick(); close(terminalId) }` with deps `{ now, watch, onInterval, sleptMs? }`.

- [ ] Tests first: working→done is one stretch; blocked ends it; a tick after more than 5 minutes without one ends it at the last tick; close ends it; another kind of terminal is not timed.
- [ ] Implement, commit.

### Task 5: Figures and files

**Files:** `ledger/{report,workItemsCsv}.ts`, `time/{timeCsv,timeHandlers}.ts`, `DoneTaskPage.tsx`, `StatsBand.tsx`, `CostReport.tsx`, docs, telemetry.

- [ ] Tests first: CSV columns before keep their place and `Codex hours` / `codex_s` come last; the cost lines name Codex when it cost something; the Cost page says when a Codex is too old to count.
- [ ] Implement, docs and change note, commit. Then the whole suite, a run of the real Codex against the stand-in, a fresh review, pull request.
