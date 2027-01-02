# Codex access per task: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A person changes what Codex may do in one task, from its tab, and keeps the conversation.

**Architecture:** One optional field on the task, read by the Codex launcher at each start. One IPC call stores it and restarts the task's running Codex tabs with resume. One component in the task bar.

**Tech Stack:** zod, Electron IPC, React, Vitest.

**Spec:** `docs/superpowers/specs/2027-01-02-codex-access-design.md`

## Global Constraints

- Copy in the menu is the spec's table, word for word.
- An own start command with a level or a profile always wins over the task's access.
- Colours only from `tokens.css`; comments and copy short and plain.

## Review Focus

- An unknown value in `state.json` (a newer Shellie): the task loads, on Normal. (Task 1)
- An own command: the task's access adds no flag and restarts nothing. (Tasks 1, 2)
- The same choice again: no restart. (Task 2)
- Codex busy: nothing restarts before the person says so. (Task 3)
- Finish, then Reopen: back on Normal. (Task 2)

### Task 1: the level reaches Codex

**Files:** create `src/shared/codexAccess.ts` and its test; modify `src/shared/types.ts`, `src/main/tasks/agentLaunch.ts`, `src/main/services/codexProfile.ts` and their tests.

**Produces:** `CODEX_ACCESS`, `CodexAccess`, `codexCommandSays(own?: string): 'level' | 'change' | 'profile' | null`, `isFullCommand(own?: string): boolean`; `CodexTask.network?: boolean`; `Task.codexAccess?: CodexAccess`.

- [ ] Tests: launcher args per access, with and without an own command; `network.enabled` in the file; unknown value reads as absent.
- [ ] See them fail, implement, see them pass, commit.

### Task 2: the switch

**Files:** modify `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`, `docs/telemetry.md`; test in `src/main/ipc/`.

**Produces:** `'tasks:setCodexAccess': { args: [taskId: string, access: CodexAccess]; result: Task }`; event `codex.accessChanged` with `from`, `to`.

- [ ] Tests: stores and restarts only running Codex tabs, resuming; same value or own command restarts nothing; refuses an unknown value; Finish clears it.
- [ ] See them fail, implement, see them pass, commit.

### Task 3: the button, and the words

**Files:** create `src/renderer/components/CodexAccessButton.tsx` and its test; modify `TerminalTabs.tsx`, a stylesheet, `AgentsCategory.tsx`, `docs/wiki/Coding-agents.md`, `docs/wiki/Privacy-and-security.md`; add a change note.

- [ ] Tests: shown only with a Codex tab in front; the choice is sent; busy asks first; own command explains itself and links to the setting; amber only when full.
- [ ] See them fail, implement, see them pass, look at it in the real app in Calm and Loud, light and dark, commit.

### Task 4: prove it

- [ ] The real switch with the real Codex on throwaway data, full suite, review of the branch, PR, merge on green.
