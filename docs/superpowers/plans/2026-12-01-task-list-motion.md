# Task List Motion (Edge Light) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A thin, softly animated line on each left-list task row's left edge says busy, waiting, done or broken.

**Architecture:** Main already learns every agent tab's state in `TabActivity`; it now also broadcasts the ids of tabs whose last state is `working`. The renderer keeps that list in the store, a pure `rowEdge()` decides each row's line from the task, its signal, the attention snapshot and the working list, and `TaskNav` draws it with CSS animations (no timers).

**Tech Stack:** Electron, React, zustand store, Vitest + Testing Library, plain CSS (`shell.css`).

**Spec:** `docs/superpowers/specs/2026-12-01-task-list-motion-design.md`

## Global Constraints

- Nothing moves position or changes size; the line is `position: absolute` at the row's left edge, 2 px wide.
- Waiting breathes opacity 0.35 to 1 over 3 s for 5 minutes (`animation-iteration-count: 100`), then stays still. No JS timers.
- Done draws in once (`scaleY(0)` to `1`, 1.2 s), then still, in `--link`.
- Busy: a light glides along a faint line, 2.6 s, `alternate`, infinite.
- Broken: red (`--red`), still.
- `prefers-reduced-motion: reduce`: lines show, no animation.
- Only the left list (`TaskNav` `Row` and `RailRow`) changes; `taskMark()` and its other users (Home, Project) stay as they are.
- The right-hand mark remains only for the merged check and the amber dot of a PR's trouble (`waits` with a PR url).

## Review Focus

- A task with one agent blocked and another working: the line is amber, not busy.
- A working agent's tab is closed or exits: its task's busy line goes (the working list drops the id on exit).
- A done entry whose terminal no longer belongs to the task, or a working id from a brain terminal: no line on any task row.
- A merged task whose agent is working: green check on the right and the busy line on the left.
- The current row (Finish/Discard icons on the right) still shows its line.

---

### Task 1: Main broadcasts which agent tabs are working

**Files:**
- Modify: `src/main/attention/TabActivity.ts`
- Modify: `src/shared/ipc.ts` (invoke map near line 675, event map near line 1124)
- Modify: `src/main/ipc/handlers.ts` (deps near line 335, handler near line 3884)
- Modify: `src/main.ts` (near lines 924-927, 1573, 1659)
- Modify: `src/renderer/test-helpers/fakeApi.ts` (near line 139)
- Test: `src/main/attention/TabActivity.test.ts`

**Interfaces:**
- Produces: `TabActivity.working(): string[]` (ids whose last state is `'working'`, sorted); `TabActivity.onWorking(listener: (ids: string[]) => void): () => void` (fires only when the list changes, on `status` and on `exit`); IPC invoke `'activity:working': { args: []; result: string[] }`; IPC event `'activity:working': string[]`.

- [ ] **Step 1: Write the failing tests** in `TabActivity.test.ts`:
  - `working()` lists `a` after `status('a','working')`, drops it after `status('a','done')`, and drops it after `exit('a')`.
  - `onWorking` is called with `['a']` on the first `working`, not again on a second `working` for `a`, and with `[]` on `exit('a')`; the returned function unsubscribes.
- [ ] **Step 2: Run** `npx vitest run src/main/attention/TabActivity.test.ts`. Expected: FAIL (`working is not a function`).
- [ ] **Step 3: Implement** both methods in `TabActivity` (compare the sorted list with the last one sent; `exit` of a tab that was working fires).
- [ ] **Step 4: Wire it.** Add the IPC entries; add `working?: () => string[]` to the handler deps and the handler `'activity:working': async () => s.working?.() ?? []`; in `main.ts` pass `working: () => tabActivity.working()` beside `attention` and `tabActivity.onWorking((ids) => broadcast('activity:working', ids))`; fakeApi returns `[]`.
- [ ] **Step 5: Run** `npx vitest run src/main/attention && npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 6: Commit** `Main tells the renderer which agent tabs are working`.

### Task 2: `rowEdge()` decides a row's line

**Files:**
- Modify: `src/renderer/taskMark.ts`
- Modify: `src/renderer/store.ts` (state near line 251, init near line 482)
- Modify: `src/renderer/hooks/useAttention.ts`
- Test: `src/renderer/taskMark.test.ts`

**Interfaces:**
- Consumes: IPC `'activity:working'` from Task 1.
- Produces: `type RowEdge = { kind: 'broken' | 'waits' | 'done' | 'busy'; label: string }`; `rowEdge(task: TaskView, signal: TaskSignal | null, agents: { attention: AttentionSnapshot; working: readonly string[] }): RowEdge | null`; store `working: string[]` and `setWorking(ids: string[]): void` (keeps the old array when `sameJson`).

Order, first that applies (only the task's own `task.terminals` count):
1. `task.status === 'done'` → null.
2. `taskMark` says `broken` or `busy` (setting up, finishing) → that kind and label.
3. A terminal with a `blocked` entry → `waits`, label `attentionLabel(entry)` (from `components/AttentionDot`); else `signal.state === 'waits'` → `waits`, label `signal.story || 'Waiting for you'`.
4. A terminal with a `done` entry → `done`, label `` `${def.label} finished` ``.
5. A terminal in `working` → `busy`, label `` `${def.label} is working` ``.
6. Otherwise null (merged gives no line).

- [ ] **Step 1: Write the failing tests** in `taskMark.test.ts`, `describe('rowEdge')`:
  - missing worktree → `{ kind: 'broken', label: 'Worktree folder missing' }` even with a working agent;
  - setting up → `{ kind: 'busy', label: 'Setting up' }`;
  - terminal `c1` (label `Claude Code`) blocked with kind `permission`, message `approve Bash: ls`, and `c2` working → `{ kind: 'waits', label: 'Needs permission: approve Bash: ls' }`;
  - PR waits signal, no agents → `{ kind: 'waits', label: 'CI failing: build' }`;
  - `c1` done and `c2` working → `{ kind: 'done', label: 'Claude Code finished' }`;
  - `c1` working → `{ kind: 'busy', label: 'Claude Code is working' }`;
  - working id `x9` not among the task's terminals, done entry for `x8` likewise → `null`;
  - merged signal and `c1` working → busy; merged alone → `null`; task status `done` with `c1` working → `null`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/taskMark.test.ts`. Expected: FAIL (`rowEdge` not exported).
- [ ] **Step 3: Implement** `rowEdge` and the store field; in `useAttention` load `'activity:working'` once and subscribe to the event, like `attention:get`/`attention:changed`.
- [ ] **Step 4: Run** `npx vitest run src/renderer/taskMark.test.ts && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `rowEdge: the one line a task row shows`.

### Task 3: The left list draws the line

**Files:**
- Modify: `src/renderer/components/TaskNav.tsx` (`useMark`/`Mark` lines 92-158, `Row` 160-232, `RailRow` 245-347)
- Modify: `src/renderer/styles/shell.css` (navmark block near line 343, rail near line 491)
- Create: `docs/changes/2026-12-01-task-list-motion.md`
- Test: `src/renderer/components/TaskNav.test.tsx`

**Interfaces:**
- Consumes: `rowEdge`, `RowEdge`, store `attention` and `working` (Task 2).

Rendering:
- A hook `useEdge(task, signal): RowEdge | null` reads `attention` and `working` from the store and calls `rowEdge`.
- `Row` and `RailRow` render `<span key={edge.kind} className={`navedge navedge-${edge.kind}`} aria-hidden="true" />` as their first child (the `key` replays the draw-in when the kind changes). `.railitem` gets `position: relative`.
- The right mark renders only for `mark.kind === 'merged'` or `mark.kind === 'waits' && prUrl`; the rail keeps only `rail-check`, its `rail-dot`s and `RAIL_DOT` go.
- Tooltip and rail aria-label take `edge ?? mark` (`rowTitle({ mark: edge ?? mark, ... })`; `RowEdge` has the `label` that `rowTitle` reads, so widen its `mark` parameter to `{ label: string } | null`). The rail fly-out shows `(edge ?? mark).label`.
- CSS values from Global Constraints; busy is a `linear-gradient(180deg, transparent, color-mix(in srgb, var(--text) 55%, transparent), transparent)` with `background-size: 100% 200%` moving `background-position`, over a faint base line `var(--line-strong)`; line inset `top: 6px; bottom: 6px`, `border-radius: 2px`; a `@media (prefers-reduced-motion: reduce)` block sets `animation: none` on `.navedge`.

- [ ] **Step 1: Update and add the failing tests** in `TaskNav.test.tsx`:
  - replace "marks a task whose agent is blocked…": the row has `.navedge.navedge-waits`, no `.navmark`, and its main button's `title` starts with `Needs permission: approve Bash: ls`;
  - replace "does not mark a task whose agent only finished its turn": `.navedge-done` shows, no `.navmark`;
  - a working agent (`useStore.setState({ working: ['c1'] })`) gives `.navedge-busy` and a title starting `Claude Code is working`;
  - a PR-trouble task still has the clickable `.navmark-waits` button and also `.navedge-waits`;
  - the current row (selectedTaskId set, task page) with a working agent shows `.navedge-busy` beside Finish/Discard;
  - collapsed rail: a working agent gives `.railitem .navedge-busy` and no `.rail-dot`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/components/TaskNav.test.tsx`. Expected: the new and replaced tests FAIL.
- [ ] **Step 3: Implement** the rendering and CSS above.
- [ ] **Step 4: Run** `npx vitest run src/renderer && npm run typecheck && npm run lint`. Expected: all pass.
- [ ] **Step 5: Look at it in the dev app** (dark and light theme): inject a working, a blocked and a done terminal into the store over CDP as in the calm-sidebar check, and confirm the lines and motion; confirm no row moves.
- [ ] **Step 6: Write the change note** `docs/changes/2026-12-01-task-list-motion.md` (spec link, how it works, what was verified, known gaps: done needs "Notify when an agent finishes" on; motion restarts when the list remounts).
- [ ] **Step 7: Commit** `Left task list: a soft line shows busy, waiting and done`.
